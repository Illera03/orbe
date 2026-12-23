"""Unicode CLDR (cldr-json, paquete cldr-core): idiomas oficiales y monedas por territorio.

Versión fijada en VERSION: subirla es un cambio consciente que el resumen mensual deja ver.
"""

import json
import urllib.request

VERSION = "49.0.0"
URL = "https://raw.githubusercontent.com/unicode-org/cldr-json/{version}/cldr-json/cldr-core/supplemental/{name}.json"
USER_AGENT = "Orbe-pipeline/1.0 (+https://github.com/Illera03/orbe)"
OFFICIAL = {"official", "de_facto_official"}
# CLDR marca como regionales idiomas que en Sudáfrica son oficiales en todo el país (Constitución, art. 6). En los demás
# países `official_regional` sí es regional y no se publica.
REGIONAL_IS_NATIONAL = {"ZA"}


def fetch(name: str) -> dict:
    req = urllib.request.Request(URL.format(version=VERSION, name=name), headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=120) as resp:
        return json.load(resp)


def bcp47(code: str) -> str:
    """Código CLDR a etiqueta BCP 47 que acepta Intl.DisplayNames: zh_Hant → zh-Hant."""
    return code.replace("_", "-")


def parse(territory_info: dict, currency_data: dict, a2_to_a3: dict[str, str]) -> dict[str, dict]:
    """{a3: {languages, currencies}}: idiomas oficiales u oficiales de facto por % de población descendente
    y monedas vigentes de curso legal (sin `_to` ni `_tender: "false"`)."""
    territories = territory_info["supplemental"]["territoryInfo"]
    regions = currency_data["supplemental"]["currencyData"]["region"]
    out: dict[str, dict] = {}
    for a2, a3 in a2_to_a3.items():
        langs = (territories.get(a2) or {}).get("languagePopulation", {})
        statuses = OFFICIAL | {"official_regional"} if a2 in REGIONAL_IS_NATIONAL else OFFICIAL
        official = [(code, info) for code, info in langs.items() if info.get("_officialStatus") in statuses]
        # A igualdad de población, por código: orden estable entre ejecuciones.
        official.sort(key=lambda x: (-float(x[1].get("_populationPercent", 0)), x[0]))
        currencies = [
            code
            for entry in regions.get(a2, [])
            for code, info in entry.items()
            if "_to" not in info and info.get("_tender") != "false"
        ]
        c = {}
        if official:
            c["languages"] = [bcp47(code) for code, _ in official]
        if currencies:
            c["currencies"] = sorted(set(currencies))
        if c:
            out[a3] = c
    return out


def records(a2_to_a3: dict[str, str]) -> dict[str, dict]:
    return parse(fetch("territoryInfo"), fetch("currencyData"), a2_to_a3)
