"""Genera data/geo/provinces.pmtiles: líneas de provincia (admin-1) y fronteras de países 1:10m de Natural Earth (D85).

Requisitos: uv y tippecanoe >= 2.79. Uso:
  uv run --directory pipeline python geo/build_provinces.py             # la definitiva y las dos de data/poc/
  uv run --directory pipeline python geo/build_provinces.py <carpeta>   # todas, para comparar tamaños
"""

import json
import math
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
import urllib.request
from collections import defaultdict
from pathlib import Path

SRC = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/{}.geojson"
DATA = Path(__file__).resolve().parents[2] / "data"
# La definitiva (D85) y las dos variantes de la prueba, que se retiran al cerrar M4.
PUBLISHED = {"geo/provinces": "lines-z7-s4", "poc/provincias-poligonos": "poly-z7-s4", "poc/provincias-lineas": "lines-z7-s4"}
# Códigos propios de Natural Earth -> countries.json. Baikonur y Guantánamo van con el país que las contiene, como en 1:50m.
A3_FIX = {"SDS": "SSD", "PSX": "PSE", "SAH": "ESH", "KOS": "XKX", "ALD": "ALA", "KAB": "KAZ", "USG": "CUB"}
# Sin fila en countries.json (sin código ISO, o islotes que 1:50m no dibuja): se pintan, pero no son un país seleccionable.
NOT_IN_TABLE = {"SOL", "CYN", "KAS", "IOA", "ATC", "ESB", "WSB", "GIB", "UMI", "CSI", "PGA", "CLP"}
# Tesela habitual para comparar: el centro de España a z6.
TYPICAL = (6, 31, 24)
# Estuarios de EE. UU. que Natural Earth da como mar y sí llevan el límite entre estados: ne_id de la línea -> (O, S, E, N) del río.
ESTUARIES = {
    1746750493: (-77.1, 38.7, -77.0, 39.0),  # Potomac en Washington
    1746750495: (-77.4, 37.9, -76.32, 38.8),  # Potomac hasta la bahía de Chesapeake
    1746750497: (-75.7, 39.4, -75.4, 39.9),  # Delaware hasta su bahía
    1746750499: (-75.5, 39.7, -75.0, 40.1),  # Delaware en Filadelfia
    1746750507: (-74.1, 40.6, -73.9, 41.0),  # Hudson
    1746750509: (-87.6, 30.28, -87.3, 30.5),  # Perdido
    1746750517: (-124.02, 46.1, -123.1, 46.3),  # Columbia
}


def load(name: str) -> list[dict]:
    with urllib.request.urlopen(SRC.format(name)) as r:
        return [f for f in json.load(r)["features"] if f["geometry"]]


def features(raw: list[dict], props) -> str:
    return "\n".join(
        json.dumps({"type": "Feature", "properties": props(f["properties"]), "geometry": f["geometry"]}, ensure_ascii=False)
        for f in raw
    )


def country(a3: str | None) -> str:
    return A3_FIX.get(a3, a3) or ""


def iso(code: str) -> str:
    """ISO 3166-2, o vacío si Natural Earth se lo inventa (termina en ~ o no tiene la forma)."""
    return code if re.fullmatch(r"[A-Z]{2}-[A-Z0-9]{1,3}", code or "") else ""


def polygons(geom: dict) -> list:
    return [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]


def locator(shapes):
    """`f(lon, lat)`: etiquetas de los polígonos que contienen el punto. `shapes` son pares (etiqueta, anillos)."""
    rows = defaultdict(list)
    for label, rings in shapes:
        for ring in rings:
            for (x1, y1, *_), (x2, y2, *_) in zip(ring, ring[1:]):
                for k in range(math.floor(min(y1, y2) * 4), math.floor(max(y1, y2) * 4) + 1):
                    rows[k].append((x1, y1, x2, y2, label))

    def at(x: float, y: float) -> set:
        odd = set()
        for x1, y1, x2, y2, label in rows.get(math.floor(y * 4), ()):
            if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
                odd ^= {label}
        return odd

    return at


def on_land(lines: list[dict], provinces: list[dict]) -> tuple[list[dict], int, int]:
    """Las líneas sin sus tramos por el mar, cuántas eran enteras de mar y cuántas se han recortado.

    Un tramo va por el mar si no es borde de ninguna provincia y su punto medio cae fuera de todas. Los polígonos de
    Natural Earth cubren ríos y lagos interiores, así que esos límites se quedan.
    """
    shapes = [(None, rings) for f in provinces for rings in polygons(f["geometry"])]
    edges = {frozenset((tuple(a), tuple(b))) for _, rings in shapes for r in rings for a, b in zip(r, r[1:])}
    # Etiqueta por polígono: los que se tocan no se anulan entre sí.
    at = locator((i, rings) for i, (_, rings) in enumerate(shapes))
    out, removed, cut = [], 0, 0
    for f in lines:
        w, s, e, n = ESTUARIES.get(f["properties"].get("ne_id"), (0, 0, 0, 0))
        parts, sea = [], False
        for line in [f["geometry"]["coordinates"]] if f["geometry"]["type"] == "LineString" else f["geometry"]["coordinates"]:
            run = []
            for a, b in zip(line, line[1:]):
                x, y = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
                if frozenset((tuple(a), tuple(b))) in edges or (w < x < e and s < y < n) or at(x, y):
                    if not run:
                        parts.append(run := [a])
                    run.append(b)
                else:
                    run, sea = [], True
        removed += not parts
        cut += bool(parts and sea)
        if parts:
            out.append(f | {"geometry": {"type": "MultiLineString", "coordinates": parts}} if sea else f)
    return out, removed, cut


def build(work: Path, out: str, layers: list[str], zmax: int, simplify: int) -> Path:
    # Rutas relativas y -n/-N fijos: los metadatos no guardan rutas de la máquina.
    # --coalesce --reorder une las líneas con los mismos atributos; en polígonos el ISO 3166-2 lo impide y no se usa.
    lines = [] if "poly" in layers or "poly-names" in layers else ["--coalesce", "--reorder"]
    subprocess.run(
        ["tippecanoe", "-q", "-o", out, "--force", "-n", "provincias", "-N", "Natural Earth 1:10m v5.1.2",
         "-Z4", f"-z{zmax}", f"--simplification={simplify}", "--detect-shared-borders", *lines]
        + [f"-L{'borders' if n == 'borders' else 'provinces'}:{n}.ndjson" for n in layers],
        cwd=work, check=True,
    )
    return work / out


def stats(path: Path) -> dict:
    raw = path.read_bytes()
    offset = lambda i: int.from_bytes(raw[i : i + 8], "little")  # noqa: E731  cabecera PMTiles v3
    tiles = json.loads(subprocess.run(["tippecanoe-decode", "--stats", str(path)], capture_output=True, check=True).stdout)
    sizes = [t["bytes"] for t in tiles]
    biggest = max(tiles, key=lambda t: t["bytes"])
    return {
        "KB": round(len(raw) / 1024),
        "teselas": len(tiles),
        "raíz+cab KB": round((127 + offset(16)) / 1024, 1),
        "hojas KB": round(offset(48) / 1024, 1),
        "mayor KB": round(biggest["bytes"] / 1024, 1),
        "mayor z/x/y": f"{biggest['zoom']}/{biggest['x']}/{biggest['y']}",
        "típica 6/31/24 KB": round(next(t["bytes"] for t in tiles if (t["zoom"], t["x"], t["y"]) == TYPICAL) / 1024, 1),
        "p95 KB": round(statistics.quantiles(sizes, n=20)[-1] / 1024, 1),
    }


def main() -> None:
    compare = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else None
    provinces, lines, borders = (
        load(n)
        for n in ("ne_10m_admin_1_states_provinces", "ne_10m_admin_1_states_provinces_lines", "ne_10m_admin_0_boundary_lines_land")
    )
    lines, removed, cut = on_land(lines, provinces)
    print(f"límites por el mar: {removed} líneas quitadas y {cut} recortadas")
    table = {c["a3"] for c in json.loads((DATA / "geo" / "countries.json").read_text(encoding="utf-8"))}
    found = {country(f["properties"]["adm0_a3"]) for f in provinces}
    assert len(provinces) > 4500 and found - table == NOT_IN_TABLE, found - table

    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        base = lambda p: {"a3": country(p["adm0_a3"]), "iso": iso(p["iso_3166_2"])}  # noqa: E731
        for name, text in {
            "poly": features(provinces, base),
            "poly-names": features(provinces, lambda p: base(p) | {"es": p["name_es"], "en": p["name_en"]}),
            "lines": features(lines, lambda p: {"a3": country(p["ADM0_A3"])}),
            # Lo que no es frontera internacional reconocida (en disputa, línea de control…) se marca para pintarlo aparte.
            "borders": features(borders, lambda p: {} if p["FEATURECLA"].startswith("International") else {"disputed": True}),
        }.items():
            (work / f"{name}.ndjson").write_text(text, encoding="utf-8")

        if compare is None:
            for name, variant in PUBLISHED.items():
                kind, zoom, simplify = variant.split("-")
                path = build(work, f"{Path(name).name}.pmtiles", [kind, "borders"], int(zoom[1:]), int(simplify[1:]))
                print(name, stats(path))
                shutil.copy(path, DATA / f"{name}.pmtiles")
            return
        compare.mkdir(parents=True, exist_ok=True)
        for kind in ("poly", "poly-names", "lines", "borders"):
            for zmax in (7, 8):
                for simplify in (1, 4, 10):
                    path = build(work, f"{kind}-z{zmax}-s{simplify}.pmtiles", [kind], zmax, simplify)
                    print(path.stem, stats(path), flush=True)
                    shutil.copy(path, compare / path.name)


if __name__ == "__main__":
    main()
