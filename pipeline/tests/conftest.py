"""Sin red en pytest: facts.json se construye siempre con las respuestas grabadas de Wikidata, CLDR y Banco Mundial."""

import json
from pathlib import Path

import pytest

import build_data as bd
from sources import cldr, wikidata, worldbank

FIXTURES = Path(__file__).parent / "fixtures"


def load(name: str):
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def recorded_facts(valid: set[str], data_dir: Path = bd.DATA) -> tuple[dict, dict, dict]:
    return (
        wikidata.parse(load("wikidata_facts.json"), valid),
        cldr.parse(load("cldr_territoryInfo.json"), load("cldr_currencyData.json"), bd.a2_to_a3(data_dir)),
        worldbank.parse_regions(load("worldbank_countries.json"), valid),
    )


def recorded_names(countries: dict) -> dict:
    return cldr.parse_names(load("cldr_names.json"), countries)


@pytest.fixture(autouse=True)
def facts_sin_red(monkeypatch):
    monkeypatch.setattr(bd, "fetch_facts", recorded_facts)
    monkeypatch.setattr(bd, "fetch_names", recorded_names)
    monkeypatch.setattr(bd, "MIN_FACTS", 4)  # las respuestas grabadas traen 4 países completos
