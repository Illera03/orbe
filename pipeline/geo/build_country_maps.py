"""Genera data/countries/map/<ISO3>.json (mapa interior de la ficha) y data/countries/map.json (fuentes y licencias).

Provincias de Natural Earth 1:10m y ciudades de GeoNames. Descarga unos 260 MB.
Uso: uv run --directory pipeline python -m geo.build_country_maps
Al regenerarlo, actualiza ACCESSED.
"""

import gzip
import io
import json
import math
import sys
import zipfile
from collections import Counter, defaultdict

from geo.build_cities import SRC as GEONAMES
from geo.build_cities import alternate_names, plain, real_cities, table
from geo.build_countries import camera_bbox
from geo.build_provinces import DATA, country, load, locator, polygons
from sources.web import get

OUT = DATA / "countries" / "map"
ACCESSED = "2026-12-25"
SOURCES = [
    {
        "id": "naturalearth", "fields": ["provinces", "outline"],
        "source": {"name": "Natural Earth, 1:10m Admin 1 – States, Provinces (v5.1.2)", "accessed": ACCESSED,
                   "url": "https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-1-states-provinces/"},
        "license": {"id": "PD", "url": "https://www.naturalearthdata.com/about/terms-of-use/", "attribution": "Natural Earth",
                    "commercial": True},
    },
    {
        "id": "geonames", "fields": ["cities"],
        "source": {"name": "GeoNames, cities1000", "accessed": ACCESSED, "url": "https://www.geonames.org/"},
        "license": {"id": "CC-BY-4.0", "url": "https://creativecommons.org/licenses/by/4.0/",
                    "attribution": "GeoNames (geonames.org), CC BY 4.0", "commercial": True},
    },
]
# Encuadres fijados a mano porque el de countries.json deja fuera la capital: Kiribati se ve por las islas Gilbert (Tarawa y casi
# toda la población) y no por Kiritimati, y en Turcas y Caicos y en Pitcairn falta la isla capital, que 1:50m no dibuja.
FRAMES = {"KIR": (172.5, -3.0, 177.2, 3.6), "PCN": (-130.8, -25.2, -124.7, -23.8), "TCA": (-72.5, 21.1, -71.0, 22.0)}
MIN_SEEN = 0.9  # parte del país que debe caber en el encuadre de countries.json; si no, se calcula con las islas de 1:10m
# Provincias que se quedan fuera (ne_id): están fuera del encuadre y dibujarlas dejaría ilegible el resto, o no son una provincia
# más. La ficha las nombra (`omitted`). Las demás salen siempre, aunque el encuadre las deje fuera (Hawái). Un test compara la lista con la fuente.
EXCLUDED = {
    1159311355, 1159311599, 1159315647, 1159315617, 1159315621,  # Francia: Guayana, Martinica, Guadalupe, Reunión y Mayotte
    1159315527, 1159316513, 1159316511,  # Países Bajos: Bonaire, San Eustaquio y Saba
    1159315481, 1159315959,  # Santa Elena: Tristán de Acuña y Ascensión
    1159315815, 1159316587,  # Mauricio: Agaléga y Rodrigues
    1159317947, 1159317941, 1159317943,  # Tierras Australes Francesas: Dispersas, Crozet, San Pablo y Nueva Ámsterdam
    1159315469,  # Noruega: Bouvet
    1159315603, 1159313269,  # Australia: Macquarie (de Tasmania) y Lord Howe (de Nueva Gales del Sur)
    1159315503, 1159315483,  # Nueva Zelanda: Tokelau y Kermadec (sin habitantes)
    1159315645,  # China: Paracelso (ver PARACEL)
    1159315561, 1159315631, 1159315543, 1159315611,  # islotes sin nombre de Anguila, Colombia, Venezuela y Kiribati
}
PARACEL = 1159315645  # en disputa y sin dibujar en el mapa principal: ni se dibujan ni se nombran
FAR_SHARE = 0.01  # de una provincia fuera del encuadre, solo las islas con al menos esta parte de la mayor
MARGIN = 0.02  # grados: el bbox sale de 1:50m y redondeado
MAX_GZIP = 30 * 1024
SIZE = 350  # px del lado mayor del mapa en la ficha: de aquí salen las tolerancias
TOLERANCES = (0.25, 0.35, 0.5, 0.7)  # px que puede moverse una línea al simplificarla: la primera con la que cabe en MAX_GZIP
MIN_AREA, MIN_RINGS = 0.3, 60  # px²: las islas menores se quitan (más cuanto mayor la tolerancia), salvo las 60 mayores del país y la mayor de cada provincia
MIN_CITIES, MAX_CITIES = 8, 10
GAPS = (36, 28, 20)  # px entre ciudades: se acercan solo si no salen MIN_CITIES
TOP, TOP_GAP = 4, 14  # a las cuatro mayores les basta menos: Nueva York queda a 16 px de Washington
SEAT_BONUS = 2  # las sedes administrativas cuentan doble: GeoNames da poblaciones imposibles a algún pueblo (Port-Vladimir, 339.094)
# Pueblos con una población que no es suya (El Dibir, en Somalia, y Shinagawa, en Shikoku, con la del distrito de Tokio) y
# asentamientos (STLMT), que GeoNames da como ciudades palestinas.
SKIP, SKIP_CLASS = {"60149", "1852139"}, "STLMT"
MIN_SHARE = 0.005  # población mínima respecto a la mayor ciudad del país: fuera los pueblos de países con grandes ciudades


def in_frame(x: float, y: float, frame) -> bool:
    w, s, e, n = frame
    return s - MARGIN <= y <= n + MARGIN and (x - w + MARGIN) % 360 <= (e - w) % 360 + 2 * MARGIN if w != -180 else y <= n


def middle(ring: list) -> tuple[float, float]:
    xs, ys = [p[0] for p in ring], [p[1] for p in ring]
    return (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2


def ring_area(pts: list) -> float:
    return sum(x1 * y2 - x2 * y1 for (x1, y1, *_), (x2, y2, *_) in zip(pts, pts[1:])) / 2


def center(frame) -> tuple[float, float]:
    w, s, e, n = frame
    if s == -90:
        return 0, -90  # Antártida: desde el polo
    return round((w + (e - w) % 360 / 2 + 180) % 360 - 180, 2), round((s + n) / 2, 2)


def projector(lon0: float, lat0: float):
    """Azimutal equivalente centrada en el país, la misma que dibuja la ficha; radio 1 e `y` hacia el norte."""
    sin0, cos0 = math.sin(math.radians(lat0)), math.cos(math.radians(lat0))

    def project(p):
        lon, lat = math.radians(p[0] - lon0), math.radians(p[1])
        sin, cos = math.sin(lat), math.cos(lat)
        k = math.sqrt(2 / max(1e-12, 1 + sin0 * sin + cos0 * cos * math.cos(lon)))
        return k * cos * math.sin(lon), k * (cos0 * sin - sin0 * cos * math.cos(lon))

    return project


def area(ring: list, project) -> float:
    """Área con signo en la proyección: positiva si el anillo gira en sentido antihorario visto desde fuera del globo."""
    return ring_area([project(p) for p in ring])


def vertex(p) -> tuple[float, float]:
    """Un solo nombre para cada punto del globo: -180 es 180 y el polo no tiene longitud."""
    lon, lat = p[:2]
    return (180.0 if lon == -180 or abs(lat) == 90 else lon, lat)


def merge_seam(rings: list[list]) -> list[list]:
    """Anillos sin los bordes recorridos en los dos sentidos: la costura del antimeridiano (Rusia, Fiyi, Antártida)."""
    edges = Counter((a, b) for r in rings for a, b in zip(r, r[1:]))
    if not any((b, a) in edges for a, b in edges):
        return rings
    nexts = defaultdict(list)
    for a, b in edges:
        if (b, a) not in edges:
            nexts[a].append(b)
    out = []
    while nexts:
        start = next(iter(nexts))
        ring = [start]
        while len(ring) == 1 or ring[-1] != start:
            here = ring[-1]
            ring.append(nexts[here].pop())
            if not nexts[here]:
                del nexts[here]
        out.append(ring)
    return out


def simplify(line: list, project, tolerance: float) -> list:
    """Douglas-Peucker en la proyección; en un anillo conserva también el punto más lejano del primero."""
    pts = [project(p) for p in line]
    last = len(line) - 1
    keep = {0, last}
    if line[0] == line[-1]:
        far = max(range(last), key=lambda i: math.dist(pts[0], pts[i]))
        keep.add(far)
        stack = [(0, far), (far, last)]
    else:
        stack = [(0, last)]
    while stack:
        i, j = stack.pop()
        if j - i < 2:
            continue
        (x, y), (x2, y2) = pts[i], pts[j]
        dx, dy = x2 - x, y2 - y
        d2 = dx * dx + dy * dy

        def off(k):
            px, py = pts[k][0] - x, pts[k][1] - y
            t = min(1, max(0, (px * dx + py * dy) / d2)) if d2 else 0
            return math.hypot(px - t * dx, py - t * dy)

        k = max(range(i + 1, j), key=off)
        if off(k) > tolerance:
            keep.add(k)
            stack += [(i, k), (k, j)]
    return [line[i] for i in sorted(keep)]


def arcs(rings: list[list]) -> list[list[list]]:
    """Cada anillo partido en los puntos donde se juntan tres límites, para que los vecinos compartan los mismos arcos."""
    around = defaultdict(set)
    for ring in rings:
        for a, b in zip(ring, ring[1:]):
            around[a].add(b)
            around[b].add(a)
    out = []
    for ring in rings:
        body = ring[:-1]
        cuts = [i for i, p in enumerate(body) if len(around[p]) > 2]
        # Sin cruces, el anillo empieza en su punto menor: el enclave y el hueco que lo rodea salen iguales.
        first = cuts[0] if cuts else body.index(min(body))
        body = body[first:] + body[:first]
        body.append(body[0])
        stops = [i - first for i in cuts] or [0]
        out.append([body[i : j + 1] for i, j in zip(stops, [*stops[1:], len(body) - 1])])
    return out


def draw(provinces: list[tuple[dict, list]], frame, tolerance: float) -> tuple[dict, float]:
    """`rotate`, `provinces` y `outline` del fichero. `provinces` son pares (propiedades, polígonos) ya dentro del encuadre.

    También devuelve el lado mayor del país en la proyección.
    """
    lon0, lat0 = center(frame)
    project = projector(lon0, lat0)
    shapes = []  # (provincia, polígono, anillo), con el exterior de cada polígono primero
    for i, (_, polys) in enumerate(provinces):
        polys = [[[vertex(p) for p in r] for r in poly] for poly in polys]
        polys = [[[p for p, q in zip(r, [None, *r]) if p != q] for r in poly] for poly in polys]
        merged = merge_seam([r for poly in polys for r in poly])
        if len(merged) != sum(map(len, polys)) or any(len(a) != len(b) for a, b in zip(merged, (r for p in polys for r in p))):
            polys = [[r] for r in merged if len(r) > 3]
        shapes += [(i, (i, j), r) for j, poly in enumerate(polys) for r in poly]

    xy = [project(p) for _, _, r in shapes for p in r]
    span = max(max(c) - min(c) for c in zip(*xy))
    px = span / SIZE
    min_area = MIN_AREA * tolerance / TOLERANCES[0]
    sizes = [abs(area(r, project)) / px**2 for _, _, r in shapes]
    outer = [k for k, (_, poly, _) in enumerate(shapes) if not k or shapes[k - 1][1] != poly]
    keep = set(sorted(outer, key=lambda k: -sizes[k])[:MIN_RINGS])
    keep |= {max((k for k in outer if shapes[k][0] == i), key=lambda k: sizes[k]) for i in range(len(provinces))}
    keep |= {k for k in outer if sizes[k] >= min_area}
    kept_polys = {shapes[k][1] for k in keep}
    keep |= {k for k, (_, poly, _) in enumerate(shapes) if poly in kept_polys and sizes[k] >= min_area}

    # Una décima de píxel: ni decimales de sobra en Rusia ni de menos en el Vaticano.
    digits = max(0, math.ceil(-math.log10(math.degrees(px) / 10)))
    order = sorted(keep)
    split = arcs([shapes[k][2] for k in order])
    canonical = lambda arc: tuple(arc if (arc[0], arc[1]) <= (arc[-1], arc[-2]) else arc[::-1])  # noqa: E731
    uses = Counter(canonical(a) for ring in split for a in ring)
    simple = {a: simplify(list(a), project, tolerance * px) for a in uses}

    def tidy(line):
        line = [(round(x, digits), round(y, digits)) for x, y in line]
        return [p for p, q in zip(line, [None, *line]) if p != q]

    features = [[] for _ in provinces]
    outline, seen = [], set()
    for k, ring in zip(order, split):
        i, poly, full = shapes[k]
        lines = [simple[c] if (c := canonical(a)) == tuple(a) else simple[c][::-1] for a in ring]
        done = tidy([lines[0][0]] + [p for line in lines for p in line[1:]])
        exterior = poly not in seen
        edge = [line for line, a in zip(lines, ring) if uses[canonical(a)] == 1]
        if len(done) < 4 or not area(done, project):
            if not exterior:
                continue
            # Menor que un píxel: seis de sus puntos, sin redondear.
            done = [full[j * (len(full) - 1) // 6] for j in range(6)]
            done = [*dict.fromkeys(done), done[0]]
            edge = [done] if edge else []
        else:
            edge = [tidy(line) for line in edge]
        # d3-geo quiere el exterior en sentido horario; al revés, rellena el resto del globo.
        if (area(done, project) > 0) == exterior:
            done.reverse()
        if exterior:
            seen.add(poly)
            features[i].append([])
        features[i][-1].append(done)
        outline += [line for line in edge if len(line) > 1]
    return {
        "rotate": [-lon0, -lat0],
        "provinces": {"type": "FeatureCollection", "features": [
            {"type": "Feature", "properties": props, "geometry": {"type": "MultiPolygon", "coordinates": polys}}
            for (props, _), polys in zip(provinces, features)
        ]},
        "outline": {"type": "MultiLineString", "coordinates": outline},
    }, span


def pick_cities(cities: list[dict], frame, span: float) -> list[dict]:
    """Capitales y luego las más pobladas, separadas entre sí; de mayor a menor importancia."""
    project = projector(*center(frame))
    cities = sorted(cities, key=lambda c: (not c.get("capital"), -c["population"] * (SEAT_BONUS if c["seat"] else 1)))
    biggest = max((c["population"] for c in cities), default=0)
    cities = [c for c in cities if c.get("capital") or c["population"] >= MIN_SHARE * biggest]
    top = [c["id"] for c in sorted(cities, key=lambda c: -c["population"])[:TOP]]
    for gap in GAPS:
        chosen, spots = [], []
        for c in cities:
            spot = project((c["lon"], c["lat"]))
            apart = (TOP_GAP if c["id"] in top else gap) * span / SIZE
            if len(chosen) < MAX_CITIES and (c.get("capital") or all(math.dist(spot, s) >= apart for s in spots)):
                chosen.append(c)
                spots.append(spot)
        if len(chosen) >= MIN_CITIES:
            break
    return chosen


def capital_ids(cities: list[dict], names: set[str]) -> set[str]:
    """Las capitales de la ficha (facts.json) buscadas por nombre y, si ninguna aparece así, la de GeoNames."""
    if not names:
        return set()
    found = {}
    for c in sorted(cities, key=lambda c: c["population"]):
        for n in {plain(c["name"]["es"]), plain(c["name"]["en"])} & names:
            found[n] = c["id"]
    return set(found.values()) or {c["id"] for c in cities if c["pplc"]}


def province_name(p: dict) -> dict:
    """Propiedades de la provincia; vacías en las seis a las que Natural Earth no da nombre."""
    es, en = p["name_es"] or p["name"], p["name_en"] or p["name"]
    return {"name": {"es": es, "en": en}} if es and en else {}


def frame_of(bbox: list[float], polys: list) -> list[float]:
    """El encuadre de countries.json o, si 1:50m se dejó buena parte de las islas (Maldivas, Cook), el mismo criterio en 1:10m."""
    full = camera_bbox({"type": "MultiPolygon", "coordinates": [[[p[:2] for p in poly[0]]] for poly in polys]})
    seen, total = (sum(abs(ring_area(p[0])) for p in polys if in_frame(*middle(p[0]), f)) for f in (bbox, full))
    return bbox if seen >= MIN_SEEN * total else full


def main() -> None:
    countries = {c["a3"]: c for c in json.loads((DATA / "geo" / "countries.json").read_text(encoding="utf-8"))}
    facts = json.loads((DATA / "countries" / "facts.json").read_text(encoding="utf-8"))["countries"]
    raw = load("ne_10m_admin_1_states_provinces")
    owner = locator((country(f["properties"]["adm0_a3"]), rings) for f in raw for rings in polygons(f["geometry"]))
    whole = defaultdict(list)
    for f in raw:
        whole[country(f["properties"]["adm0_a3"])] += polygons(f["geometry"])
    frames = {a3: FRAMES.get(a3) or frame_of(c["bbox"], whole[a3]) for a3, c in countries.items()}
    print("encuadre propio:", {a3: f for a3, f in frames.items() if f != countries[a3]["bbox"]})
    omitted = defaultdict(list)
    provinces, far = defaultdict(list), defaultdict(list)  # `far`: cajas de las islas que salen fuera del encuadre
    for f in raw:
        a3 = country(f["properties"]["adm0_a3"])
        if a3 not in countries:
            continue
        if (ne_id := f["properties"]["ne_id"]) in EXCLUDED:
            if ne_id != PARACEL and (props := province_name(f["properties"])):
                omitted[a3].append(props["name"])
            continue
        polys = sorted(polygons(f["geometry"]), key=lambda poly: -abs(ring_area(poly[0])))
        inside = [poly for poly in polys if in_frame(*middle(poly[0]), frames[a3])]
        if not inside or (inside[0] is not polys[0] and a3 not in FRAMES):
            inside = [poly for poly in polys if abs(ring_area(poly[0])) >= FAR_SHARE * abs(ring_area(polys[0][0]))]
            far[a3] += [[side(p[i] for p in poly[0]) for side, i in ((min, 0), (min, 1), (max, 0), (max, 1))] for poly in inside]
        provinces[a3].append((province_name(f["properties"]), inside))

    def read(body):
        with zipfile.ZipFile(io.BytesIO(body)) as z:
            return list(table(io.StringIO(z.read("cities1000.txt").decode())))

    rows = real_cities(get(GEONAMES.format("cities1000"), parse=read))
    with zipfile.ZipFile(io.BytesIO(get(GEONAMES.format("alternateNamesV2"), timeout=300))) as z:
        with z.open("alternateNamesV2.txt") as fh:
            names = alternate_names(table(io.TextIOWrapper(fh, "utf-8")), {c[0]: c[1] for c in rows})
    a3_of = {c["a2"]: a3 for a3, c in countries.items()}
    cities = defaultdict(list)
    for c in rows:
        a3, lon, lat = a3_of.get(c[8]), round(float(c[5]), 3), round(float(c[4]), 3)
        # El país de GeoNames y el del mapa tienen que coincidir (Crimea, Chipre del Norte, asentamientos…); en la costa puede no
        # haber. Las capitales entran siempre: Nicosia queda justo al otro lado de la línea.
        if c[0] in SKIP or c[7] == SKIP_CLASS:
            continue
        if a3 and any(in_frame(lon, lat, f) for f in (frames[a3], *far[a3])) and (c[7] == "PPLC" or owner(lon, lat) <= {a3}):
            cities[a3].append({"id": c[0], "pplc": c[7] == "PPLC", "seat": c[7].startswith(("PPLA", "PPLC")),
                               "lon": lon, "lat": lat, "population": int(c[14]),
                               "name": {"es": names.get((c[0], "es"), c[1]), "en": names.get((c[0], "en"), c[1])}})

    OUT.mkdir(parents=True, exist_ok=True)
    sizes, no_cities, no_capital = {}, [], []
    dumps = lambda x: json.dumps(x, ensure_ascii=False, separators=(",", ":"))  # noqa: E731
    for a3 in countries:
        if not provinces[a3]:
            continue
        wanted = {plain(n) for c in facts.get(a3, {}).get("capitals", []) for n in c.values()}
        capitals = capital_ids(cities[a3], wanted)
        found = [c | ({"capital": True} if c["id"] in capitals else {}) for c in cities[a3]]
        for tolerance in TOLERANCES:
            shape, span = draw(provinces[a3], frames[a3], tolerance)
            shape["cities"] = [
                {k: c[k] for k in ("name", "lon", "lat", "population", "capital") if c.get(k)}
                for c in pick_cities(found, frames[a3], span)
            ]
            if omitted[a3]:
                shape["omitted"] = sorted(omitted[a3], key=lambda name: name["es"])
            text = dumps(shape) + "\n"
            sizes[a3] = len(gzip.compress(text.encode(), mtime=0))
            if sizes[a3] <= MAX_GZIP:
                break
        no_cities += [a3] * (not shape["cities"])
        no_capital += [a3] * bool(wanted and not capitals)
        (OUT / f"{a3}.json").write_text(text, encoding="utf-8")
    (DATA / "countries" / "map.json").write_text(dumps({"sources": SOURCES}) + "\n", encoding="utf-8")
    top = sorted(sizes.items(), key=lambda x: -x[1])
    print(f"OK: {len(sizes)} países, {sum(sizes.values())} bytes con gzip; mayores: {top[:8]}; mediana: {top[len(top) // 2]}")
    print(f"sin fichero: {sorted(set(countries) - set(sizes))}; sin ciudades: {no_cities}; sin su capital: {no_capital}")
    if top[0][1] > MAX_GZIP:
        sys.exit(f"{top[0][0]} pesa más de {MAX_GZIP} bytes con gzip")


if __name__ == "__main__":
    main()
