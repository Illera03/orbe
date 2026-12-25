import gzip
import json
import struct
from pathlib import Path

import pycountry
import pytest

DATA = Path(__file__).resolve().parents[2] / "data"
COUNTRIES = json.loads((DATA / "geo" / "countries.json").read_text(encoding="utf-8"))
# Códigos de usuario aceptados (no son ISO oficial): Kosovo, como en el Banco Mundial y Intl.DisplayNames.
USER_ASSIGNED = {"XKX": "XK"}


def test_tabla_completa():
    assert len(COUNTRIES) >= 200
    assert all(set(c) == {"a3", "a2", "bbox", "point"} for c in COUNTRIES)


def test_codigos_validos_y_coherentes():
    for c in COUNTRIES:
        if c["a3"] in USER_ASSIGNED:
            assert c["a2"] == USER_ASSIGNED[c["a3"]]
            continue
        iso = pycountry.countries.get(alpha_3=c["a3"])
        assert iso is not None, f"{c['a3']} no es ISO 3166-1 alfa-3"
        assert iso.alpha_2 == c["a2"], f"{c['a3']}: alfa-2 {c['a2']} != {iso.alpha_2}"


@pytest.mark.parametrize("key", ["a3", "a2"])
def test_sin_duplicados(key):
    codes = [c[key] for c in COUNTRIES]
    assert len(codes) == len(set(codes))


def test_bbox_en_rango():
    for c in COUNTRIES:
        w, s, e, n = c["bbox"]
        assert -180 <= w <= 180 and -180 <= e <= 180, c
        assert -90 <= s < n <= 90, c
        assert w != e, c


def test_antimeridiano():
    # oeste > este significa que el encuadre cruza el antimeridiano (para la cámara, este + 360).
    cruzan = {c["a3"] for c in COUNTRIES if c["bbox"][0] > c["bbox"][2]}
    assert cruzan == {"FJI", "NZL", "RUS"}  # USA tiene encuadre fijo (BBOX_OVERRIDE)


def test_punto_dentro_del_bbox():
    for c in COUNTRIES:
        (x, y), (w, s, e, n) = c["point"], c["bbox"]
        assert s <= y <= n and (w <= x <= e if w <= e else x >= w or x <= e), c


def test_ningun_fichero_de_datos_supera_2_mb():
    # Las provincias (y las variantes de su prueba, #146) y las capas PMTiles se piden por rangos: el tope es para lo que se descarga entero.
    por_rangos = {DATA / "geo" / "provinces.pmtiles", *(DATA / "poc").glob("provincias-*.pmtiles"), *(DATA / "layers").glob("*.pmtiles")}
    grandes = [p for p in DATA.rglob("*") if p.is_file() and p not in por_rangos and p.stat().st_size > 2 * 1024 * 1024]
    assert not grandes, grandes


def pmtiles_metadata(path: Path) -> str:
    # Cabecera PMTiles v3: offset y longitud de los metadatos en los bytes 24-40 y compresión interna en el 97.
    raw = path.read_bytes()
    assert raw[:7] == b"PMTiles" and raw[7] == 3, path
    off, length = struct.unpack_from("<QQ", raw, 24)
    meta = raw[off : off + length]
    return (gzip.decompress(meta) if raw[97] == 2 else meta).decode("utf-8")


@pytest.mark.parametrize("path", sorted(DATA.rglob("*.pmtiles")), ids=lambda p: str(p.relative_to(DATA)))
def test_pmtiles_sin_rutas_locales(path):
    meta = pmtiles_metadata(path)
    json.loads(meta)
    assert not [r for r in ("/Users/", "/home/", "/tmp", "/private/") if r in meta], meta


def test_provincias():
    path = DATA / "geo" / "provinces.pmtiles"
    raw = path.read_bytes()
    assert (raw[100], raw[101]) == (4, 7)  # zoom mínimo y máximo en la cabecera
    layers = {x["id"]: set(x["fields"]) for x in json.loads(pmtiles_metadata(path))["vector_layers"]}
    assert layers == {"provinces": {"a3"}, "borders": {"disputed"}}
