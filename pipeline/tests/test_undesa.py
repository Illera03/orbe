"""Migrantes por origen y destino de la ONU, sin red."""

import io
import json
import zipfile

import pytest

import build_data as bd
from sources import undesa

MAPPINGS = {"supplemental": {"codeMappings": {
    "CD": {"_numeric": "180", "_alpha3": "COD"}, "ZR": {"_numeric": "180", "_alpha3": "ZAR"},
    "ES": {"_numeric": "724", "_alpha3": "ESP"}, "FR": {"_numeric": "250", "_alpha3": "FRA"},
    "GI": {"_numeric": "292", "_alpha3": "GIB"}, "AC": {"_alpha3": "ASC"},
}}}
CODES = {180: "COD", 724: "ESP", 250: "FRA"}
# (origen, destino, personas): mundo, un continente, «Others», un territorio sin fila (292) y un par a cero.
TABLE = [(900, 900, 100), (908, 900, 70), (900, 250, 95), (724, 250, 60), (180, 250, 25), (2003, 250, 10), (292, 724, 5), (250, 724, 0)]


def excel(rows):
    """Excel mínimo con los textos en sharedStrings, como el de la ONU."""
    strings, body = [], ""
    for i, row in enumerate(rows, 1):
        cells = ""
        for col, v in zip("ABCDE", row):
            if isinstance(v, str):
                strings.append(v)
                cells += f'<c r="{col}{i}" t="s"><v>{len(strings) - 1}</v></c>'
            elif v is not None:
                cells += f'<c r="{col}{i}"><v>{v}</v></c>'
        body += f"<row>{cells}</row>"
    ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("xl/sharedStrings.xml", f"<sst {ns}>{''.join(f'<si><t>{s}</t></si>' for s in strings)}</sst>")
        z.writestr(undesa.SHEET, f"<worksheet {ns}><sheetData>{body}</sheetData></worksheet>")
    return buf.getvalue()


def test_lee_la_columna_de_ambos_sexos():
    head = ["Location code of destination", "Location code of origin", "2020", "2024", "2024"]
    assert undesa.rows(excel([["Título"], head, [250, 724, 50, 60, 30]])) == [(724, 250, 60)]


def test_excel_con_otro_formato():
    with pytest.raises(ValueError, match="origen y destino"):
        undesa.rows(excel([["Otra cosa"]]))


def test_codigos_m49_sin_los_retirados():
    assert undesa.numeric_codes(MAPPINGS, {"COD", "ESP", "FRA"}) == CODES


def test_fuera_agregados_otros_y_territorios():
    pairs, others, no_country = undesa.flows(TABLE, CODES)
    assert pairs == [["ESP", "FRA", 60], ["COD", "FRA", 25]]
    assert (others, no_country) == (10, 5)


def test_la_suma_debe_dar_el_total_mundial():
    with pytest.raises(ValueError, match="total mundial"):
        undesa.flows([*TABLE, (250, 180, 1)], CODES)


def test_publicado():
    """Cifras leídas a mano en el Excel, y nadie se queda sin sus principales orígenes y destinos."""
    data = json.loads((bd.DATA / "layers" / "migrantes-origen.json").read_text())
    values = {(o, d): v for o, d, v in data}
    assert values["MEX", "USA"] == 11279561 and values["AFG", "IRN"] == 3752317
    assert len(data) > 8500 and len({o for o, _, _ in data}) > 215 and len({d for _, d, _ in data}) > 215
