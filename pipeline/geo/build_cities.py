"""Genera data/layers/ciudades.pmtiles (capa "cities") desde GeoNames: cities15000 y sus nombres alternativos.

Requisitos: uv y tippecanoe >= 2.79. Descarga unos 210 MB. Uso: uv run --directory pipeline python -m geo.build_cities
Al regenerarlo, actualiza `source.accessed` en layers.yaml.
"""

import csv
import io
import json
import math
import re
import subprocess
import sys
import unicodedata
import zipfile
from pathlib import Path

from sources.spread import min_zooms
from sources.web import get

SRC = "https://download.geonames.org/export/dump/{}.zip"
OUT = Path(__file__).resolve().parents[2] / "data" / "layers"
# Barrios (PPLX) y lugares históricos, abandonados o destruidos: no son ciudades de hoy.
EXCLUDED = {"PPLX", "PPLH", "PPLCH", "PPLQ", "PPLW"}
MIN_POPULATION = 1_000  # salvo capitales: fuera «Thomas Magena home» (0); quedan sedes de gobierno como Brades
# Fichas duplicadas y distritos numerados: «Redford DUPLICATE OF https://…», «Paris 15 Vaugirard», «Seen (Kreis 3)».
JUNK = re.compile(r"duplicate|https?:|\(Kreis \d+\)", re.I)
NUMBERED = re.compile(r"(.+?) \d\d\b")
# Pueblos y barrios con una población que no es suya, revisados a mano el 2026-12-28 con Wikipedia y Wikidata: los 100 más poblados
# sin rango administrativo ni cifra parecida en Wikidata, y nombres repetidos en el país con la misma población.
# También los quita del mapa interior (build_country_maps.py).
WRONG = {
    "1431383", "1431384", "1431388", "13734198",  # Hanjishart y Bunagam (Cachemira): la población es un id de GeoNames
    "506182",  # Port-Vladimir (Rusia): abandonado; 1.718 habitantes en 1959
    "1258393",  # Rasapūdipalem (India): barrio con la población de Visakhapatnam
    "60149",  # El Dibir (Somalia): 200.000 habitantes de otro lugar del mismo nombre
    "1852139", "11209896",  # Shinagawa (Shikoku) y Kotō (Kumamoto): la de los distritos de Tokio
    "1865689", "1852383",  # Aihara y Minato (Japón): barrios con la de Sagamihara y la de Wakayama
    "1841246",  # Masan (Gwangju, Corea del Sur): la de la antigua ciudad de Masan
    "9931406",  # Jianshui (China): la del condado de Jianshui, en otra prefectura
    "1194041",  # Mohammadpur (Naogaon, Bangladés): la del distrito de Daca
    "1332083", "124878", "193627", "1711082",  # Bahawalnagar, Marāgheh, Karuri e Iligan: copias lejos de la ciudad real
    "3448742",  # São José (Braço do Norte, Brasil): 200.000 en un municipio de 34.000
    "1723510", "1978681",  # Budta y Malingao (Filipinas): barrios rurales con más de un millón
    "1259239",  # Punāsa (India): 350.000; 7.225 en el censo de 2011
    "101760",  # Sulţānah (Arabia Saudí): parte de Medina
}
# Ciudades reales a las que GeoNames da la población de su distrito o comarca: Nowrangapur, Arifwala, Chunian, Bilimora, Jalalpur
# Pirwala, Pindi Bhattian y Tando Bago. Salen sin población y, al repartir los zooms, cuentan como el mínimo de cities15000.
NO_POPULATION, LAYER_MIN = {"1261162", "1184370", "1180942", "1275610", "1176358", "1168021", "1163964"}, 15_000
# Distritos de más de 100.000 habitantes que GeoNames da como ciudades (ids por ciudad, revisados a mano el 2026-12-25 con las
# clases de Wikidata). Solo partes de la propia ciudad, ya contadas en su población, no los municipios de su área metropolitana.
DISTRICTS = {
    "Ciudad de México": """3526683 3514674 3530139 3515428 3827409 3514450 3532497 3526700 3827408 3827406 3515463
        3523760 3530049""",
    "Estambul": """747323 742394 751324 7627067 738377 738329 747340 7628420 7628416 741763 6947637
        747158 739549 737071 750662 6947639""",
    "Esmirna y Ankara": """7701384 320857 308988 306641 320257 6955677""",
    "Bangkok": """7026720 7026886 7027003 1619485 7026785 7026787 1608236 1619532 7026776 6694101 6845329
        7026837 1607782 1605403 1619460 7026999 7026898 7027001 7026833 6908641 1610858 1605843
        8355932""",
    "Hanói": """8616121 1564064 13405933 8616127 8616118 8616113 7289846 1566566 13680023 8616124""",
    "Ciudad Ho Chi Minh": """9645085 9645084 9645072 9645086 9645071 9645073 1581461""",
    "Shanghái": """1798524 1800480 1816917 1798439 1787375 1787957 1815611 1808090 8307452""",
    "Tokio": """8469289 8469284 8715035 8469285 13353696 13353695""",
    "Taipéi": """1671467""",
    "Hong Kong": """1931681 1818953 1818304 1819607 1818379 1819757""",
    "Singapur": """1880159 1880283 1880348 1880574 1881953 1881955 1882155 1882316 1884365 1884367 1884382
        1884386 1884737 7289760""",
    "Kuala Lumpur": """1735162 1777077 11054399 12750606 13118233 13118362""",
    "Daca": """1199503 1209106 9827976 11876505 13589478""",
    "Pionyang y Bagdad": """1874533 7802746""",
    "Luanda": """2239888 10627325 13546341 13546342 13546343""",
    "Conakry y Lagos": """2422488 2566633""",
    "Nueva York": """5110302 5133273 5125771 5110266 5139568""",
    "Montreal": """13546323 13546324 13546319 13546322 13546316 13546317""",
    "Ottawa": """5962204 6087029 8556295""",
    "La Habana y Río de Janeiro": """3568342 7290718""",
    "Londres": """2646003 2634341 2655775 2656333 11777624 2636503 2651817 2646277 2649997 2647425 2635608
        2634838 2651621""",
    "Varsovia": """755330 757065 764484 776029 776103 776251 6545326 6545348""",
    "Madrid, Roma, Bratislava y Moscú": """3124964 3125239 3183539 3058213 511510 569273""",
}
SAME_KM = 10  # dos fichas con el mismo nombre y región a menos distancia son la misma ciudad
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


def plain(name: str) -> str:
    name = unicodedata.normalize("NFKD", name.casefold())
    return re.sub(r"\bcity\b|[^\w\s]|\s", "", name)


def km(a: list[str], b: list[str]) -> float:
    (y1, x1), (y2, x2) = ((float(c[4]), float(c[5])) for c in (a, b))
    return 111.2 * math.hypot(y1 - y2, (x1 - x2) * math.cos(math.radians(y1)))


def real_cities(cities: list[list[str]]) -> list[list[str]]:
    """Sin barrios ni distritos, fichas de borrador ni repetidas; de dos iguales queda la capital o la más poblada."""
    known = {(c[8], c[1]) for c in cities}
    skip = WRONG.union(*(ids.split() for ids in DISTRICTS.values()))
    kept, seen = [], {}
    for c in sorted(cities, key=lambda c: (c[7] != "PPLC", -int(c[14]), int(c[0]))):
        numbered = NUMBERED.match(c[1])
        if (c[7] in EXCLUDED or c[0] in skip or JUNK.search(c[1]) or (numbered and (c[8], numbered[1]) in known)
                or (int(c[14]) < MIN_POPULATION and c[7] != "PPLC")):
            continue
        same = seen.setdefault((c[8], c[10], plain(c[1])), [])
        if all(km(c, other) > SAME_KM for other in same):
            same.append(c)
            kept.append(c)
    return kept


def features(cities: list[list[str]], names: dict[tuple[str, str], str]) -> list[dict]:
    rows = [(c[0], c[1], float(c[5]), float(c[4]), c[7] == "PPLC", int(c[14])) for c in real_cities(cities)]
    rows.sort(key=lambda r: (-(LAYER_MIN if r[0] in NO_POPULATION else r[5]) * (CAPITAL_BONUS if r[4] else 1), int(r[0])))
    zooms = min_zooms([(r[2], r[3]) for r in rows], GAP, MAX_ZOOM)
    return [
        {
            "type": "Feature",
            "tippecanoe": {"minzoom": z},
            "geometry": {"type": "Point", "coordinates": [lon, lat]},
            "properties": {
                "name_es": names.get((id_, "es"), name),
                "name_en": names.get((id_, "en"), name),
                **({"population": population} if population and id_ not in NO_POPULATION else {}),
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
