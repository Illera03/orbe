"""Sin red en pytest: facts.json se construye siempre con las respuestas grabadas de Wikidata y del Banco Mundial."""

import json
from pathlib import Path

import pytest

import build_data as bd
from sources import wikidata, worldbank

FIXTURES = Path(__file__).parent / "fixtures"


def recorded_facts(valid: set[str]) -> tuple[dict, dict]:
    wd = json.loads((FIXTURES / "wikidata_facts.json").read_text(encoding="utf-8"))
    wb = json.loads((FIXTURES / "worldbank_countries.json").read_text(encoding="utf-8"))
    return wikidata.parse(wd, valid), worldbank.parse_regions(wb, valid)


@pytest.fixture(autouse=True)
def facts_sin_red(monkeypatch):
    monkeypatch.setattr(bd, "fetch_facts", recorded_facts)
    monkeypatch.setattr(bd, "MIN_FACTS", 4)  # las respuestas grabadas traen 4 países
