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
# Q43113623: «parte de un sitio del patrimonio mundial»; Q16617071: «sitio natural del patrimonio mundial».
SINCE = """  UNION { ?item p:P757/pq:P580 ?since }
  UNION { ?item p:P1435 ?as . ?as ps:P1435 ?whs ; pq:P580 ?since FILTER(?whs IN (wd:Q43113623, wd:Q16617071)) }
}"""
PARTS = "SELECT ?item ?coord ?since WHERE { VALUES ?item { %s }\n  { ?item wdt:P625 ?coord }\n" + SINCE
DETAILS = """SELECT ?item ?st ?rank ?start ?end ?coord ?crit ?es ?en ?mul ?title ?official ?since ?links WHERE {
  VALUES ?item { %s }
  { ?item p:P1435 ?st . ?st ps:P1435 wd:Q9259 ; wikibase:rank ?rank .
    OPTIONAL { ?st pq:P580 ?start } OPTIONAL { ?st pq:P582 ?end } }
  UNION { ?item wdt:P625 ?coord }
  UNION { ?item wdt:P2614/rdfs:label ?crit FILTER(LANG(?crit) = "en") }
  UNION { ?item rdfs:label ?es FILTER(LANG(?es) = "es") }
  UNION { ?item rdfs:label ?en FILTER(LANG(?en) = "en") }
  UNION { ?item rdfs:label ?mul FILTER(LANG(?mul) = "mul") }
  UNION { ?article schema:about ?item ; schema:isPartOf <https://es.wikipedia.org/> ; schema:name ?title }
  UNION { ?item p:P1435 ?as . ?as ps:P1435 wd:Q9259 ; pq:P1448 ?official FILTER(LANG(?official) = "es") }
  UNION { ?item wikibase:sitelinks ?links }
""" + SINCE


# Nombres en español que faltan en Wikidata, solo de los más conocidos, por número de sitio. El nombre oficial que da
# Wikidata está mal en el 779 (letras estropeadas) y el 1593 (es de otro sitio), y anticuado en el 759 y el 761.
NAMES_ES = {
    55: "Ciudad minera de Røros y la Circunferencia", 79: "Pafos", 97: "Conjunto histórico de Split con el palacio de Diocleciano",
    125: "Región natural, cultural e histórica de Kotor", 240: "Conjunto monumental de Khajuraho", 370: "Castillo y catedral de Durham",
    393: "Sitio arqueológico de Delfos", 426: "Palacio de Westminster, abadía de Westminster e iglesia de Santa Margarita",
    493: "Ciudad medieval de Rodas", 527: "Kiev: catedral de Santa Sofía, edificios monásticos y Lavra de las Cuevas",
    550: "Centro histórico de San Gimignano", 624: "Ciudad de Bamberg", 699: "Ciudad de Luxemburgo: barrios antiguos y fortificaciones",
    717: "Centro histórico de Siena", 759: "Líneas de defensa hidráulica holandesas",
    761: "Isla Kunta Kinteh y sitios conexos", 779: "Monte Emei y Gran Buda de Leshan", 787: "Los trulli de Alberobello", 795: "Greenwich marítimo",
    810: "Ciudad histórica de Trogir", 826: "Portovenere, Cinque Terre e islas Palmaria, Tino y Tinetto",
    827: "Catedral, Torre Cívica y Piazza Grande de Módena", 828: "Centro histórico de Urbino", 948: "Ciudad antigua de Hoi An",
    958: "Ciudad amurallada de Bakú, palacio de los Shirvanshah y torre de la Doncella", 1024: "Ciudades del barroco tardío del Val di Noto",
    1155: "Centro histórico de Ratisbona y Stadtamhof", 1195: "Fiordos del oeste de Noruega", 1314: "Mar de Frisia", 1430: "Mar de arena de Namib",
    1519: "Afrodisias", 1551: "Ciudad histórica de Ahmedabad", 1593: "Túmulos funerarios de Mozu-Furuichi", 1714: "Eje central de Pekín",
    1726: "Palacios del rey Luis II de Baviera: Neuschwanstein, Linderhof, Schachen y Herrenchiemsee",
}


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


def first_year(dates: list[str | None]) -> int:
    return min((int(s[:4]) for s in dates if s and s[:4] >= FIRST), default=NO_YEAR)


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
            bool(i["current"]), -first_year(i["current"]), bool(i["es"] and i["en"]), len((i["en"] or i["mul"] or i["es"])[0])))
        es, en, mul = ((site[k] or [None])[0] for k in ("es", "en", "mul"))
        # Sin etiqueta en español: el título de su artículo en la Wikipedia en español o el nombre oficial de la designación.
        es = es or NAMES_ES.get(number) or next(iter(site["title"] + [re.sub(r"([,:])(?=[^\W\d])", r"\1 ", o) for o in sorted(site["official"])]), None)
        props = {"name_es": es or mul or en, "name_en": en or mul or es}
        props = {k: v[0].upper() + v[1:] for k, v in props.items()}  # Wikidata: «iglesia de Wies»
        # La fecha de su designación o, si falta, la de otra entidad del mismo sitio, la de su número o la de sus componentes.
        parts_since = [s for q in components[number] for s in items[q]["since"]]
        for dates in (site["current"], [s for i in group for s in i["current"]], [s for i in group for s in i["since"]], parts_since):
            if (year := first_year(dates)) < NO_YEAR:
                props["year"] = year
                break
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
    complete = {r["item"] for r in details if "coord" in r} & {r["item"] for r in details if r.get("start", "") >= FIRST}
    missing = {site_number(r["id"]) for r in ids if r["item"] not in complete} - {None}
    extra = sorted({q for n, qs in parts(ids).items() if n in missing for q in qs} - set(items))
    for i in range(0, len(extra), BATCH):
        details += query(PARTS % " ".join(f"wd:{q}" for q in extra[i:i + BATCH]))
    data = parse(ids, details)
    if not MIN_SITES <= len(data["features"]) <= MAX_SITES:
        raise ValueError(f"{len(data['features'])} sitios, fuera de [{MIN_SITES}, {MAX_SITES}]")
    return data
