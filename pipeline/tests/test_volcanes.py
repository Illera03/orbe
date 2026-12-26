import pytest

from sources import volcanes


def volcano(n, last, elevation=100):
    return {"geometry": {"coordinates": [n, 0]}, "properties": {
        "Volcano_Number": n, "Volcano_Name": f"V{n}", "Country": "X", "Elevation": elevation, "Last_Eruption_Year": last}}


def test_volcanes():
    rows = [volcano(1, None, None), volcano(2, -8300), volcano(3, 2025)]
    props = [f["properties"] for f in volcanes.parse({"numberMatched": 3, "features": rows})["features"]]
    assert [(p["name"], p.get("last")) for p in props] == [("V3", 2025), ("V2", -8300), ("V1", None)]
    assert "last" not in props[2] and "elevation" not in props[2] and props[0]["zoom"] == 0
    with pytest.raises(ValueError, match="cortada"):
        volcanes.parse({"numberMatched": 9, "features": rows})


def test_volcanes_sin_anio_cero():
    data = volcanes.parse({"numberMatched": 1, "features": [volcano(1, 0)]})
    assert "last" not in data["features"][0]["properties"]


def test_volcanes_respuesta_vacia(monkeypatch):
    monkeypatch.setattr(volcanes, "get", lambda url, parse: {"numberMatched": 0, "features": []})
    with pytest.raises(ValueError, match="0 volcanes"):
        volcanes.layer(set())
