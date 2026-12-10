"""Banco Mundial, API v2 en JSON (https://datahelpdesk.worldbank.org/knowledgebase/articles/889392)."""

import json
import urllib.request

# La API acepta 32767 y rechaza 50000 con un 400; hoy una serie completa son ≈ 17 600 filas (266 entidades × 66 años).
URL = "https://api.worldbank.org/v2/country/all/indicator/{code}?format=json&per_page=32767"
# Países y agregados con su región (≈ 300 entradas).
COUNTRIES_URL = "https://api.worldbank.org/v2/country?format=json&per_page=1000"
# Las 7 regiones; los agregados (WLD, EUU…) llevan la región «NA».
REGIONS = {"EAS", "ECS", "LCN", "MEA", "NAC", "SAS", "SSF"}


def fetch(code: str, url: str = URL) -> list:
    req = urllib.request.Request(url.format(code=code), headers={"User-Agent": "orbe-pipeline"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        return json.load(resp)


def _check(payload: list) -> None:
    if len(payload) < 2 or "message" in payload[0]:
        raise ValueError(f"respuesta de error del Banco Mundial: {payload[0]}")
    if payload[0]["pages"] != 1:
        raise ValueError(f"respuesta paginada ({payload[0]['pages']} páginas): sube per_page")


def parse_regions(payload: list, valid: set[str]) -> dict[str, str]:
    """{a3: id de región} de los países de `valid`; los agregados quedan fuera."""
    _check(payload)
    return {r["id"]: r["region"]["id"] for r in payload[1] or [] if r["id"] in valid and r["region"]["id"] in REGIONS}


def regions(valid: set[str]) -> dict[str, str]:
    return parse_regions(fetch("", COUNTRIES_URL), valid)


def parse(payload: list, valid: set[str]) -> list[tuple[str, int, float | None]]:
    """Filas (a3, año, valor) de los países de `valid`; los agregados (AFE, WLD…) quedan fuera."""
    _check(payload)
    return [
        (r["countryiso3code"], int(r["date"]), r["value"])
        for r in payload[1] or []
        if r["countryiso3code"] in valid
    ]


def records(code: str, valid: set[str]) -> list[tuple[str, int, float | None]]:
    return parse(fetch(code), valid)
