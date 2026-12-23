"""Ficha de país (data/countries/facts.json) sin red: respuestas grabadas de Wikidata, CLDR y Banco Mundial.

`fixtures/wikidata_facts.json` son las filas reales de la consulta del 2026-12-10 para ESP, DEU, BOL y ZAF,
con sus declaraciones históricas (Bonn, Toledo, Valladolid… con fecha de fin), más una entidad inventada
para el test: Alemania Occidental (Q713750) con P298 DEU, disuelta (P576) y capital Bonn, que debe quedar
fuera. `fixtures/cldr_*.json` son los territorios ES, DE, BO, ZA, ZW, TW, NO, CH, LI y MK de cldr-json 49.0.0, con la
peseta, el marco y las monedas de Zimbabue con `_to`, y BOV con `_tender: "false"`.
"""

import json
import shutil

import pytest

import build_data as bd
import resumen
from conftest import FIXTURES, recorded_facts
from conftest import load
from sources import cldr, wikidata, worldbank

VALID = bd.valid_codes()
WD = json.loads((FIXTURES / "wikidata_facts.json").read_text(encoding="utf-8"))
WB = json.loads((FIXTURES / "worldbank_countries.json").read_text(encoding="utf-8"))
REAL_MIN_FACTS = 190

# Territorios con datos en algún indicador que el Banco Mundial no lista en /country (DAT-8).
REGION_EXCEPTIONS = {
    "AIA": "Anguila, territorio británico de ultramar: el Banco Mundial no lo clasifica",
    "ATA": "Antártida: no es un país ni una economía",
    "COK": "Islas Cook, en libre asociación con Nueva Zelanda: el Banco Mundial no la clasifica",
    "ESH": "Sáhara Occidental, territorio no autónomo: el Banco Mundial no lo clasifica",
    "FLK": "Islas Malvinas, territorio británico de ultramar: el Banco Mundial no lo clasifica",
    "HMD": "Islas Heard y McDonald, territorio australiano deshabitado",
    "MSR": "Montserrat, territorio británico de ultramar: el Banco Mundial no lo clasifica",
    "NIU": "Niue, en libre asociación con Nueva Zelanda: el Banco Mundial no la clasifica",
    "SGS": "Georgias del Sur y Sandwich del Sur, territorio británico sin población permanente",
    "SHN": "Santa Elena, territorio británico de ultramar: el Banco Mundial no lo clasifica",
    "SPM": "San Pedro y Miquelón, colectividad francesa de ultramar: el Banco Mundial no la clasifica",
    "TWN": "Taiwán: el Banco Mundial no lo publica como economía",
    "WLF": "Wallis y Futuna, colectividad francesa de ultramar: el Banco Mundial no la clasifica",
}


def es(caps):
    return {c["es"] for c in caps}


@pytest.fixture
def data_dir(tmp_path):
    (tmp_path / "geo").mkdir()
    shutil.copy(bd.DATA / "geo" / "countries.json", tmp_path / "geo" / "countries.json")
    return tmp_path


def test_respuesta_grabada_trae_lo_historico():
    """Sin las declaraciones históricas el test de vigencia no probaría nada."""
    rows = [{k: v["value"] for k, v in b.items()} for b in WD["results"]["bindings"]]
    assert "Bonn" in {r.get("en") for r in rows if r["a3"] == "DEU" and "end" in r}
    assert any("dissolved" in r and r["a3"] == "DEU" for r in rows)
    assert {wikidata.PREFERRED, "http://wikiba.se/ontology#NormalRank"} <= {r["rank"] for r in rows if r["a3"] == "DEU"}


def test_casos_fijos():
    wd = wikidata.parse(WD, VALID)
    assert wd.keys() == {"BOL", "DEU", "ESP", "ZAF"}
    assert es(wd["ESP"]["capitals"]) == {"Madrid"}
    assert wd["DEU"]["capitals"] == [{"es": "Berlín", "en": "Berlin"}]
    assert es(wd["BOL"]["capitals"]) == {"Sucre", "La Paz"}
    assert es(wd["ZAF"]["capitals"]) == {"Pretoria", "Ciudad del Cabo", "Bloemfontein"}
    assert wd["DEU"]["officialName"] == {"es": "República Federal de Alemania", "en": "Federal Republic of Germany"}
    # Una declaración preferente en un idioma no anula la del otro (antes, por propiedad, se perdía una).
    assert wd["ESP"]["officialName"] == {"en": "Kingdom of Spain", "es": "Reino de España"}
    assert set(wd["BOL"]["officialName"]) == {"es", "en"}


def test_cldr_idiomas_y_monedas():
    langs = cldr.parse(load("cldr_territoryInfo.json"), load("cldr_currencyData.json"), bd.a2_to_a3())
    assert langs["ESP"] == {"languages": ["es"], "currencies": ["EUR"]}  # sin peseta ni idiomas regionales
    assert langs["DEU"] == {"languages": ["de"], "currencies": ["EUR"]}  # sin marco
    # Sus «regionales» de CLDR son oficiales en todo el país.
    assert langs["ZAF"]["languages"] == ["en", "zu", "xh", "af", "nso", "tn", "st", "ts", "ss", "ve", "nr"]
    assert langs["CHE"]["languages"] == ["de", "fr", "it", "rm"]  # sin alemán suizo y con romanche
    assert langs["LIE"]["languages"] == ["de"]  # sin alemán suizo
    assert langs["NOR"]["languages"] == ["nb", "nn"]  # sin el genérico «no»
    assert langs["MKD"]["languages"] == ["mk", "sq"]
    assert langs["BOL"] == {"languages": ["es", "qu", "ay"], "currencies": ["BOB"]}  # por población; sin BOV
    assert langs["ZWE"]["currencies"] == ["USD", "ZWG"]  # sin ZWD ni ZWL (con `_to`)
    assert langs["TWN"]["languages"][0] == "zh-Hant"  # BCP 47 para Intl.DisplayNames


def test_cldr_nombres():
    names = cldr.parse_names(load("cldr_names.json"), {"XXX": {"languages": ["sr-Latn", "zdj"]}})["languages"]
    assert names["sr-Latn"] == {"es": "serbio", "en": "Serbian"}  # sin nombre propio, el del idioma
    assert names["zdj"] == {"es": "comorense", "en": "Comorian"}  # CLDR no lo nombra
    with pytest.raises(ValueError, match="qqq"):
        cldr.parse_names(load("cldr_names.json"), {"XXX": {"languages": ["qqq"]}})


def _row(a3, item, prop, st, rank="NormalRank", **extra):
    b = {"a3": a3, "item": f"Q{item}", "prop": prop, "st": st, "rank": f"http://wikiba.se/ontology#{rank}", **extra}
    return {k: {"value": v} for k, v in b.items()}


def _name(a3, item, st, text, lang, rank="NormalRank", **extra):
    row = _row(a3, item, "officialName", st, rank, **extra)
    return {**row, "text": {"value": text, "xml:lang": lang}}


def test_vigencia_y_duplicados():
    rows = [
        _name("ESP", 1, "a", "Reino de España", "es"),
        _name("ESP", 1, "b", "Estado Español", "es", end="1978-12-29"),
        _name("ESP", 1, "c", "Spanish State", "en", "DeprecatedRank"),
        # La normal vigente ordena antes que la preferente («Francia» < «República Francesa», «Bordeaux» < «Paris»):
        # sin la regla del rango preferente, `min()` y la lista de capitales sacarían la normal.
        _name("FRA", 6, "d", "Francia", "es"),
        _name("FRA", 6, "e", "República Francesa", "es", "PreferredRank"),
        _name("FRA", 6, "f", "French Republic", "en"),  # normal en en: el preferente en es no la anula
        _row("FRA", 6, "capitals", "k", es="Burdeos", en="Bordeaux"),
        _row("FRA", 6, "capitals", "l", "PreferredRank", es="París", en="Paris"),
        _name("ESP", 2, "g", "Alemania Occidental", "es", dissolved="1990"),
        _name("XKS", 3, "h", "Republic of Kosovo", "en"),
        _name("YUG", 4, "i", "Yugoslavia", "en"),
    ]
    wd = wikidata.parse({"results": {"bindings": rows}}, VALID)
    assert wd == {
        "ESP": {"officialName": {"es": "Reino de España"}},
        "FRA": {
            "capitals": [{"es": "París", "en": "Paris"}],
            "officialName": {"en": "French Republic", "es": "República Francesa"},
        },
        "XKX": {"officialName": {"en": "Republic of Kosovo"}},
    }
    with pytest.raises(ValueError, match="mismo P298"):
        wikidata.parse({"results": {"bindings": rows + [_name("ESP", 5, "j", "España", "es")]}}, VALID)


def test_user_agent_generico():
    assert wikidata.USER_AGENT == cldr.USER_AGENT == "Orbe-pipeline/1.0 (+https://github.com/Illera03/orbe)"
    assert "@" not in wikidata.USER_AGENT


def test_regiones_sin_agregados():
    assert worldbank.parse_regions(WB, VALID) == {"BOL": "LCN", "DEU": "ECS", "ESP": "ECS", "ZAF": "SSF"}
    with pytest.raises(ValueError):
        worldbank.parse_regions([{"message": [{"id": "120"}]}], VALID)


def test_contrato_y_sin_diff(data_dir):
    assert bd.run_facts(data_dir, today="2026-01-01") == {}
    raw = (data_dir / bd.FACTS).read_bytes()
    data = json.loads(raw)
    assert set(data) == {"sources", "names", "countries"}
    assert data["names"]["languages"]["ss"] == {"es": "suazi", "en": "Swati"}  # Chromium no lo sabe nombrar
    assert data["names"]["currencies"]["EUR"] == {"es": "euro", "en": "Euro"}
    assert [(s["id"], s["license"]["id"]) for s in data["sources"]] == [
        ("wikidata", "CC0-1.0"), ("cldr", "Unicode-3.0"), ("worldbank", "CC-BY-4.0")
    ]
    for s in data["sources"]:
        assert s["source"]["accessed"] == "2026-01-01" and s["license"]["url"].startswith("https://") and s["license"]["attribution"]
    esp = data["countries"]["ESP"]
    assert esp == {
        "capitals": [{"es": "Madrid", "en": "Madrid"}], "currencies": ["EUR"], "languages": ["es"],
        "officialName": {"en": "Kingdom of Spain", "es": "Reino de España"}, "region": "ECS",
    }
    # Sin novedades no hay diff (D46), aunque cambie la fecha.
    assert bd.run_facts(data_dir, today="2026-02-01") == {}
    assert (data_dir / bd.FACTS).read_bytes() == raw
    # Si cambia un dato de Wikidata, cambia solo su `accessed`.
    def moved(valid):
        wd, langs, reg = recorded_facts(valid)
        wd["ESP"]["capitals"] = [{"es": "Toledo", "en": "Toledo"}]
        return wd, langs, reg

    assert bd.run_facts(data_dir, fetch=moved, today="2026-03-01") == {}
    acc = {s["id"]: s["source"]["accessed"] for s in json.loads((data_dir / bd.FACTS).read_text())["sources"]}
    assert acc == {"wikidata": "2026-03-01", "cldr": "2026-01-01", "worldbank": "2026-01-01"}


def _boom(valid):
    raise OSError("HTTP Error 500")


@pytest.mark.parametrize("fetch, min_facts, msg", [(_boom, 4, "500"), (None, REAL_MIN_FACTS, "menos de 190")])
def test_fallo_conserva_lo_publicado(data_dir, monkeypatch, fetch, min_facts, msg):
    bd.run_facts(data_dir, today="2026-01-01")
    before = (data_dir / bd.FACTS).read_bytes()
    monkeypatch.setattr(bd, "MIN_FACTS", min_facts)
    failures = bd.run_facts(data_dir, fetch=fetch, today="2026-02-01")
    assert failures.keys() == {bd.FACTS} and msg in failures[bd.FACTS]
    assert (data_dir / bd.FACTS).read_bytes() == before


@pytest.mark.parametrize(
    "change, msg",
    [
        ({"currencies": ["eur"]}, "4217"),
        ({"languages": ["spa1"]}, "idioma"),
        ({"languages": ["zh_Hant"]}, "idioma"),
        ({"officialName": {"fr": "Royaume d'Espagne"}}, "officialName"),
        ({"officialName": {"es": ""}}, "officialName"),
        ({"region": "NA"}, "región"),
        ({"capitals": [{"es": "", "en": "Madrid"}]}, "capital"),
    ],
)
def test_validaciones_fallan(change, msg):
    countries = bd.build_facts(*recorded_facts(VALID))
    bd.validate_facts(countries, VALID)
    countries["ESP"] = countries["ESP"] | change
    with pytest.raises(ValueError, match=msg):
        bd.validate_facts(countries, VALID)
    with pytest.raises(ValueError, match="countries.json"):
        bd.validate_facts({**bd.build_facts(*recorded_facts(VALID)), "WLD": {}}, VALID)


def test_resumen_lista_cambios_y_fallos(data_dir):
    entries = bd.load_catalog()[:1]
    recs = [(a3, 2024, 70.0) for a3 in sorted(VALID)[:120]]
    out = data_dir / "resumen.md"
    resumen.main(out, entries, data_dir, fetch=lambda e, v: recs, today="2026-01-01")

    def moved(valid):
        wd, langs, reg = recorded_facts(valid)
        wd["ESP"]["capitals"] = [{"es": "Toledo", "en": "Toledo"}]
        langs["DEU"]["currencies"] = ["USD"]
        return wd, langs, reg

    assert resumen.main(out, entries, data_dir, fetch=lambda e, v: recs, fetch_facts=moved, today="2026-02-01") == 0
    md = out.read_text()
    assert "- DEU `currencies`: EUR → USD" in md and "- ESP `capitals`: Madrid → Toledo" in md
    assert resumen.main(out, entries, data_dir, fetch=lambda e, v: recs, fetch_facts=_boom, today="2026-03-01") == 2
    md = out.read_text()
    assert f"`{bd.FACTS}`: OSError: HTTP Error 500" in md and "sin publicación previa" not in md
    assert resumen.main(out, entries, data_dir, fetch=lambda e, v: recs, fetch_facts=moved, today="2026-04-01") == 0
    assert "Sin cambios" in out.read_text()


def test_facts_publicado(monkeypatch):
    """El facts.json versionado cumple el contrato con los mínimos reales."""
    path = bd.DATA / bd.FACTS
    assert path.stat().st_size < bd.FACTS_MAX_BYTES
    data = json.loads(path.read_text(encoding="utf-8"))
    assert [s["id"] for s in data["sources"]] == [s["id"] for s in bd.FACTS_SOURCES]
    assert all(s["license"]["id"] and s["source"]["accessed"] for s in data["sources"])
    monkeypatch.setattr(bd, "MIN_FACTS", REAL_MIN_FACTS)
    bd.validate_facts(data["countries"], VALID)
    c = data["countries"]
    for field, names in data["names"].items():
        assert names.keys() == {x for v in c.values() for x in v.get(field, [])}
        assert all(n["es"] and n["en"] for n in names.values())
    assert c["ESP"]["currencies"] == ["EUR"] and es(c["ESP"]["capitals"]) == {"Madrid"}
    assert es(c["BOL"]["capitals"]) == {"Sucre", "La Paz"} and len(c["ZAF"]["capitals"]) == 3


def test_region_de_todo_pais_con_datos():
    countries = json.loads((bd.DATA / bd.FACTS).read_text(encoding="utf-8"))["countries"]
    with_data = set()
    for p in (bd.DATA / "indicators").glob("*.json"):
        with_data |= json.loads(p.read_text(encoding="utf-8"))["values"].keys()
    missing = {a3 for a3 in with_data if "region" not in countries.get(a3, {})}
    assert missing == REGION_EXCEPTIONS.keys(), "actualiza REGION_EXCEPTIONS con su motivo"
