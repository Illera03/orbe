"""Nombres, importancia y zoom de los ríos (geo/build_rivers.py), sin red."""

import json

import build_data as bd
from geo import build_rivers as br
from tests.test_geo import DATA, pmtiles_metadata


def tramo(name, rank=1.0, coords=((10, 50), (11, 51))):
    return {"properties": {"name_en": name, "scalerank": rank}, "geometry": {"type": "LineString", "coordinates": list(coords)}}


def nombres(*names):
    return {(f["properties"]["name_es"], f["properties"]["name_en"]) for f in br.features([tramo(n) for n in names])}


def test_los_tramos_de_un_rio_comparten_nombre():
    assert nombres("Firat", "Al Furat", "Euphrates") == {("Éufrates", "Euphrates")}
    assert nombres("Tuotuo", "Tongtian", "Yangtze") == {("Yangtsé", "Yangtze")}
    assert nombres("Rhein", "Rhine") == {("Rin", "Rhine")}
    # Cada nombre inglés tiene un solo nombre español.
    assert len({en for _, en in br.NAMES.values()}) == len(set(br.NAMES.values()))


def test_sin_traduccion_queda_el_nombre_local():
    assert nombres("Ebro") == {("Ebro", "Ebro")}


def test_fuera_los_tramos_sin_nombre_o_sin_geometria():
    assert br.features([tramo(None), tramo("Loire", coords=())]) == []


def test_errores_de_natural_earth():
    assert br.river({"name_en": "Drau", "scalerank": 6}, -19)["name_en"] == "Thjórsá"
    assert br.river({"name_en": "Drau", "scalerank": 7}, 12)["name_en"] == "Drava"
    assert br.river({"name_en": "Columbia", "scalerank": 4}, -116)["name_en"] == "Snake"
    assert br.river({"name_en": "Tongariro", "scalerank": 0}, 175)["importance"] == 1
    assert br.river({"name_en": "Irrawaddy Delta", "scalerank": 1}, 95)["importance"] == 6


def test_importancia_y_zoom():
    ranks = (0.0, 1.0, 2.0, 5.0, 6.0, 9.0, 10.0)
    out = [(f["properties"]["importance"], f["tippecanoe"]["minzoom"]) for f in br.features([tramo("Ebro", r) for r in ranks])]
    assert out == [(9, 0), (9, 0), (8, 1), (5, 4), (4, 4), (1, 7), (1, 7)]


def test_layers_yaml_coincide_con_el_fichero():
    layer = next(x for x in bd.load_layers(set()) if x.id == "rios")
    assert layer.style.minzoom.steps == br.MINZOOM
    [published] = json.loads(pmtiles_metadata(DATA / "layers" / "rios.pmtiles"))["vector_layers"]
    assert published["id"] == layer.data.sourceLayer
    assert set(published["fields"]) == {"name_es", "name_en", "importance"}
