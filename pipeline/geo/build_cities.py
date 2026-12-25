"""Genera data/layers/ciudades.pmtiles (capa "cities") desde GeoNames: cities15000 y sus nombres alternativos.

Requisitos: uv y tippecanoe >= 2.79. Descarga unos 210 MB. Uso: uv run --directory pipeline python -m geo.build_cities
Al regenerarlo, actualiza `source.accessed` en layers.yaml.
"""

import csv
import io
import json
import subprocess
import sys
import zipfile
from pathlib import Path

from sources.spread import min_zooms
from sources.web import get

SRC = "https://download.geonames.org/export/dump/{}.zip"
OUT = Path(__file__).resolve().parents[2] / "data" / "layers"
# Barrios (PPLX) y lugares históricos, abandonados o destruidos: no son ciudades de hoy.
EXCLUDED = {"PPLX", "PPLH", "PPLCH", "PPLQ", "PPLW"}
GAP, MAX_ZOOM = 40, 8  # px entre ciudades y zoom en el que ya salen todas
CAPITAL_BONUS = 4  # al repartir los zooms, una capital cuenta como una ciudad con cuatro veces su población


def table(lines):
    return csv.reader(lines, delimiter="\t", quoting=csv.QUOTE_NONE)


def alternate_names(rows, main: dict[str, str]) -> dict[tuple[str, str], str]:
    """{(geonameid, idioma): nombre} en es y en, vigente y no coloquial, de las ciudades de `main` ({geonameid: principal}).

    Por orden: el marcado como preferido, en inglés el que coincide con el principal, los no abreviados y el más antiguo.
    """
    best: dict[tuple[str, str], tuple] = {}
    for name_id, geoname_id, lang, name, preferred, short, colloquial, historic, _, until in rows:
        if lang not in ("es", "en") or geoname_id not in main or "1" in (colloquial, historic) or until:
            continue
        rank = (preferred != "1", lang == "en" and name != main[geoname_id], short == "1", int(name_id), name)
        key = (geoname_id, lang)
        if key not in best or rank < best[key]:
            best[key] = rank
    return {k: rank[-1] for k, rank in best.items()}


def features(cities: list[list[str]], names: dict[tuple[str, str], str]) -> list[dict]:
    rows = [(c[0], c[1], float(c[5]), float(c[4]), c[7] == "PPLC", int(c[14])) for c in cities if c[7] not in EXCLUDED]
    rows.sort(key=lambda r: (-r[5] * (CAPITAL_BONUS if r[4] else 1), int(r[0])))
    zooms = min_zooms([(r[2], r[3]) for r in rows], GAP, MAX_ZOOM)
    return [
        {
            "type": "Feature",
            "tippecanoe": {"minzoom": z},
            "geometry": {"type": "Point", "coordinates": [lon, lat]},
            "properties": {
                "name_es": names.get((id_, "es"), name),
                "name_en": names.get((id_, "en"), name),
                **({"population": population} if population else {}),
                **({"status": "Capital"} if capital else {}),
            },
        }
        for (id_, name, lon, lat, capital, population), z in zip(rows, zooms)
    ]


def read_cities(body: bytes) -> list[list[str]]:
    with zipfile.ZipFile(io.BytesIO(body)) as z:
        return list(table(io.StringIO(z.read("cities15000.txt").decode())))


def main() -> None:
    cities = get(SRC.format("cities15000"), parse=read_cities)
    with zipfile.ZipFile(io.BytesIO(get(SRC.format("alternateNamesV2"), timeout=300))) as z:
        with z.open("alternateNamesV2.txt") as fh:
            names = alternate_names(table(io.TextIOWrapper(fh, "utf-8")), {c[0]: c[1] for c in cities})
    rows = features(cities, names)
    if len(rows) < 25_000:
        sys.exit(f"solo {len(rows)} ciudades")
    OUT.mkdir(exist_ok=True)
    # -r1, -pf y -pk: tippecanoe no descarta ninguna ciudad; el reparto por zoom es el de `minzoom`.
    # cwd, salida relativa, -n/-N fijos y GeoJSON por stdin: los metadatos no guardan rutas de la máquina.
    subprocess.run(
        ["tippecanoe", "-q", "-o", "ciudades.pmtiles", "--force", "-l", "cities", "-n", "cities", "-N", "GeoNames cities15000",
         "-Z0", f"-z{MAX_ZOOM}", "-r1", "-pf", "-pk", "-b0"],
        input="\n".join(json.dumps(f, ensure_ascii=False) for f in rows).encode(), cwd=OUT, check=True,
    )
    print(f"OK: data/layers/ciudades.pmtiles ({(OUT / 'ciudades.pmtiles').stat().st_size} bytes, {len(rows)} ciudades)")


if __name__ == "__main__":
    main()
