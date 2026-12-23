"""Unicode CLDR (cldr-json): idiomas oficiales y monedas por territorio, y sus nombres en es y en.

Versión fijada en VERSION: subirla es un cambio consciente que el resumen mensual deja ver.
"""

import json
import urllib.request

VERSION = "49.0.0"
URL = "https://raw.githubusercontent.com/unicode-org/cldr-json/{version}/cldr-json/{name}.json"
USER_AGENT = "Orbe-pipeline/1.0 (+https://github.com/Illera03/orbe)"
OFFICIAL = {"official", "de_facto_official"}
# CLDR marca como regionales idiomas que la Constitución hace oficiales del Estado: Sudáfrica (art. 6), el romanche en
# Suiza (art. 70.1) y el albanés en Macedonia del Norte (enmienda V). En los demás países es regional y no se publica.
REGIONAL_IS_NATIONAL = {"CH", "MK", "ZA"}
# Sobran en CLDR: el alemán suizo no es oficial (Constitución suiza, art. 70.1; en Liechtenstein lo es el alemán, art. 6 de
# la suya) y «noruego» repite bokmål y nynorsk, sus dos formas oficiales (Ley de la lengua de Noruega, § 4:
# https://lovdata.no/dokument/NLE/lov/2021-05-21-42).
NOT_OFFICIAL = {"CH": {"gsw"}, "LI": {"gsw"}, "NO": {"no"}}
# Idiomas oficiales sin nombre en CLDR 49 ni en español ni en inglés: Comoras (dos variedades del comorense) y Fiyi.
UNNAMED = {
    "wni": {"es": "comorense", "en": "Comorian"},
    "zdj": {"es": "comorense", "en": "Comorian"},
    "hif": {"es": "hindi de Fiyi", "en": "Fiji Hindi"},
}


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
        official = [
            (code, info)
            for code, info in langs.items()
            if info.get("_officialStatus") in statuses and code not in NOT_OFFICIAL.get(a2, set())
        ]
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
    return parse(fetch("cldr-core/supplemental/territoryInfo"), fetch("cldr-core/supplemental/currencyData"), a2_to_a3)


def parse_names(raw: dict[str, tuple[dict, dict]], countries: dict[str, dict]) -> dict[str, dict]:
    """{languages|currencies: {código: {es, en}}} de los códigos que usa `countries`, con `raw` = {es|en: (languages, currencies)}.

    El navegador no sirve: Chromium no sabe nombrar idiomas como el suazi o el groenlandés. Un idioma con escritura sin
    nombre propio (sr-Latn) toma el del idioma. Los que CLDR no nombra salen de `UNNAMED`.
    """
    names = {
        lang: (
            languages["main"][lang]["localeDisplayNames"]["languages"],
            {c: v.get("displayName") for c, v in currencies["main"][lang]["numbers"]["currencies"].items()},
        )
        for lang, (languages, currencies) in raw.items()
    }
    out = {}
    for i, field in enumerate(("languages", "currencies")):
        es, en = names["es"][i], names["en"][i]
        out[field] = {}
        for code in sorted({x for c in countries.values() for x in c.get(field, [])}):
            name = lambda table: table.get(code) or table.get(code.split("-")[0])  # noqa: B023, E731
            entry = {"es": name(es), "en": name(en)}
            if not all(entry.values()):
                entry = UNNAMED.get(code)
            if not entry:
                raise ValueError(f"CLDR sin nombre en es y en para {code} ({field})")
            out[field][code] = entry
    return out


def names(countries: dict[str, dict]) -> dict[str, dict]:
    raw = {
        lang: (fetch(f"cldr-localenames-full/main/{lang}/languages"), fetch(f"cldr-numbers-full/main/{lang}/currencies"))
        for lang in ("es", "en")
    }
    return parse_names(raw, countries)
