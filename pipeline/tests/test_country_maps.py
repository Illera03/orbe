"""Mapa interior por país (data/countries/map/) y límites de provincia sin tramos por el mar, sin red."""

import gzip
import json
from collections import Counter
from pathlib import Path

import pytest

from geo import build_country_maps as cm
from geo.build_provinces import DATA, on_land

COUNTRIES = {c["a3"]: c for c in json.loads((DATA / "geo" / "countries.json").read_text(encoding="utf-8"))}
FILES = sorted(cm.OUT.glob("*.json"))
FRAME = (0, 0, 4, 2)


def square(w, s, e, n):
    return [[w, s], [e, s], [e, n], [w, n], [w, s]]


def line(*points, ne_id=1):
    return {"type": "Feature", "properties": {"ne_id": ne_id}, "geometry": {"type": "LineString", "coordinates": list(points)}}


def test_limites_por_el_mar():
    provinces = [{"geometry": {"type": "Polygon", "coordinates": [r]}} for r in (square(0, 0, 2, 2), square(2, 0, 4, 2))]
    border, sea = line([2, 0], [2, 2]), line([6, 0], [6, 2])
    mixed = line([2, -1], [2, 0], [2, 2])
    lake = line([1, 0.5], [1, 1.5])  # dentro de una provincia, sin ser su borde: un lago o un río
    out, removed, cut = on_land([border, sea, mixed, lake], provinces)
    assert (removed, cut) == (1, 1)
    assert out[0] is border and out[2] is lake
    assert out[1]["geometry"] == {"type": "MultiLineString", "coordinates": [[[2, 0], [2, 2]]]}


def test_provincias_vecinas_comparten_limite_y_contorno_sin_el():
    provinces = [({"name": {"es": "A", "en": "A"}}, [[square(0, 0, 2, 2)]]), ({}, [[square(2, 0, 4, 2)]])]
    shape, _ = cm.draw(provinces, FRAME, 0.25)
    project = cm.projector(-shape["rotate"][0], -shape["rotate"][1])
    a, b = (f["geometry"]["coordinates"][0][0] for f in shape["provinces"]["features"])
    assert {(2, 0), (2, 2)} <= set(a) & set(b)
    assert cm.area(a, project) < 0 and cm.area(b, project) < 0  # horario: d3-geo no rellena el resto del globo
    steps = [frozenset(s) for part in shape["outline"]["coordinates"] for s in zip(part, part[1:])]
    assert len(steps) == 6 and frozenset({(2, 0), (2, 2)}) not in steps


def test_antimeridiano_sin_costura():
    shape, _ = cm.draw([({}, [[square(178, 0, 180, 2)], [square(-180, 0, -178, 2)]])], (178, 0, -178, 2), 0.25)
    polys = shape["provinces"]["features"][0]["geometry"]["coordinates"]
    assert len(polys) == 1 and len(polys[0]) == 1
    assert shape["rotate"] == [180, -1] or shape["rotate"] == [-180, -1]
    assert not any({p, q} == {(180, 0), (180, 2)} for part in shape["outline"]["coordinates"] for p, q in zip(part, part[1:]))


def city(id_, lon, population, **extra):
    return {"id": id_, "lon": lon, "lat": 1, "population": population, "seat": False, **extra}


def test_ciudades_separadas_y_con_capital():
    big = [city(f"g{i}", 3, 9_000_000) for i in range(cm.TOP)]
    near, tiny = city("near", 3.1, 900_000), city("tiny", 1, 1_500)
    capital = city("cap", 2, 2_000, capital=True)
    chosen = [c["id"] for c in cm.pick_cities([*big, near, tiny, capital], FRAME, cm.math.radians(4))]
    assert chosen == ["cap", "g0"]


def test_capitales_de_la_ficha():
    cities = [
        {"id": "1", "name": {"es": "Sucre", "en": "Sucre"}, "pplc": True, "population": 5},
        {"id": "2", "name": {"es": "La Paz", "en": "La Paz"}, "pplc": False, "population": 9},
        {"id": "3", "name": {"es": "La Paz", "en": "La Paz"}, "pplc": False, "population": 1},
    ]
    assert cm.capital_ids(cities, {"sucre", "lapaz"}) == {"1", "2"}
    assert cm.capital_ids(cities, {"otra"}) == {"1"}
    assert cm.capital_ids(cities, set()) == set()


def test_un_fichero_por_pais():
    assert {p.stem for p in FILES} == set(COUNTRIES)
    sources = json.loads((DATA / "countries" / "map.json").read_text(encoding="utf-8"))["sources"]
    assert [s["id"] for s in sources] == ["naturalearth", "geonames"]
    assert all(s["source"]["url"] and s["source"]["accessed"] and s["license"]["id"] and s["license"]["url"] for s in sources)


@pytest.mark.parametrize("path", FILES, ids=lambda p: p.stem)
def test_fichero_publicado(path):
    raw = path.read_bytes()
    assert len(gzip.compress(raw, mtime=0)) <= cm.MAX_GZIP
    data = json.loads(raw)
    assert set(data) - {"omitted"} == {"rotate", "provinces", "outline", "cities"}
    project = cm.projector(-data["rotate"][0], -data["rotate"][1])
    assert data["provinces"]["features"] and data["outline"]["coordinates"]
    for f in data["provinces"]["features"]:
        assert not f["properties"] or all(f["properties"]["name"][k] for k in ("es", "en"))
        assert f["geometry"]["coordinates"]
        for exterior, *holes in f["geometry"]["coordinates"]:
            assert all(len(r) >= 4 and r[0] == r[-1] for r in (exterior, *holes))
            assert cm.area(exterior, project) < 0 and all(cm.area(h, project) > 0 for h in holes)
    assert all(-180 <= x <= 180 and -90 <= y <= 90 for part in data["outline"]["coordinates"] for x, y in part)
    assert len(data["cities"]) <= cm.MAX_CITIES
    assert all(c["name"]["es"] and c["name"]["en"] for c in data["cities"])


def test_ninguna_provincia_falta_sin_estar_excluida():
    # Provincias de la fuente por país, {ne_id: nombre en inglés}, de ne_10m_admin_1_states_provinces v5.1.2.
    source = json.loads((Path(__file__).parent / "fixtures" / "provinces_ne.json").read_text(encoding="utf-8"))
    assert cm.EXCLUDED <= {int(i) for names in source.values() for i in names}
    for path in FILES:
        published = Counter(f["properties"].get("name", {}).get("en") for f in json.loads(path.read_bytes())["provinces"]["features"])
        expected = Counter(name for i, name in source[path.stem].items() if int(i) not in cm.EXCLUDED)
        assert published == expected, (path.stem, expected - published, published - expected)


def test_provincias_omitidas_con_nombre():
    omitted = {p.stem: [n["es"] for n in data["omitted"]] for p in FILES if "omitted" in (data := json.loads(p.read_bytes()))}
    assert omitted["FRA"] == ["Guadalupe", "Guayana Francesa", "Martinica", "Mayotte", "Reunión"]
    assert omitted["NLD"] == ["Bonaire", "Saba", "San Eustaquio"]
    # Ni las Paracelso (CHN) ni los islotes sin nombre (AIA, COL, VEN, KIR).
    assert set(omitted) == {"ATF", "AUS", "FRA", "MUS", "NLD", "NOR", "NZL", "SHN"}
    assert sum(map(len, omitted.values())) == len(cm.EXCLUDED) - 5


def test_capital_en_todos_los_que_la_tienen():
    facts = json.loads((DATA / "countries" / "facts.json").read_text(encoding="utf-8"))["countries"]
    without = {
        p.stem for p in FILES
        if facts.get(p.stem, {}).get("capitals") and not any(c.get("capital") for c in json.loads(p.read_text(encoding="utf-8"))["cities"])
    }
    assert without == {"IOT"}  # la base de Diego García no está en GeoNames
