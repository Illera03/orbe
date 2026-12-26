"""Genera data/catalog.json y data/indicators/<id>.json a partir de catalog.yaml, data/countries/facts.json y
data/layers.json con data/layers/<id>.json a partir de layers.yaml.

    uv run --directory pipeline python -m build_data

Un indicador que falla (descarga, validación o tamaño) no se publica: se conservan su entrada y su
fichero anteriores (si los hay), el resto sigue y el proceso termina con código 2 (D60). Los ficheros
de ids que ya no están en el catálogo se borran. `source.accessed` y `generated` solo cambian cuando
cambia lo publicado, así que una ejecución sin cambios en la fuente no deja diff. Para el resumen en
Markdown de lo que cambia, `python -m resumen` (resumen.py).

`countries/facts.json` (ficha de país) junta Wikidata (capitales y nombre oficial), Unicode CLDR (idiomas y
monedas) y la región del Banco Mundial, y se trata como un indicador más: si falla, se conserva el publicado y cuenta como fallo (código 2).

Las capas superpuestas (contrato en layers.yaml) tienen las mismas garantías que los indicadores.
"""

import datetime
import importlib
import json
import math
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Annotated, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, model_validator

ID = r"^[a-z0-9]+(-[a-z0-9]+)*$"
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
    id: str = Field(pattern=ID)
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
    layer: Literal["choropleth", "bubbles"]
    scale: Scale
    source: Source
    license: License
    range: tuple[float, float]
    since: int | None = None  # primer año que se publica (p. ej. para dejar fuera años de otra fuente)

    @model_validator(mode="after")
    def burbujas_solo_totales(self):
        if self.layer == "bubbles" and self.measure != "total":
            raise ValueError("layer bubbles exige measure: total")
        return self


Pair = tuple[int | float, int | float]


class LayerFile(Model):
    type: Literal["geojson", "flows"]


class LayerPmtiles(Model):
    type: Literal["pmtiles"]
    sourceLayer: str = Field(min_length=1)


class Variant(Model):
    id: str = Field(pattern=ID)
    name: Text
    url: str = Field(pattern=r"^https://")


class LayerLive(Model):
    type: Literal["live"]
    refreshSeconds: int = Field(ge=60)
    defaultVariant: str
    variants: list[Variant] = Field(min_length=1)

    @model_validator(mode="after")
    def variantes_validas(self):
        ids = [v.id for v in self.variants]
        if len(ids) != len(set(ids)) or self.defaultVariant not in ids:
            raise ValueError(f"variants {ids}: ids repetidos o sin la variante por defecto {self.defaultVariant}")
        return self


class Size(Model):
    property: str = Field(min_length=1)
    domain: Pair | None = None  # solo falta en flows
    range: Pair

    @model_validator(mode="after")
    def crecientes(self):
        lo, hi = self.domain or (0, 1)
        if not (-math.inf < lo < hi < math.inf and 0 < self.range[0] < self.range[1] < math.inf):
            raise ValueError("size: domain y range deben ser finitos y crecientes, y range > 0")
        return self


class Minzoom(Model):
    property: str = Field(min_length=1)
    steps: list[Pair] = Field(min_length=1)

    @model_validator(mode="after")
    def valores_crecientes(self):
        values = [v for v, _ in self.steps]
        if any(not a < b for a, b in zip(values, values[1:])) or not all(0 <= z <= 24 for _, z in self.steps):
            raise ValueError("minzoom.steps: valores crecientes y zoom entre 0 y 24")
        return self


class Style(Model):
    color: str = Field(pattern=r"^[a-z][A-Za-z0-9]*$")  # nombre de token, nunca un hex
    icon: str | None = Field(default=None, pattern=r"^[Mm][MmLlHhVvCcSsQqTtAaZz0-9eE .,+-]+$")
    size: Size | None = None
    minzoom: Minzoom | None = None


class LayerField(Model):
    property: Annotated[str, Field(min_length=1)] | Text
    label: Text
    format: Literal["text", "number", "year", "datetime"]
    decimals: int | None = Field(default=None, ge=0, le=6)
    unit: Text | None = None
    lang: Literal["es", "en"] | None = None
    country: Literal[True] | None = None
    title: Literal[True] | None = None

    @model_validator(mode="after")
    def coherente(self):
        if self.format != "number" and (self.decimals is not None or self.unit):
            raise ValueError("decimals y unit solo valen con format number")
        if self.lang and (self.format != "text" or isinstance(self.property, Text)):
            raise ValueError("lang solo vale con format text y una única property")
        if self.country and (self.format != "text" or self.lang or isinstance(self.property, Text)):
            raise ValueError("country solo vale con format text, sin lang y con una única property")
        return self

    def properties(self) -> list[str]:
        return [self.property] if isinstance(self.property, str) else [self.property.es, self.property.en]


class LayerSource(Source):
    module: str | None = Field(default=None, min_length=1)
    accessed: datetime.date | None = None


class Layer(Model):
    id: str = Field(pattern=ID)
    name: Text
    description: Text
    kind: Literal["points", "lines", "flows"]
    year: int | None = None
    data: Annotated[LayerFile | LayerPmtiles | LayerLive, Field(discriminator="type")]
    style: Style
    fields: list[LayerField] = Field(min_length=1)
    source: LayerSource
    license: License

    @model_validator(mode="after")
    def coherente(self):
        type_ = self.data.type
        if (self.kind == "flows") != (type_ == "flows"):
            raise ValueError("kind flows y data.type flows van siempre juntos")
        if sum(f.title is True for f in self.fields) != (0 if type_ == "flows" else 1):
            raise ValueError("fields: un campo con title, y ninguno en flows")
        if type_ == "flows" and any(f.property != "value" for f in self.fields):
            raise ValueError("fields: en flows la única property es value")
        if self.style.size and (self.style.size.domain is None) != (type_ == "flows"):
            raise ValueError("size.domain es obligatorio, salvo en flows, que no lo lleva")
        if type_ == "flows" and self.style.size and self.style.size.property != "value":
            raise ValueError("size: en flows la única property es value")
        if bool(self.source.module) != (type_ in ("geojson", "flows")):
            raise ValueError("source.module es obligatorio con geojson y flows, y solo con ellos")
        if bool(self.source.accessed) != (type_ == "pmtiles"):
            raise ValueError("source.accessed es obligatorio con pmtiles, y solo con él")
        return self


def load_layers(indicator_ids: set[str], path: Path = ROOT / "layers.yaml") -> list[Layer]:
    layers = [Layer.model_validate(e) for e in yaml.safe_load(path.read_text(encoding="utf-8"))]
    ids = [x.id for x in layers]
    if len(ids) != len(set(ids)):
        raise ValueError("ids repetidos en layers.yaml")
    if both := sorted(set(ids) & indicator_ids):  # comparten el parámetro `capas=` de la URL
        raise ValueError(f"ids de capa que ya son de un indicador: {both}")
    return layers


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


GEOMETRIES = {"points": {"Point"}, "lines": {"LineString", "MultiLineString"}}


COUNTRY_VALUE = re.compile(r"[A-Z]{3}(-[A-Z]{3})*|[A-Z]{3}-[A-Z]{3}:(claimed|administered)|:undersea")


def countries_in(field: LayerField, data: dict) -> set[str]:
    """Alfa-3 que salen en un campo con `country`."""
    values = {f["properties"].get(field.property) for f in data["features"]} - {None}
    if bad := sorted(v for v in values if not COUNTRY_VALUE.fullmatch(v)):
        raise ValueError(f"{field.property}: países mal escritos {bad[:10]}")
    return {a3 for v in values for a3 in re.findall("[A-Z]{3}", v)}


def validate_layer(layer: Layer, data, valid: set[str]) -> None:
    """Lanza ValueError si los datos descargados de una capa geojson o flows no se pueden publicar."""
    if layer.data.type == "flows":
        if not data:
            raise ValueError("sin datos")
        if bad := sorted({a3 for o, d, _ in data for a3 in (o, d)} - valid):
            raise ValueError(f"códigos fuera de countries.json: {bad[:10]}")
        if bad := [r for r in data if r[0] == r[1] or not 0 < r[2] < math.inf]:
            raise ValueError(f"{len(bad)} flujos con origen igual a destino o valor no positivo, p. ej. {bad[0]}")
        if len({(o, d) for o, d, _ in data}) != len(data):
            raise ValueError("pares (origen, destino) duplicados")
        return
    if data.get("type") != "FeatureCollection" or not data.get("features"):
        raise ValueError("no es una FeatureCollection con elementos")
    title = next(f for f in layer.fields if f.title)
    for f in data["features"]:
        geom = f["geometry"]
        if geom["type"] not in GEOMETRIES[layer.kind]:
            raise ValueError(f"geometría {geom['type']} en una capa {layer.kind}")
        lines = geom["coordinates"] if geom["type"] == "MultiLineString" else [geom["coordinates"]]
        points = lines if layer.kind == "points" else [p for line in lines for p in line]
        if not points or not all(-180 <= p[0] <= 180 and -90 <= p[1] <= 90 for p in points):
            raise ValueError(f"coordenadas vacías o fuera de rango en {f['properties']}")
        if not all(f["properties"].get(p) for p in title.properties()):
            raise ValueError(f"elemento sin título: {f['properties']}")
    used = {p for f in layer.fields for p in f.properties()}
    used |= {s.property for s in (layer.style.size, layer.style.minzoom) if s}
    if missing := used - {p for f in data["features"] for p, v in f["properties"].items() if v is not None}:
        raise ValueError(f"ningún elemento tiene {sorted(missing)}")
    if bad := sorted({a3 for f in layer.fields if f.country for a3 in countries_in(f, data)} - valid):
        raise ValueError(f"códigos fuera de countries.json: {bad[:10]}")


def layer_entry(layer: Layer, accessed: str | None, data=None, a3_to_a2: dict[str, str] | None = None) -> dict:
    """Entrada de layers.json; `data` y `a3_to_a2` solo hacen falta con campos `country`."""
    d = layer.model_dump(mode="json", exclude={"source": {"module"}}, exclude_none=True)
    if layer.data.type != "live":
        d["data"]["file"] = f"layers/{layer.id}.{'pmtiles' if layer.data.type == 'pmtiles' else 'json'}"
    for field, out in zip(layer.fields, d["fields"]):
        if out.pop("country", None):
            out["countries"] = {a3: a3_to_a2[a3] for a3 in sorted(countries_in(field, data))}
    if accessed:
        d["source"]["accessed"] = accessed
    return d


def run_layers(layers: list[Layer], data_dir: Path = DATA, fetch=None, today: str | None = None) -> dict[str, str]:
    """Publica layers.json y los ficheros de las capas, y devuelve {id: motivo} de lo que falló (conserva lo anterior).

    `fetch(layer, valid)` da los datos de una capa geojson o flows; las pmtiles solo se comprueban y las live no se piden.
    """
    today = today or datetime.date.today().isoformat()
    fetch = fetch or (lambda x, valid: importlib.import_module(f"sources.{x.source.module}").layer(valid))
    valid = valid_codes(data_dir)
    a3_to_a2 = {a3: a2 for a2, a3 in a2_to_a3(data_dir).items()}
    prev = _read_json(data_dir / "layers.json") or {"generated": None, "layers": []}
    prev_layers = {x["id"]: x for x in prev["layers"]}
    out, failures = [], {}
    for layer in layers:
        accessed = data = None
        try:
            if layer.data.type == "pmtiles":
                with (data_dir / "layers" / f"{layer.id}.pmtiles").open("rb") as fh:
                    if fh.read(7) != b"PMTiles":
                        raise ValueError("no es un PMTiles")
            elif layer.data.type != "live":
                data = fetch(layer, valid)
                validate_layer(layer, data, valid)
                blob = dump_indicator(data)
                if len(blob) > MAX_BYTES:
                    raise ValueError(f"{len(blob)} bytes, más de {MAX_BYTES}")
                path = data_dir / "layers" / f"{layer.id}.json"
                accessed = today
                if path.exists() and path.read_bytes() == blob:
                    accessed = prev_layers.get(layer.id, {}).get("source", {}).get("accessed", today)
                else:
                    path.parent.mkdir(exist_ok=True)
                    path.write_bytes(blob)
        except Exception as exc:  # noqa: BLE001 — cualquier fallo deja publicado lo anterior
            failures[layer.id] = f"{type(exc).__name__}: {exc}"
            print(f"[{layer.id}] NO SE PUBLICA: {failures[layer.id]}", file=sys.stderr)
            if layer.id in prev_layers:
                out.append(prev_layers[layer.id])
            continue
        out.append(layer_entry(layer, accessed, data, a3_to_a2))
        print(f"[{layer.id}] {'sin cambios' if out[-1] == prev_layers.get(layer.id) else 'actualizada'}", file=sys.stderr)
    generated = prev["generated"] if out == prev["layers"] else today
    text = json.dumps({"generated": generated, "layers": out}, ensure_ascii=False, indent=2) + "\n"
    (data_dir / "layers.json").write_text(text, encoding="utf-8")
    published = {x["data"].get("file") for x in out}
    for orphan in (data_dir / "layers").glob("*.json"):  # los PMTiles se generan a mano y no se borran solos
        if f"layers/{orphan.name}" not in published:
            orphan.unlink()
            print(f"[{orphan.stem}] borrado: ya no es una capa", file=sys.stderr)
    return failures


def _read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def run(entries: list[Entry], data_dir: Path = DATA, fetch=None, today: str | None = None, fetch_facts=None,
        layers: list[Layer] | None = None, fetch_layer=None) -> dict[str, str]:
    """Publica los indicadores que pasan, facts.json y las capas, y devuelve {id: motivo} de lo que falló.

    `fetch(entry, valid)` da los registros de un indicador y `fetch_facts(valid)`, los datos de facts.json.
    Sin `layers`, las capas publicadas no se tocan.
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
    failures |= run_facts(data_dir, fetch_facts, today)
    return failures if layers is None else failures | run_layers(layers, data_dir, fetch_layer, today)


if __name__ == "__main__":
    catalog = load_catalog()
    sys.exit(2 if run(catalog, layers=load_layers({e.id for e in catalog})) else 0)
