"""Patrimonio mundial desde Wikidata (CC0), sin datos de la UNESCO (D19).

Un sitio es un número de la lista (P757), sin los sufijos de sus ampliaciones: 155, 155bis y 155ter son el mismo.
Los componentes (155-003) solo dan sus coordenadas al sitio que no tiene las suyas. No salen los sitios retirados de la
lista o unidos a otro: su designación (P1435) está, pero con fecha de fin.
Las candidaturas no están en P757.
"""

import json
import math
import re
from collections import defaultdict

from sources.spread import min_zooms
from sources.web import get

URL = "https://query.wikidata.org/sparql"
BATCH = 400
GAP, MAX_ZOOM = 40, 7  # px entre iconos y zoom en el que ya salen todos
# La UNESCO cuenta 1.273 desde julio de 2026 y suma unos 25 al año: fuera de aquí, la consulta o la fuente han cambiado.
MIN_SITES, MAX_SITES = 1200, 1500
NO_YEAR = 9999
FIRST = "1978"  # primeras inscripciones: un año anterior es un error de la fuente
SITE = re.compile(r"(\d+)(?:bis|ter|quater|quinquies|rev)*")
IDS = 'SELECT ?item ?id WHERE { ?item wdt:P757 ?id }'
PARTS = "SELECT ?item ?coord WHERE { VALUES ?item { %s } ?item wdt:P625 ?coord }"
DETAILS = """SELECT ?item ?st ?rank ?start ?end ?coord ?crit ?es ?en ?mul ?links WHERE {
  VALUES ?item { %s }
  { ?item p:P1435 ?st . ?st ps:P1435 wd:Q9259 ; wikibase:rank ?rank .
    OPTIONAL { ?st pq:P580 ?start } OPTIONAL { ?st pq:P582 ?end } }
  UNION { ?item wdt:P625 ?coord }
  UNION { ?item wdt:P2614/rdfs:label ?crit FILTER(LANG(?crit) = "en") }
  UNION { ?item rdfs:label ?es FILTER(LANG(?es) = "es") }
  UNION { ?item rdfs:label ?en FILTER(LANG(?en) = "en") }
  UNION { ?item rdfs:label ?mul FILTER(LANG(?mul) = "mul") }
  UNION { ?item wikibase:sitelinks ?links }
}"""


def query(sparql: str) -> list[dict]:
    data = get(URL, {"query": sparql}, "application/sparql-results+json", json.loads)
    return [{k: v["value"].rpartition("/")[2] if k in ("item", "st") else v["value"] for k, v in b.items()}
            for b in data["results"]["bindings"]]


def site_number(whs_id: str) -> int | None:
    m = SITE.fullmatch(whs_id)
    return int(m[1]) if m else None


def parts(ids: list[dict]) -> dict[int, list[str]]:
    """{número de sitio: entidades de sus componentes}."""
    out = defaultdict(list)
    for r in ids:
        head, dash, _ = r["id"].partition("-")
        if dash and (number := site_number(head)):
            out[number].append(r["item"])
    return out


def medoid(points: list[list[float]]) -> list[float]:
    """El punto más cercano al resto: un sitio con varias coordenadas sale una vez y en una de ellas."""
    return min(sorted(points), key=lambda p: sum(math.dist(p, q) for q in points))


def kind(criteria: list[str]) -> tuple[str, str] | None:
    """Tipo según los criterios de inscripción: del i al vi son culturales y del vii al x, naturales."""
    found = {m[1] for c in criteria if (m := re.fullmatch(r"\(([ivx]+)\)", c))}
    cultural, natural = found & {"i", "ii", "iii", "iv", "v", "vi"}, found & {"vii", "viii", "ix", "x"}
    if cultural and natural:
        return "Mixto", "Mixed"
    return ("Cultural", "Cultural") if cultural else ("Natural", "Natural") if natural else None


def first_year(item: dict) -> int:
    return min((int(s[:4]) for s in item["current"] if s and s[:4] >= FIRST), default=NO_YEAR)


def parse(ids: list[dict], details: list[dict]) -> dict:
    items: dict[str, dict] = defaultdict(lambda: defaultdict(list))
    for r in details:
        if "st" in r:
            ended = "end" in r or r["rank"].endswith("DeprecatedRank")
            items[r["item"]]["ended" if ended else "current"].append(r.get("start"))
            continue
        for k, v in r.items():
            if k != "item":
                items[r["item"]][k].append(v)
    components = parts(ids)
    sites = defaultdict(set)
    for r in ids:
        if number := site_number(r["id"]):
            sites[number].add(r["item"])

    rows = []
    for number, qids in sorted(sites.items()):
        group = [items[q] for q in sorted(qids)]
        # Si el sitio no tiene coordenadas, valen las de sus componentes.
        extra = [c for q in sorted(components[number]) for c in items[q]["coord"]]
        found = [i for i in group if (i["current"] or not i["ended"]) and (i["coord"] or extra) and (i["es"] or i["en"] or i["mul"])]
        if not found:
            continue
        # Wikidata pone el mismo número al sitio y a alguna de sus partes («Palacio de Versalles» y «Palacio y parque de
        # Versalles»): vale el inscrito antes y, a igualdad, el que tiene nombre en los dos idiomas y más largo, como el oficial.
        site = max(found, key=lambda i: (
            bool(i["current"]), -first_year(i), bool(i["es"] and i["en"]), len((i["en"] or i["mul"] or i["es"])[0])))
        es, en, mul = ((site[k] or [None])[0] for k in ("es", "en", "mul"))
        props = {"name_es": es or mul or en, "name_en": en or mul or es}
        props = {k: v[0].upper() + v[1:] for k, v in props.items()}  # Wikidata: «iglesia de Wies»
        if (year := first_year(site)) < NO_YEAR:
            props["year"] = year
        if type_ := kind(site["crit"]):
            props["type_es"], props["type_en"] = type_
        coords = [[float(x) for x in c.removeprefix("Point(").removesuffix(")").split()] for c in site["coord"] or extra]
        rows.append((max(int(n) for i in group for n in i["links"] or ["0"]), number, medoid(coords), props))
    rows.sort(key=lambda r: (-r[0], r[1]))  # antes, los que están en más Wikipedias
    zooms = min_zooms([p for _, _, p, _ in rows], GAP, MAX_ZOOM)
    return {"type": "FeatureCollection", "features": [
        {"type": "Feature", "geometry": {"type": "Point", "coordinates": [round(c, 3) for c in p]}, "properties": {**props, "zoom": z}}
        for (_, _, p, props), z in zip(rows, zooms)
    ]}


def layer(valid: set[str]) -> dict:
    ids = query(IDS)
    items = sorted({r["item"] for r in ids if site_number(r["id"])})
    details = []
    for i in range(0, len(items), BATCH):
        details += query(DETAILS % " ".join(f"wd:{q}" for q in items[i:i + BATCH]))
    located = {r["item"] for r in details if "coord" in r}
    missing = {site_number(r["id"]) for r in ids if r["item"] not in located} - {None}
    extra = sorted({q for n, qs in parts(ids).items() if n in missing for q in qs} - set(items))
    for i in range(0, len(extra), BATCH):
        details += query(PARTS % " ".join(f"wd:{q}" for q in extra[i:i + BATCH]))
    data = parse(ids, details)
    if not MIN_SITES <= len(data["features"]) <= MAX_SITES:
        raise ValueError(f"{len(data['features'])} sitios, fuera de [{MIN_SITES}, {MAX_SITES}]")
    return data
