"""Aeropuertos con vuelos regulares de OurAirports (dominio público)."""

import csv
import io

from sources.spread import min_zooms
from sources.web import get

URL = "https://davidmegginson.github.io/ourairports-data/{}.csv"
# De más a menos importante; los `closed` no salen aunque la fuente les deje la marca de vuelos regulares.
TYPES = ["large_airport", "medium_airport", "small_airport", "seaplane_base", "heliport"]
GAP, MAX_ZOOM = 40, 7  # px entre iconos y zoom en el que ya salen todos


def read(body: bytes) -> list[dict]:
    return list(csv.DictReader(io.StringIO(body.decode("utf-8"))))


def parse(airports: list[dict], runways: list[dict]) -> dict:
    length: dict[str, int] = {}
    for r in runways:
        if r["closed"] != "1":
            length[r["airport_ident"]] = length.get(r["airport_ident"], 0) + int(r["length_ft"] or 0)
    rows = [a for a in airports if a["scheduled_service"] == "yes" and a["type"] in TYPES]
    # La fuente no da pasajeros: entre los del mismo tamaño, antes el que suma más longitud de pista.
    rows.sort(key=lambda a: (TYPES.index(a["type"]), -length.get(a["ident"], 0), a["ident"]))
    points = [(float(a["longitude_deg"]), float(a["latitude_deg"])) for a in rows]
    return {"type": "FeatureCollection", "features": [
        {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [round(c, 3) for c in p]},
            "properties": {
                "name": a["name"],
                **({"iata": a["iata_code"]} if a["iata_code"] else {}),
                **({"city": a["municipality"]} if a["municipality"] else {}),
                "zoom": z,
            },
        }
        for a, p, z in zip(rows, points, min_zooms(points, GAP, MAX_ZOOM))
    ]}


def layer(valid: set[str]) -> dict:
    return parse(*(get(URL.format(name), parse=read) for name in ("airports", "runways")))
