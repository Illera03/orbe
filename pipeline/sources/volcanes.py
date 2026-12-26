"""Volcanes del Holoceno del Global Volcanism Program (Smithsonian), por WFS."""

import json
import re

from sources import cldr
from sources.spread import min_zooms
from sources.web import get

URL = (
    "https://webservices.volcano.si.edu/geoserver/GVP-VOTW/ows?service=WFS&version=2.0.0&request=GetFeature"
    "&outputFormat=application/json&typeNames=GVP-VOTW:Smithsonian_VOTW_Holocene_Volcanoes"
    "&propertyName=Volcano_Number,Volcano_Name,Country,Elevation,Last_Eruption_Year,GeoLocation"
)
MIN_VOLCANOES = 1000  # con menos, la fuente ha fallado: hoy son 1.206
GAP, MAX_ZOOM = 40, 7  # px entre iconos y zoom en el que ya salen todos

# Los nombres que el GVP escribe distinto de CLDR; los demás se reconocen solos.
GVP_NAMES = {
    "Burma (Myanmar)": "MMR", "DR Congo": "COD", "Saint Kitts and Nevis": "KNA", "Saint Lucia": "LCA",
    "Saint Vincent and the Grenadines": "VCT", "Turkiye": "TUR", "Union of the Comoros": "COM",
}


def country_codes(territories: dict, mappings: dict, valid: set[str]) -> dict[str, str]:
    """{nombre en inglés: a3}, con las variantes de CLDR («CV-alt-variant») y los nombres propios del GVP."""
    names = territories["main"]["en"]["localeDisplayNames"]["territories"]
    codes = mappings["supplemental"]["codeMappings"]
    found = {name: codes.get(key.split("-")[0], {}).get("_alpha3") for key, name in names.items()}
    return {name: a3 for name, a3 in found.items() if a3 in valid} | GVP_NAMES


def country(text: str, codes: dict[str, str]) -> str:
    """País del GVP en el formato de los campos `country` de layers.yaml; uno desconocido detiene la publicación."""
    if text == "Undersea Features":
        return ":undersea"
    note = re.fullmatch(r"(.+) - (claimed|administered) by (.+)", text)
    names = [note[1], note[3]] if note else [text] if text in codes else text.split("-")
    if unknown := [n for n in names if n not in codes]:
        raise ValueError(f"país desconocido: {unknown} en {text!r}")
    return "-".join(codes[n] for n in names) + (f":{note[2]}" if note else "")


def parse(payload: dict, codes: dict[str, str]) -> dict:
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
        props = {"name": p["Volcano_Name"], "country": country(p["Country"], codes), "elevation": p["Elevation"], "last": p["Last_Eruption_Year"] or None}
        out.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [round(c, 3) for c in f["geometry"]["coordinates"]]},
            "properties": {k: v for k, v in props.items() if v is not None} | {"zoom": z},
        })
    return {"type": "FeatureCollection", "features": out}


def layer(valid: set[str]) -> dict:
    codes = country_codes(cldr.fetch("cldr-localenames-full/main/en/territories"), cldr.fetch("cldr-core/supplemental/codeMappings"), valid)
    data = parse(get(URL, parse=json.loads), codes)
    if len(data["features"]) < MIN_VOLCANOES:
        raise ValueError(f"{len(data['features'])} volcanes, menos de {MIN_VOLCANOES}")
    return data
