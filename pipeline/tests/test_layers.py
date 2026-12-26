"""Contrato de las capas superpuestas (layers.yaml → layers.json), sin red."""

import json
import shutil

import pytest
import yaml
from pydantic import ValidationError

import build_data as bd
import resumen

INDICATORS = {e.id for e in bd.load_catalog()}
RAW = yaml.safe_load((bd.ROOT / "layers.yaml").read_text(encoding="utf-8"))
QUAKES = next(x for x in RAW if x["id"] == "terremotos")
VALID = bd.valid_codes()

POINTS = {
    **QUAKES,
    "id": "volcanes",
    "data": {"type": "geojson"},
    "style": {
        "color": "volcano", "icon": "M12 2 L22 22 H2 Z",
        "size": {"property": "elevation", "domain": [0, 7000], "range": [4, 12]},
    },
    "fields": [
        {"property": {"es": "name_es", "en": "name_en"}, "label": {"es": "Nombre", "en": "Name"}, "format": "text", "title": True},
        {"property": "last", "label": {"es": "Última erupción", "en": "Last eruption"}, "format": "year"},
    ],
    "source": {**QUAKES["source"], "module": "gvp"},
}
FLOWS = {
    **QUAKES,
    "id": "migrantes",
    "kind": "flows",
    "year": 2024,
    "data": {"type": "flows"},
    "style": {"color": "flow", "size": {"property": "value", "range": [1, 8]}},
    "fields": [{"property": "value", "label": {"es": "Personas", "en": "People"}, "format": "number"}],
    "source": {**QUAKES["source"], "module": "undesa"},
}
PMTILES = {
    **QUAKES,
    "id": "ciudades",
    "data": {"type": "pmtiles", "sourceLayer": "cities"},
    "style": {"color": "city", "minzoom": {"property": "population", "steps": [[15000, 6], [1000000, 2]]}},
    "source": {**QUAKES["source"], "accessed": "2026-01-01"},
}


def collection(coords=(-3.7, 40.4), geometry="Point", **props):
    props = {"name_es": "Teide", "name_en": "Teide", "last": 1909, "elevation": 3715, **props}
    return {"type": "FeatureCollection", "features": [
        {"type": "Feature", "geometry": {"type": geometry, "coordinates": list(coords)}, "properties": props}]}


@pytest.fixture
def data_dir(tmp_path):
    (tmp_path / "geo").mkdir()
    shutil.copy(bd.DATA / "geo" / "countries.json", tmp_path / "geo" / "countries.json")
    return tmp_path


def publish(data_dir, raws, by_id=None, today="2026-01-01"):
    layers = [bd.Layer.model_validate(r) for r in raws]
    failures = bd.run_layers(layers, data_dir, fetch=lambda x, v: by_id[x.id], today=today)
    return failures, {x["id"]: x for x in json.loads((data_dir / "layers.json").read_text())["layers"]}


def test_campo_de_paises(data_dir):
    raw = {**POINTS, "fields": [*POINTS["fields"], {"property": "pais", "label": {"es": "País", "en": "Country"}, "format": "text", "country": True}]}
    failures, out = publish(data_dir, [raw], {"volcanes": collection(pais="JPN-RUS:administered")})
    assert failures == {} and out["volcanes"]["fields"][-1]["countries"] == {"JPN": "JP", "RUS": "RU"}
    assert "country" not in out["volcanes"]["fields"][-1]
    for bad, msg in (("Italy", "mal escritos"), ("ITA:claimed", "mal escritos"), ("ITA-ZZZ", "countries.json")):
        assert msg in publish(data_dir, [raw], {"volcanes": collection(pais=bad)})[0]["volcanes"]


def test_capa_en_vivo_valida(data_dir):
    failures, out = publish(data_dir, [QUAKES])
    assert failures == {} and not (data_dir / "layers").exists()
    # Lo publicado es lo del YAML tal cual: una capa live no se descarga ni lleva fecha de consulta.
    assert out == {"terremotos": QUAKES}


def test_capas_con_fichero(data_dir):
    (data_dir / "layers").mkdir()
    (data_dir / "layers" / "ciudades.pmtiles").write_bytes(b"PMTiles\x03")
    failures, out = publish(data_dir, [POINTS, FLOWS, PMTILES], {"volcanes": collection(), "migrantes": [["ESP", "FRA", 5]]})
    assert failures == {}
    assert [x["data"]["file"] for x in out.values()] == ["layers/volcanes.json", "layers/migrantes.json", "layers/ciudades.pmtiles"]
    assert out["volcanes"]["source"]["accessed"] == "2026-01-01" and "module" not in out["volcanes"]["source"]
    assert out["migrantes"]["year"] == 2024
    assert json.loads((data_dir / "layers" / "migrantes.json").read_text()) == [["ESP", "FRA", 5]]


@pytest.mark.parametrize(
    "base, change, msg",
    [
        (QUAKES, {"license": None}, "license"),
        (QUAKES, {"license": {**QUAKES["license"], "attribution": ""}}, "attribution"),
        (QUAKES, {"style": {"color": "#ff0000"}}, "color"),
        (QUAKES, {"style": {"color": "quake", "icon": "<svg onload=x>"}}, "icon"),
        (QUAKES, {"style": {"color": "quake", "size": {"property": "mag", "domain": [8, 2], "range": [1, 2]}}}, "crecientes"),
        (QUAKES, {"otro": 1}, "otro"),
        (QUAKES, {"data": {**QUAKES["data"], "defaultVariant": "mes"}}, "variante por defecto"),
        (QUAKES, {"fields": [{k: v for k, v in f.items() if k != "title"} for f in QUAKES["fields"]]}, "title"),
        (QUAKES, {"kind": "flows"}, "van siempre juntos"),
        (QUAKES, {"style": {"color": "quake", "size": {"property": "mag", "range": [1, 2]}}}, "domain es obligatorio"),
        (FLOWS, {"style": {"color": "flow", "size": {"property": "value", "domain": [0, 9], "range": [1, 2]}}}, "domain es obligatorio"),
        (FLOWS, {"style": {"color": "flow", "size": {"property": "x", "range": [1, 2]}}}, "la única property es value"),
        (POINTS, {"source": QUAKES["source"]}, "source.module"),
        (PMTILES, {"source": QUAKES["source"]}, "source.accessed"),
        (PMTILES, {"style": {"color": "city", "minzoom": {"property": "p", "steps": [[5, 1], [1, 2]]}}}, "crecientes"),
    ],
)
def test_capa_invalida(base, change, msg):
    with pytest.raises(ValidationError, match=msg):
        bd.Layer.model_validate({k: v for k, v in {**base, **change}.items() if v is not None})


def test_id_repetido(tmp_path):
    path = tmp_path / "layers.yaml"
    path.write_text(yaml.safe_dump([{**QUAKES, "id": "poblacion"}]), encoding="utf-8")
    with pytest.raises(ValueError, match="poblacion"):
        bd.load_layers(INDICATORS, path)
    path.write_text(yaml.safe_dump([QUAKES, QUAKES]), encoding="utf-8")
    with pytest.raises(ValueError, match="repetidos"):
        bd.load_layers(INDICATORS, path)


def test_bubbles_exige_total():
    raw = bd.load_catalog()[0].model_dump()
    with pytest.raises(ValidationError, match="measure: total"):
        bd.Entry.model_validate({**raw, "layer": "bubbles", "measure": "rate"})
    assert bd.Entry.model_validate({**raw, "layer": "bubbles", "measure": "total"}).layer == "bubbles"


@pytest.mark.parametrize(
    "raw, data, msg",
    [
        (POINTS, {"type": "FeatureCollection", "features": []}, "FeatureCollection"),
        (POINTS, collection([200, 0]), "fuera de rango"),
        (POINTS, collection([[0, 0], [1, 1]], "LineString"), "geometría"),
        (POINTS, collection(name_en=None), "sin título"),
        (POINTS, collection(elevation=None), "elevation"),
        (FLOWS, [], "sin datos"),
        (FLOWS, [["ESP", "WLD", 5]], "countries.json"),
        (FLOWS, [["ESP", "ESP", 5]], "origen igual"),
        (FLOWS, [["ESP", "FRA", 0]], "no positivo"),
        (FLOWS, [["ESP", "FRA", 5], ["ESP", "FRA", 6]], "duplicados"),
    ],
)
def test_datos_invalidos(raw, data, msg):
    with pytest.raises(ValueError, match=msg):
        bd.validate_layer(bd.Layer.model_validate(raw), data, VALID)


def test_lineas_validas():
    layer = bd.Layer.model_validate({**POINTS, "kind": "lines"})
    bd.validate_layer(layer, collection([[0, 0], [1, 1]], "LineString"), VALID)
    bd.validate_layer(layer, collection([[[0, 0], [1, 1]], [[2, 2], [3, 3]]], "MultiLineString"), VALID)


def test_sin_cambios_y_fallos_no_dejan_diff(data_dir, monkeypatch):
    files = lambda: {p: p.read_bytes() for p in data_dir.rglob("*.json")}  # noqa: E731
    publish(data_dir, [QUAKES, POINTS], {"volcanes": collection()})
    before = files()
    assert publish(data_dir, [QUAKES, POINTS], {"volcanes": collection()}, "2026-02-01")[0] == {}
    assert files() == before
    assert publish(data_dir, [QUAKES, POINTS], {}, "2026-02-01")[0].keys() == {"volcanes"}  # la descarga falla
    assert files() == before
    monkeypatch.setattr(bd, "MAX_BYTES", 10)
    assert "más de 10" in publish(data_dir, [QUAKES, POINTS], {"volcanes": collection(last=2000)}, "2026-02-01")[0]["volcanes"]
    assert files() == before


def test_resumen_cuenta_las_capas(data_dir):
    def go(raws, by_id, today):
        layers = [bd.Layer.model_validate(r) for r in raws]
        code = resumen.main(data_dir / "r.md", [], data_dir, today=today, layers=layers, fetch_layer=lambda x, v: by_id[x.id])
        return code, (data_dir / "r.md").read_text()

    code, md = go([QUAKES, POINTS], {"volcanes": collection()}, "2026-01-01")
    assert code == 0 and "- Capas publicadas: 2" in md and "- `terremotos`: nueva" in md
    assert "Sin cambios" in go([QUAKES, POINTS], {"volcanes": collection()}, "2026-02-01")[1]
    # Mismo día: el cambio se ve aunque source.accessed no se mueva.
    assert "- `volcanes`: con cambios" in go([QUAKES, POINTS], {"volcanes": collection(last=2000)}, "2026-01-01")[1]
    code, md = go([QUAKES, POINTS], {}, "2026-02-01")
    assert code == 2 and "- `volcanes`: KeyError" in md and "sin publicación previa" not in md
    assert "- `volcanes`: retirada" in go([QUAKES], {}, "2026-02-01")[1]
    assert not (data_dir / "layers" / "volcanes.json").exists()


def test_capas_publicadas_al_dia():
    """data/layers.json está generado desde layers.yaml, y cada fichero de data/layers es de una capa."""
    out = json.loads((bd.DATA / "layers.json").read_text())["layers"]
    layers = bd.load_layers(INDICATORS)
    a3_to_a2 = {a3: a2 for a2, a3 in bd.a2_to_a3().items()}
    data = lambda x: json.loads((bd.DATA / "layers" / f"{x.id}.json").read_text()) if x.source.module else None  # noqa: E731
    assert out == [bd.layer_entry(x, o["source"].get("accessed"), data(x), a3_to_a2) for x, o in zip(layers, out, strict=True)]
    files = {x["data"]["file"] for x in out if "file" in x["data"]}
    assert {f"layers/{p.name}" for p in (bd.DATA / "layers").glob("*")} == files
