"""International Migrant Stock 2024 de la ONU (DESA, División de Población): residentes por país de origen y de destino.

El Excel se lee con la biblioteca estándar: una hoja .xlsx es un XML dentro de un ZIP y solo hacen falta cuatro columnas.
"""

import io
import json
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET
import zipfile

from sources import cldr

URL = (
    "https://www.un.org/development/desa/pd/sites/www.un.org.development.desa.pd/files/"
    "undesa_pd_2024_ims_stock_by_sex_destination_and_origin.xlsx"
)
SHEET = "xl/worksheets/sheet2.xml"  # «Table 1»
YEAR = "2024"
# Códigos de zona del Excel: desde 900 son agregados (mundo, continentes, grupos de renta), salvo «Others», origen sin detallar.
WORLD, OTHERS = 900, 2003
NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


def fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "data-pipeline/1.0"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        return resp.read()


def rows(xlsx: bytes) -> list[tuple[int, int, int]]:
    """(código de origen, código de destino, personas en 2024) de cada fila de la tabla 1, agregados incluidos."""
    with zipfile.ZipFile(io.BytesIO(xlsx)) as z:
        strings = ["".join(t.text or "" for t in si.iter(NS + "t")) for si in ET.fromstring(z.read("xl/sharedStrings.xml"))]
        sheet = ET.fromstring(z.read(SHEET))
    cols, out = None, []
    for row in sheet.iter(NS + "row"):
        cells = {}
        for c in row.iter(NS + "c"):
            if (v := c.find(NS + "v")) is not None:
                cells[re.sub(r"\d", "", c.get("r"))] = strings[int(v.text)] if c.get("t") == "s" else v.text
        if cols:
            if cols[0] in cells:
                out.append(tuple(int(float(cells[c])) for c in cols))
        elif "Location code of origin" in cells.values():
            # Los años se repiten para ambos sexos, hombres y mujeres, en ese orden: vale la primera columna de 2024.
            col = lambda title: next(k for k, v in cells.items() if v == title)  # noqa: B023, E731
            cols = [col("Location code of origin"), col("Location code of destination"), col(YEAR)]
    if not out:
        raise ValueError("el Excel no tiene la tabla de origen y destino")
    return out


def numeric_codes(mappings: dict, valid: set[str]) -> dict[int, str]:
    """{código M49: a3} de los países de `valid`; CLDR también lista los retirados, con el mismo número (ZAR y COD)."""
    codes = mappings["supplemental"]["codeMappings"].values()
    return {int(c["_numeric"]): c["_alpha3"] for c in codes if "_numeric" in c and c.get("_alpha3") in valid}


def flows(table: list[tuple[int, int, int]], codes: dict[int, str]) -> tuple[list[list], int, int]:
    """Pares [origen, destino, personas] de mayor a menor, y las personas que quedan fuera: sin origen detallado («Others»)
    y con origen o destino en un territorio sin fila en countries.json."""
    pairs, others, no_country = [], 0, 0
    for origin, destination, people in table:
        if destination >= WORLD or (origin >= WORLD and origin != OTHERS):
            continue
        if origin == OTHERS:
            others += people
        elif origin not in codes or destination not in codes:
            no_country += people
        elif people > 0:
            pairs.append([codes[origin], codes[destination], people])
    total = next(p for o, d, p in table if o == d == WORLD)
    if (found := sum(p for _, _, p in pairs) + others + no_country) != total:
        raise ValueError(f"los pares suman {found} personas y el total mundial del Excel es {total}")
    return sorted(pairs, key=lambda p: (-p[2], p[0], p[1])), others, no_country


def layer(valid: set[str]) -> list[list]:
    mappings = json.loads(fetch(cldr.URL.format(version=cldr.VERSION, name="cldr-core/supplemental/codeMappings")))
    pairs, others, no_country = flows(rows(fetch(URL)), numeric_codes(mappings, valid))
    print(f"[undesa] fuera: {others} personas de origen sin detallar y {no_country} de territorios sin fila propia", file=sys.stderr)
    return pairs
