"""Volcanes del Holoceno del Global Volcanism Program (Smithsonian), por WFS."""

import json

from sources.spread import min_zooms
from sources.web import get

URL = (
    "https://webservices.volcano.si.edu/geoserver/GVP-VOTW/ows?service=WFS&version=2.0.0&request=GetFeature"
    "&outputFormat=application/json&typeNames=GVP-VOTW:Smithsonian_VOTW_Holocene_Volcanoes"
    "&propertyName=Volcano_Number,Volcano_Name,Country,Elevation,Last_Eruption_Year,GeoLocation"
)
MIN_VOLCANOES = 1000  # con menos, la fuente ha fallado: hoy son 1.206
GAP, MAX_ZOOM = 40, 7  # px entre iconos y zoom en el que ya salen todos


def parse(payload: dict) -> dict:
    if payload["numberMatched"] != len(payload["features"]):
        raise ValueError(f"respuesta cortada: {len(payload['features'])} de {payload['numberMatched']}")
    # Antes, los de erupción más reciente; los que no tienen fecha, al final.
    last = lambda f: f["properties"]["Last_Eruption_Year"]  # noqa: E731
    rows = sorted(payload["features"], key=lambda f: (last(f) is None, -(last(f) or 0), f["properties"]["Volcano_Number"]))
    zooms = min_zooms([tuple(f["geometry"]["coordinates"]) for f in rows], GAP, MAX_ZOOM)
    out = []
    for f, z in zip(rows, zooms):
        p = f["properties"]
        # El año 0 no existe: la fuente lo da en una fecha aproximada y saldría como «0».
        props = {"name": p["Volcano_Name"], "country": p["Country"], "elevation": p["Elevation"], "last": p["Last_Eruption_Year"] or None}
        out.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [round(c, 3) for c in f["geometry"]["coordinates"]]},
            "properties": {k: v for k, v in props.items() if v is not None} | {"zoom": z},
        })
    return {"type": "FeatureCollection", "features": out}


def layer(valid: set[str]) -> dict:
    data = parse(get(URL, parse=json.loads))
    if len(data["features"]) < MIN_VOLCANOES:
        raise ValueError(f"{len(data['features'])} volcanes, menos de {MIN_VOLCANOES}")
    return data
