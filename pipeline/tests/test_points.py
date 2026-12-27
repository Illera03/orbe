"""Lógica propia de las capas de puntos (ciudades, aeropuertos y patrimonio), sin red."""

import http.client
import itertools
import math
import random
import urllib.error
import zlib
from pathlib import Path

import pytest

from geo import build_cities
from sources import aeropuertos, patrimonio, web
from sources.spread import RADIUS, min_zooms


def test_min_zooms_separa_y_no_pierde_a_nadie():
    # Madrid; Getafe, a 13 km; Sídney, lejos de todo; y otra vez Madrid.
    points = [(-3.70, 40.42), (-3.73, 40.31), (151.2, -33.9), (-3.70, 40.42)]
    zooms = min_zooms(points, 40, 8)
    assert zooms == [0, 8, 0, 8]
    assert min_zooms([(179.9, 0), (-179.9, 0)], 40, 8)[1] > 5  # vecinos a ambos lados del antimeridiano


def test_min_zooms_un_punto_menor_no_retrasa_a_otro_mayor():
    # La segunda, a 20 grados de la primera, cabe a z1 (14 grados); la tercera cabría a z0 (28) y, a 12 de la segunda, la taparía hasta z2.
    assert min_zooms([(0, 0), (20, 0), (32, 0)], 40, 8) == [0, 1, 2]


def test_min_zooms_separacion_en_cada_zoom():
    rng = random.Random(1)
    points = [(rng.uniform(-20, 20), rng.uniform(30, 60)) for _ in range(300)]
    zooms = min_zooms(points, 40, 6)
    assert set(zooms) >= {0, 6}
    xyz = [(math.cos(math.radians(y)) * math.cos(math.radians(x)), math.cos(math.radians(y)) * math.sin(math.radians(x)),
            math.sin(math.radians(y))) for x, y in points]
    for z in range(6):
        shown = [p for p, zoom in zip(xyz, zooms) if zoom <= z]
        assert min((math.dist(p, q) for p, q in itertools.combinations(shown, 2)), default=9) >= 40 / (RADIUS * 2**z)
    # Quitar los menos importantes no cambia el zoom de los demás.
    assert min_zooms(points[:100], 40, 6) == zooms[:100]


def airport(ident, type_="large_airport", lon=0, scheduled="yes", iata="AAA", city="X"):
    return {"ident": ident, "type": type_, "name": ident, "latitude_deg": "0.12345", "longitude_deg": str(lon),
            "scheduled_service": scheduled, "iata_code": iata, "municipality": city}


def test_aeropuertos():
    rows = [
        airport("Peque", "small_airport"), airport("CORTA"), airport("LARGA"), airport("SIN", scheduled="no"),
        airport("CERRADO", "closed"), airport("(Duplicate)YEG"), airport("YEG"), airport("Gode"), airport("LEJOS", "heliport", lon=90, iata="", city=""),
    ]
    runways = [{"airport_ident": "LARGA", "length_ft": "9000", "closed": "0"}, {"airport_ident": "CORTA", "length_ft": "99999", "closed": "1"},
               {"airport_ident": "CORTA", "length_ft": "", "closed": "0"}]
    props = [f["properties"] for f in aeropuertos.parse(rows, runways)["features"]]
    # El grande con más pista manda en su sitio; el lejano sale desde el principio aunque sea pequeño.
    assert [(p["name"], p["zoom"]) for p in props] == [("LARGA", 0), ("CORTA", 7), ("Gode", 7), ("Peque", 7), ("LEJOS", 0)]
    assert props[4].keys() == {"name", "zoom"}


def test_aeropuertos_descarga_incompleta(monkeypatch):
    monkeypatch.setattr(aeropuertos, "get", lambda url, parse: [airport("Uno")] if "airports.csv" in url else [])
    with pytest.raises(ValueError, match="1 aeropuertos"):
        aeropuertos.layer(set())


def alt(id_, lang, name, preferred="", short="", colloquial="", historic="", until="", city="1"):
    return [id_, city, lang, name, preferred, short, colloquial, historic, "", until]


def test_nombres_de_ciudad():
    names = build_cities.alternate_names([
        alt("9", "es", "París", "1", "1"), alt("1", "es", "Paris"), alt("2", "es", "Lutecia", historic="1"),
        alt("3", "en", "City of Paris"), alt("4", "en", "Paris", short="1"), alt("5", "fr", "Paname"),
        alt("1", "es", "Otra", city="99"),
        alt("7", "es", "Segundo", city="2"), alt("6", "es", "Primero", city="2"), alt("5", "es", "Vieja", until="1990", city="2"),
    ], {"1": "Paris", "2": "Main"})
    assert names == {("1", "es"): "París", ("1", "en"): "Paris", ("2", "es"): "Primero"}


def city(id_, name, lon, code="PPL", population=20_000, region="01"):
    return [id_, name, name, "", "0", str(lon), "P", code, "FR", "", region, "", "", "", str(population)]


def test_ciudades_descarta_distritos_borradores_y_repetidas():
    district = build_cities.DISTRICTS["Nueva York"].split()[0]
    rows = [
        city("1", "Paris", 0, "PPLC", 2_000_000), city("2", "Paris 15 Vaugirard", 0, population=229_713), city("3", "Paris 03", 0, "PPLA5"),
        city("4", "Redford DUPLICATE OF https://ejemplo.test", 1), city("5", "Seen (Kreis 3)", 2), city("6", "Thomas Magena home", 3, "PPLG", 0),
        city(district, "Brooklyn", 4, population=2_700_000), city("7", "Capital enana", 5, "PPLC", 500), city("8", "La Paz", 6, "PPLG", 2_000_000),
        city("9", "Mile 91", 7), city("10", "Pueblo 25 de Mayo", 8), city("11", "Zhūcheng", 9, population=100_000),
        city("12", "Zhu Cheng City", 9.05, population=900_000), city("13", "Zhucheng", 9.05, region="02"), city("14", "Zhucheng", 12),
    ]
    assert {c[0] for c in build_cities.real_cities(rows)} == {"1", "7", "8", "9", "10", "12", "13", "14"}


def test_ciudades_descarta_poblaciones_ajenas():
    ids = ["506182", "1258393", "60149", "1852139", "11209896", "1865689", "1852383", "1841246", "9931406", "1194041", "1332083", "124878",
           "193627", "1711082", "3448742", "1723510", "1978681", "1259239", "101760", "1431383", "1431384", "1431388", "13734198"]
    assert build_cities.real_cities([city(id_, f"Pueblo {id_}", i, population=900_000) for i, id_ in enumerate(ids)]) == []


def test_ciudades_publicadas_sin_poblaciones_ajenas():
    body = (Path(__file__).resolve().parents[2] / "data" / "layers" / "ciudades.pmtiles").read_bytes()
    text, start = b"", 0
    while (start := body.find(b"\x1f\x8b\x08", start)) >= 0:  # cada tesela va en su propio gzip, con los nombres en claro
        try:
            text += zlib.decompressobj(31).decompress(body[start:])
        except zlib.error:
            pass  # tres bytes casuales dentro de otra tesela
        start += 3
    assert "Visakhapatnam".encode() in text
    # Solo los nombres que no lleva ninguna otra ciudad de la capa.
    wrong = ["Port-Vladimir", "Rasapūdipalem", "El Dibir", "Shinagawa", "Kōtō City", "Aihara", "Budta", "Malingao", "Punāsa", "Sulţānah",
             "Iligan City", "Bunagam", "Hanjishart"]
    assert [name for name in wrong if name.encode() in text] == []


def test_ciudades_sin_la_poblacion_de_su_distrito():
    ids = ["1261162", "1184370", "1180942", "1275610", "1176358", "1168021", "1163964"]
    out = build_cities.features([city(ids[0], "Distrito", 0, population=1_220_946), city("1", "Vecina", 0.1)]
                                + [city(id_, f"Ciudad {id_}", 20 * i, population=500_000) for i, id_ in enumerate(ids[1:], 1)], {})
    by_name = {f["properties"]["name_es"]: f for f in out}
    # Con su cifra saldría antes que la vecina, de 20.000 habitantes.
    assert [by_name[name]["tippecanoe"]["minzoom"] for name in ("Vecina", "Distrito")] == [0, 8]
    assert len(out) == 8 and [name for name, f in by_name.items() if "population" in f["properties"]] == ["Vecina"]


def test_ciudades():
    out = build_cities.features(
        [city("1", "Grande", 0, population=300_000), city("2", "Capital", 0.1, "PPLC", 100_000), city("3", "Barrio", 50, "PPLX"),
         city("4", "Isla", 90, "PPLC", 0)],
        {("2", "es"): "La Capital"},
    )
    assert [(f["properties"]["name_es"], f["tippecanoe"]["minzoom"]) for f in out] == [("La Capital", 0), ("Grande", 8), ("Isla", 0)]
    assert out[0]["properties"] == {"name_es": "La Capital", "name_en": "Capital", "population": 100_000, "status": "Capital"}
    assert out[1]["properties"].keys() == {"name_es", "name_en", "population"} and "population" not in out[2]["properties"]


def item(q, *, start="1990-01-01", end=None, es=None, en=None, coord=("Point(1 2)",), crit=(), links="1", rank="NormalRank", listed=True):
    rows = [{"item": q, "st": f"{q}-1", "rank": f"http://wikiba.se/ontology#{rank}", **({"start": start} if start else {}),
             **({"end": end} if end else {})}] if listed else []
    rows += [{"item": q, k: v} for k, v in (("es", es), ("en", en), ("links", links)) if v]
    return rows + [{"item": q, "coord": c} for c in coord] + [{"item": q, "crit": c} for c in crit]


def heritage(ids, *details):
    data = patrimonio.parse([{"id": i, "item": q} for i, q in ids], [r for d in details for r in d])
    return {f["properties"]["name_en"]: f for f in data["features"]}


def test_patrimonio_un_punto_por_sitio():
    out = heritage(
        [("83", "Q1"), ("83bis", "Q1"), ("83", "Q2"), ("83ter-001", "Q3"), ("IDTa2015", "Q3"), ("951", "Q4"), ("951bis", "Q5")],
        item("Q1", en="Palace and Park", es="palacio y parque", crit=["(i)", "(x)"]),
        item("Q2", en="Palace", es="Palacio", links="200"),
        item("Q3", en="Part"),
        item("Q4", en="Park", es="Parque", start="2003-01-01", crit=["(vii)"]),
        item("Q5", en="Extension of the park", es="Ampliación", start="2025-01-01"),
    )
    assert out.keys() == {"Palace and Park", "Park"}
    assert out["Palace and Park"]["properties"] | {"zoom": 0} == {
        "name_es": "Palacio y parque", "name_en": "Palace and Park", "year": 1990, "type_es": "Mixto", "type_en": "Mixed", "zoom": 0}
    assert out["Park"]["properties"]["type_en"] == "Natural" and out["Park"]["properties"]["year"] == 2003


def test_patrimonio_retirados_y_huecos():
    out = heritage(
        [("1", "Q1"), ("2", "Q2"), ("3", "Q3"), ("4", "Q4"), ("5", "Q5"), ("5-001", "Q6"), ("5-002", "Q7"), ("5-003", "Q8"), ("6", "Q9")],
        item("Q1", en="Delisted", end="2009-01-01"), item("Q2", en="Wrong", rank="DeprecatedRank"),
        item("Q3", en="No statement", listed=False), item("Q4", en="Bad year", start="1960-01-01"),
        item("Q5", en="Serial", coord=()), item("Q6", coord=["Point(10 10)"]), item("Q7", coord=["Point(11 10)"]), item("Q8", coord=["Point(50 10)"]),
        item("Q9", en="Nowhere", coord=()),
    )
    assert out.keys() == {"No statement", "Bad year", "Serial"}
    assert "year" not in out["Bad year"]["properties"] and out["Bad year"]["properties"]["name_es"] == "Bad year"
    assert out["Serial"]["geometry"]["coordinates"] == [11, 10]  # la componente central, no la media


def test_patrimonio_sin_etiqueta_o_sin_fecha():
    out = heritage(
        [("1", "Q1"), ("2", "Q2"), ("3", "Q3"), ("393", "Q4"), ("5", "Q5"), ("5-001", "Q6"), ("5-002", "Q7"), ("6", "Q8"), ("6", "Q9")],
        item("Q1", en="Title", start=None) + [{"item": "Q1", "title": "Título"}, {"item": "Q1", "official": "Oficial"}, {"item": "Q1", "since": "1983-01-01"}],
        item("Q2", en="Official") + [{"item": "Q2", "official": "Nombre,oficial"}, {"item": "Q2", "since": "1979-01-01"}],
        item("Q3", en="Label", es="Etiqueta") + [{"item": "Q3", "title": "Título"}],
        item("Q4", en="Delphi"),
        item("Q5", en="Serial", start=None), [{"item": "Q6", "since": "2003-01-01"}, {"item": "Q7", "since": "2005-01-01"}],
        item("Q8", en="Twin", start=None), item("Q9", en="Same", start="2026-01-01", coord=()),
    )
    assert {k: (f["properties"]["name_es"], f["properties"].get("year")) for k, f in out.items()} == {
        "Title": ("Título", 1983), "Official": ("Nombre, oficial", 1990), "Label": ("Etiqueta", 1990),
        "Delphi": ("Sitio arqueológico de Delfos", 1990), "Serial": ("Serial", 2003), "Twin": ("Twin", 2026)}


def test_patrimonio_recuento_inverosimil(monkeypatch):
    monkeypatch.setattr(patrimonio, "query", lambda q: [{"id": "1", "item": "Q1"}] if q == patrimonio.IDS else item("Q1", en="Uno"))
    with pytest.raises(ValueError, match="1 sitios"):
        patrimonio.layer(set())


def test_descarga_reintenta_y_no_se_identifica(monkeypatch):
    seen = []

    class Response:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            pass

        def read(self):
            return b"12"

    def urlopen(req, timeout):
        seen.append((req.get_header("User-agent"), timeout))
        if len(seen) == 1:
            raise urllib.error.URLError("corte")
        return Response()

    monkeypatch.setattr(web, "PAUSE", 0)
    monkeypatch.setattr(web.urllib.request, "urlopen", urlopen)
    assert web.get("https://ejemplo.test", parse=int) == 12
    assert seen == [("geodata-pipeline/1.0", 90)] * 2
    with pytest.raises(ValueError):
        web.get("https://ejemplo.test", parse=lambda _: int("x"))
    assert len(seen) == 5


def test_descarga_reintenta_un_corte_a_medias(monkeypatch):
    calls = []

    def urlopen(req, timeout):
        calls.append(req)
        raise http.client.IncompleteRead(b"1", 9)

    monkeypatch.setattr(web, "PAUSE", 0)
    monkeypatch.setattr(web.urllib.request, "urlopen", urlopen)
    with pytest.raises(http.client.IncompleteRead):
        web.get("https://ejemplo.test")
    assert len(calls) == 3
