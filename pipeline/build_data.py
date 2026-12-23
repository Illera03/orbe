"""Genera data/catalog.json y data/indicators/<id>.json a partir de catalog.yaml, y data/countries/facts.json.

    uv run --directory pipeline python -m build_data

Un indicador que falla (descarga, validación o tamaño) no se publica: se conservan su entrada y su
fichero anteriores (si los hay), el resto sigue y el proceso termina con código 2 (D60). Los ficheros
de ids que ya no están en el catálogo se borran. `source.accessed` y `generated` solo cambian cuando
cambia lo publicado, así que una ejecución sin cambios en la fuente no deja diff. Para el resumen en
Markdown de lo que cambia, `python -m resumen` (resumen.py).

`countries/facts.json` (ficha de país) junta Wikidata (capitales y nombre oficial), Unicode CLDR (idiomas y
monedas) y la región del Banco Mundial, y se trata como un indicador más: si falla, se conserva el publicado y cuenta como fallo (código 2).
"""

import datetime
import importlib
import json
import math
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, model_validator

ROOT = Path(__file__).resolve().parent
DATA = ROOT.parent / "data"
MAX_BYTES = 2 * 1024 * 1024
MIN_COUNTRIES = 100

Record = tuple[str, int, float | None]
PALETTES = {"sequential": "viridis", "diverging": "puor"}


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Text(Model):
    es: str = Field(min_length=1)
    en: str = Field(min_length=1)


class Scale(Model):
    kind: Literal["sequential", "diverging"]
    transform: Literal["linear", "log", "quantile"]
    # Una paleta por `kind`, la de DATA_SCALES en web/src/theme/tokens.ts (Viridis y PuOr).
    palette: Literal["viridis", "puor"]
    midpoint: float | None = Field(default=None, allow_inf_nan=False)
    # int | float para que [45, 85] salga tal cual en el JSON y no como [45.0, 85.0].
    domain: tuple[int | float, int | float] | None = None

    @model_validator(mode="after")
    def domain_valido(self):
        if self.palette != PALETTES[self.kind]:
            raise ValueError(f"palette {self.palette}: con kind {self.kind} debe ser {PALETTES[self.kind]}")
        if self.domain is not None:
            lo, hi = self.domain
            if not (math.isfinite(lo) and math.isfinite(hi)):
                raise ValueError(f"domain {self.domain}: inf o NaN")
            if not lo < hi:
                raise ValueError(f"domain {self.domain}: min debe ser menor que max")
            if self.transform == "log" and lo <= 0:
                raise ValueError(f"domain {self.domain}: con transform log, min debe ser > 0")
        return self


class Source(Model):
    module: str = Field(min_length=1)
    name: str = Field(min_length=1)
    url: str = Field(pattern=r"^https://")


class License(Model):
    id: str = Field(min_length=1)
    url: str = Field(pattern=r"^https://")
    attribution: str = Field(min_length=1)
    commercial: bool

    @model_validator(mode="after")
    def nc_no_comercial(self):
        if "NC" in re.split(r"[-\s_]", self.id.upper()) and self.commercial:
            raise ValueError(f"licencia {self.id} no comercial con commercial: true")
        return self


class Entry(Model):
    id: str = Field(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")
    sourceCode: str = Field(min_length=1)
    order: Literal["desc", "asc"]
    name: Text
    description: Text
    unit: Text
    decimals: int = Field(ge=0, le=6)
    measure: Literal["total", "rate"]
    category: Literal[
        "demografia", "economia", "salud", "educacion", "medio-ambiente", "energia", "geografia", "sociedad"
    ]
    layer: Literal["choropleth"]
    scale: Scale
    source: Source
    license: License
    range: tuple[float, float]
    since: int | None = None  # primer año que se publica (p. ej. para dejar fuera años de otra fuente)


def load_catalog(path: Path = ROOT / "catalog.yaml") -> list[Entry]:
    entries = [Entry.model_validate(e) for e in yaml.safe_load(path.read_text(encoding="utf-8"))]
    ids = [e.id for e in entries]
    if len(ids) != len(set(ids)):
        raise ValueError("ids repetidos en catalog.yaml")
    return entries


def valid_codes(data_dir: Path = DATA) -> set[str]:
    return {c["a3"] for c in json.loads((data_dir / "geo" / "countries.json").read_text(encoding="utf-8"))}


def validate(entry: Entry, records: list[Record], valid: set[str]) -> None:
    """Lanza ValueError si el indicador no se puede publicar."""
    if bad := sorted({a3 for a3, _, _ in records} - valid):
        raise ValueError(f"códigos fuera de countries.json: {bad[:10]}")
    keys = [(a3, y) for a3, y, _ in records]
    if len(keys) != len(set(keys)):
        raise ValueError("pares (país, año) duplicados")
    lo, hi = entry.range
    if out := [r for r in records if r[2] is not None and not lo <= r[2] <= hi]:
        raise ValueError(f"{len(out)} valores fuera del rango plausible {entry.range}, p. ej. {out[0]}")
    if not any(v is not None for _, _, v in records):
        raise ValueError("sin datos")
    if latest_year(records) is None:
        raise ValueError(f"ningún año con {MIN_COUNTRIES} países con dato")


def latest_year(records: list[Record]) -> int | None:
    """Último año con al menos MIN_COUNTRIES países con dato; los posteriores no se publican."""
    counts = Counter(y for _, y, v in records if v is not None)
    return max((y for y, n in counts.items() if n >= MIN_COUNTRIES), default=None)


def build(entry: Entry, records: list[Record]) -> dict:
    """Fichero del indicador: del primer año con dato a `latest_year`, solo países con algún dato."""
    last = latest_year(records)
    present = [(a3, y, v) for a3, y, v in records if v is not None and y <= last]
    years = list(range(min(y for _, y, _ in present), last + 1))
    col = {y: i for i, y in enumerate(years)}
    values: dict[str, list] = {}
    for a3, y, v in sorted(present):
        v = round(v, entry.decimals)
        values.setdefault(a3, [None] * len(years))[col[y]] = int(v) if entry.decimals == 0 else v
    return {"id": entry.id, "years": years, "values": values}


def dump_indicator(data: dict) -> bytes:
    return json.dumps(data, separators=(",", ":"), ensure_ascii=False).encode()


def catalog_entry(entry: Entry, data: dict, accessed: str) -> dict:
    d = entry.model_dump(mode="json", exclude={"range", "since"}, exclude_none=True)  # json: tuplas como listas, comparables con lo publicado
    d["source"] = {"name": entry.source.name, "url": entry.source.url, "accessed": accessed}
    return {
        **d,
        "years": [data["years"][0], data["years"][-1]],
        "latestYear": data["years"][-1],
        "file": f"indicators/{entry.id}.json",
    }


FACTS = "countries/facts.json"
FACTS_MAX_BYTES = 200 * 1024
MIN_FACTS = 190  # países con capital, idioma, moneda y región
FACTS_SOURCES = [
    {
        "id": "wikidata",
        "fields": ["officialName", "capitals"],
        "source": {"name": "Wikidata", "url": "https://www.wikidata.org/"},
        "license": {
            "id": "CC0-1.0",
            "url": "https://creativecommons.org/publicdomain/zero/1.0/",
            "attribution": "Wikidata (CC0 1.0)",
            "commercial": True,
        },
    },
    {
        "id": "cldr",
        "fields": ["languages", "currencies"],
        "source": {"name": "Unicode CLDR 49 (cldr-json 49.0.0)", "url": "https://github.com/unicode-org/cldr-json/tree/49.0.0"},
        "license": {
            "id": "Unicode-3.0",
            "url": "https://www.unicode.org/license.txt",
            "attribution": "Unicode CLDR 49, Copyright © 1991-2026 Unicode, Inc., Unicode License v3",
            "commercial": True,
        },
    },
    {
        "id": "worldbank",
        "fields": ["region"],
        "source": {"name": "World Bank, country classification (API v2 /country)", "url": "https://api.worldbank.org/v2/country"},
        "license": {
            "id": "CC-BY-4.0",
            "url": "https://creativecommons.org/licenses/by/4.0/",
            "attribution": "World Bank, country classification by region (API v2), CC BY 4.0",
            "commercial": True,
        },
    },
]


def a2_to_a3(data_dir: Path = DATA) -> dict[str, str]:
    return {c["a2"]: c["a3"] for c in json.loads((data_dir / "geo" / "countries.json").read_text(encoding="utf-8")) if c.get("a2")}


def fetch_facts(valid: set[str], data_dir: Path = DATA) -> tuple[dict[str, dict], dict[str, dict], dict[str, str]]:
    """Por a3: capitales y nombre oficial de Wikidata, idiomas y monedas de CLDR y región del Banco Mundial."""
    from sources import cldr, wikidata, worldbank

    return wikidata.parse(wikidata.fetch(), valid), cldr.records(a2_to_a3(data_dir)), worldbank.regions(valid)


def fetch_names(countries: dict[str, dict]) -> dict[str, dict]:
    """Nombres en es y en de los idiomas y monedas de `countries` (CLDR)."""
    from sources import cldr

    return cldr.names(countries)


def build_facts(wd: dict[str, dict], langs: dict[str, dict], regions: dict[str, str]) -> dict[str, dict]:
    reg = {a3: {"region": r} for a3, r in regions.items()}
    return {
        a3: dict(sorted({**wd.get(a3, {}), **langs.get(a3, {}), **reg.get(a3, {})}.items()))
        for a3 in sorted(wd.keys() | langs.keys() | reg.keys())
    }


def validate_facts(countries: dict[str, dict], valid: set[str]) -> None:
    """Lanza ValueError si facts.json no se puede publicar (los a3 repetidos en Wikidata los rechaza wikidata.parse)."""
    from sources.worldbank import REGIONS

    if bad := sorted(countries.keys() - valid):
        raise ValueError(f"códigos fuera de countries.json: {bad[:10]}")
    for field in ("capitals", "languages", "currencies", "region"):
        if (n := sum(bool(c.get(field)) for c in countries.values())) < MIN_FACTS:
            raise ValueError(f"solo {n} países con {field}, menos de {MIN_FACTS}")
    for a3, c in countries.items():
        if bad := [x for x in c.get("currencies", []) if not re.fullmatch(r"[A-Z]{3}", x)]:
            raise ValueError(f"{a3}: códigos ISO 4217 mal formados {bad}")
        # ISO 639 con escritura opcional en BCP 47, como la acepta Intl.DisplayNames (zh-Hant, sr-Latn).
        if bad := [x for x in c.get("languages", []) if not re.fullmatch(r"[a-z]{2,3}(-[A-Z][a-z]{3})?", x)]:
            raise ValueError(f"{a3}: códigos de idioma mal formados {bad}")
        if set(c.get("officialName", {})) - {"es", "en"} or not all(c.get("officialName", {"es": "x"}).values()):
            raise ValueError(f"{a3}: officialName solo admite es y en, no vacíos")
        if "region" in c and c["region"] not in REGIONS:
            raise ValueError(f"{a3}: región {c['region']} fuera de las 7 del Banco Mundial")
        if any(not (cap["es"] and cap["en"]) for cap in c.get("capitals", [])):
            raise ValueError(f"{a3}: capital sin nombre en es o en")
    for s in FACTS_SOURCES:
        if not all(s["license"].get(k) for k in ("id", "url", "attribution")):
            raise ValueError(f"{s['id']}: sin licencia completa")


def dump_facts(data: dict) -> bytes:
    """Un país por línea: el diff mensual se lee país a país."""
    rows = [f"{json.dumps(a3)}:{json.dumps(c, ensure_ascii=False, separators=(',', ':'))}" for a3, c in data["countries"].items()]
    head = json.dumps(data["sources"], ensure_ascii=False, separators=(",", ":"))
    names = json.dumps(data["names"], ensure_ascii=False, separators=(",", ":"))
    return ('{"sources":' + head + ',\n"names":' + names + ',\n"countries":{\n' + ",\n".join(rows) + "\n}}\n").encode()


def run_facts(data_dir: Path = DATA, fetch=None, today: str | None = None) -> dict[str, str]:
    """Publica countries/facts.json; si falla, conserva el publicado y devuelve {FACTS: motivo}."""
    today = today or datetime.date.today().isoformat()
    path = data_dir / FACTS
    prev = _read_json(path)
    try:
        valid = valid_codes(data_dir)
        countries = build_facts(*(fetch or (lambda v: fetch_facts(v, data_dir)))(valid))
        validate_facts(countries, valid)
        names = fetch_names(countries)
        prev_sources = {s["id"]: s for s in prev["sources"]} if prev else {}
        sources = []
        for s in FACTS_SOURCES:
            # `accessed` de cada fuente cambia solo si cambian sus campos (D46).
            part = lambda cs: {a3: {f: c[f] for f in s["fields"] if f in c} for a3, c in cs.items()}  # noqa: E731
            same = s["id"] in prev_sources and part(prev["countries"]) == part(countries)
            if s["id"] == "cldr":
                same = same and prev.get("names") == names
            sources.append({**s, "source": {**s["source"], "accessed": prev_sources[s["id"]]["source"]["accessed"] if same else today}})
        data = {"sources": sources, "names": names, "countries": countries}
        blob = dump_facts(data)
        if len(blob) > FACTS_MAX_BYTES:
            raise ValueError(f"{len(blob)} bytes, más de {FACTS_MAX_BYTES}")
    except Exception as exc:  # noqa: BLE001 — cualquier fallo deja publicado lo anterior
        print(f"[{FACTS}] NO SE PUBLICA: {type(exc).__name__}: {exc}", file=sys.stderr)
        return {FACTS: f"{type(exc).__name__}: {exc}"}
    if data != prev:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(blob)
    print(f"[{FACTS}] {'sin cambios' if data == prev else 'actualizado'}: {len(blob)} bytes", file=sys.stderr)
    return {}


def _read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def run(entries: list[Entry], data_dir: Path = DATA, fetch=None, today: str | None = None, fetch_facts=None) -> dict[str, str]:
    """Publica los indicadores que pasan y facts.json, y devuelve {id: motivo} de lo que falló.

    `fetch(entry, valid)` da los registros de un indicador y `fetch_facts(valid)`, los datos de facts.json.
    """
    today = today or datetime.date.today().isoformat()
    fetch = fetch or (lambda e, valid: importlib.import_module(f"sources.{e.source.module}").records(e.sourceCode, valid))
    valid = valid_codes(data_dir)
    prev_catalog = _read_json(data_dir / "catalog.json") or {"generated": None, "indicators": []}
    prev_entries = {i["id"]: i for i in prev_catalog["indicators"]}
    out, failures = [], {}
    (data_dir / "indicators").mkdir(parents=True, exist_ok=True)
    for entry in entries:
        path = data_dir / "indicators" / f"{entry.id}.json"
        try:
            records = [r for r in fetch(entry, valid) if entry.since is None or r[1] >= entry.since]
            if entry.scale.transform == "log":  # el log no pinta 0 ni negativos: sin dato (D58)
                # Con el redondeo de `decimals`, porque es lo que se publica: 0,04 con un decimal sale como 0.
                records = [(a3, y, v if v is None or round(v, entry.decimals) > 0 else None) for a3, y, v in records]
            validate(entry, records, valid)
            data = build(entry, records)
            blob = dump_indicator(data)
            if len(blob) > MAX_BYTES:
                raise ValueError(f"{len(blob)} bytes, más de {MAX_BYTES}")
        except Exception as exc:  # noqa: BLE001 — cualquier fallo deja publicado lo anterior
            failures[entry.id] = f"{type(exc).__name__}: {exc}"
            print(f"[{entry.id}] NO SE PUBLICA: {failures[entry.id]}", file=sys.stderr)
            if entry.id in prev_entries:
                out.append(prev_entries[entry.id])
            continue
        prev = prev_entries.get(entry.id)
        unchanged = prev is not None and _read_json(path) == data
        accessed = prev["source"]["accessed"] if unchanged else today
        if not unchanged:
            path.write_bytes(blob)
        out.append(catalog_entry(entry, data, accessed))
        print(f"[{entry.id}] {'sin cambios' if unchanged else 'actualizado'}: {len(blob)} bytes", file=sys.stderr)
    generated = prev_catalog["generated"] if out == prev_catalog["indicators"] else today
    text = json.dumps({"generated": generated, "indicators": out}, ensure_ascii=False, indent=2) + "\n"
    (data_dir / "catalog.json").write_text(text, encoding="utf-8")
    published = {i["file"] for i in out}
    for orphan in (data_dir / "indicators").glob("*.json"):
        if f"indicators/{orphan.name}" not in published:
            orphan.unlink()
            print(f"[{orphan.stem}] borrado: ya no está en el catálogo", file=sys.stderr)
    return failures | run_facts(data_dir, fetch_facts, today)


if __name__ == "__main__":
    sys.exit(2 if run(load_catalog()) else 0)
