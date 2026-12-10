"""Wikidata, consulta SPARQL de datos descriptivos por país (https://query.wikidata.org/).

Una sola consulta con una rama por propiedad; cada fila es una declaración con su rango y su fecha de fin,
y el filtro de vigencia se hace aquí (en `parse`) para poder probarlo con una respuesta grabada:
- se descartan las declaraciones obsoletas (deprecated) y las que tienen fecha de fin (P582);
- si en una propiedad de un país queda alguna con rango `preferred`, se ignoran las de rango normal;
- se excluyen las entidades disueltas (P576) que comparten el código P298 con el país vigente.
"""

import json
import re
import urllib.parse
import urllib.request

URL = "https://query.wikidata.org/sparql"
# Política de Wikidata: User-Agent descriptivo con forma de contacto; la URL del repositorio, sin datos personales.
USER_AGENT = "Orbe-pipeline/1.0 (+https://github.com/Illera03/orbe)"

# Una rama por propiedad; el rango y la fecha de fin, dentro de cada rama para que el planificador
# empiece por los ≈ 250 países y no por todas las declaraciones (si no, la consulta agota el tiempo).
BRANCHES = {
    "officialName": '?item p:P1448 ?st . ?st ps:P1448 ?text . FILTER(LANG(?text) IN ("es", "en"))',
    "nativeName": "?item p:P1705 ?st . ?st ps:P1705 ?text .",
    "capitals": """?item p:P36 ?st . ?st ps:P36 ?v .
    OPTIONAL { ?v rdfs:label ?es FILTER(LANG(?es) = "es") }
    OPTIONAL { ?v rdfs:label ?en FILTER(LANG(?en) = "en") }
    OPTIONAL { ?v rdfs:label ?mul FILTER(LANG(?mul) = "mul") }""",
    "currencies": "?item p:P38 ?st . ?st ps:P38 ?v . ?v wdt:P498 ?code .",
    "languages": """?item p:P37 ?st . ?st ps:P37 ?v .
    OPTIONAL { ?v wdt:P218 ?iso1 } OPTIONAL { ?v wdt:P220 ?iso3 } BIND(COALESCE(?iso1, ?iso3) AS ?code)""",
}
QUERY = (
    "SELECT ?a3 ?item ?dissolved ?prop ?st ?rank ?end ?text ?es ?en ?mul ?code WHERE {\n"
    "  ?item wdt:P298 ?a3 .\n  OPTIONAL { ?item wdt:P576 ?dissolved }\n  "
    + "\n  UNION\n  ".join(
        f'{{\n    {body}\n    ?st wikibase:rank ?rank . OPTIONAL {{ ?st pq:P582 ?end }} BIND("{prop}" AS ?prop)\n  }}'
        for prop, body in BRANCHES.items()
    )
    + "\n}\n"
)

# Wikidata da a Kosovo el código provisional XKS; en countries.json es XKX, como en el Banco Mundial.
ALIAS = {"XKS": "XKX"}
# Entidades no disueltas que comparten P298: se elige una a mano (si aparece otra, `parse` falla).
CHOSEN = {"PSE": "http://www.wikidata.org/entity/Q219060"}  # Estado de Palestina, no Q407199 (Territorios Palestinos)

# Idioma del nombre local cuando el país tiene varios oficiales y el primero por orden alfabético no es el
# mayoritario o no tiene nombre local en Wikidata (EE. UU. no tiene el inglés en P37; Taiwán, el chino).
NATIVE_LANG = {
    "BEL": "nl", "BOL": "es", "DJI": "fr", "LUX": "lb", "PAK": "ur", "TWN": "zh", "USA": "en",
    "WSM": "sm", "ZAF": "en",
}

CODE = {"currencies": r"[A-Z]{3}", "languages": r"[a-z]{2,3}"}  # ISO 4217 y 639-1/639-3
PREFERRED = "http://wikiba.se/ontology#PreferredRank"
DEPRECATED = "http://wikiba.se/ontology#DeprecatedRank"


def fetch() -> dict:
    body = urllib.parse.urlencode({"query": QUERY, "format": "json"}).encode()
    req = urllib.request.Request(
        URL, data=body, headers={"User-Agent": USER_AGENT, "Accept": "application/sparql-results+json"}
    )
    with urllib.request.urlopen(req, timeout=180) as resp:
        return json.load(resp)


def _current(rows: list[dict]) -> list[dict]:
    """Declaraciones vigentes: sin obsoletas ni fecha de fin y, si hay alguna preferente, solo las preferentes."""
    ended = {r["st"] for r in rows if "end" in r}
    rows = [r for r in rows if r["rank"] != DEPRECATED and r["st"] not in ended]
    if any(r["rank"] == PREFERRED for r in rows):
        rows = [r for r in rows if r["rank"] == PREFERRED]
    return rows


def parse(payload: dict, valid: set[str]) -> dict[str, dict]:
    """{a3: datos} de los países de `valid` con officialName, nativeName, capitals, currencies y languages."""
    by_key: dict[tuple[str, str, str], list[dict]] = {}
    items: dict[str, set[str]] = {}
    for b in payload["results"]["bindings"]:
        r = {k: v["value"] for k, v in b.items()}
        r["a3"] = ALIAS.get(r["a3"], r["a3"])
        if r["a3"] not in valid or "dissolved" in r or CHOSEN.get(r["a3"], r["item"]) != r["item"]:
            continue
        r["lang"] = b.get("text", {}).get("xml:lang")
        items.setdefault(r["a3"], set()).add(r["item"])
        by_key.setdefault((r["a3"], r["item"], r["prop"]), []).append(r)
    if dup := sorted(a3 for a3, s in items.items() if len(s) > 1):
        raise ValueError(f"varias entidades vigentes con el mismo P298: {[(a3, sorted(items[a3])) for a3 in dup[:5]]}")

    out: dict[str, dict] = {a3: {} for a3 in items}
    native: dict[str, list[dict]] = {}
    for (a3, _, prop), rows in sorted(by_key.items()):
        rows = _current(rows)
        if not rows:
            continue
        c = out[a3]
        if prop == "officialName":
            names = {r["lang"]: r["text"] for r in sorted(rows, key=lambda r: r["text"])}
            if "es" in names and "en" in names:
                c["officialName"] = {"es": names["es"], "en": names["en"]}
        elif prop == "nativeName":
            native[a3] = rows
        elif prop == "capitals":
            caps = []
            for r in rows:
                es, en = r.get("es") or r.get("mul") or r.get("en"), r.get("en") or r.get("mul") or r.get("es")
                if es and {"es": es, "en": en} not in caps:
                    caps.append({"es": es, "en": en})
            c["capitals"] = sorted(caps, key=lambda x: x["en"])
        else:
            # Un código bien formado por declaración (una lengua puede tener varios P218; la corona checa lleva
            # también su código numérico 203 en P498): el primero en orden.
            codes: dict[str, str] = {}
            for r in rows:
                if re.fullmatch(CODE[prop], r.get("code", "")):
                    codes[r["st"]] = min(codes.get(r["st"], r["code"]), r["code"])
            c[prop] = sorted(set(codes.values()))
    # Un solo nombre local entre varios (Suiza: de, fr, it, rm; Alemania: forma larga y corta): primero los de
    # un idioma de NATIVE_LANG o, si no, de un idioma oficial del país; luego por idioma y, a igualdad, el más corto.
    # SPARQL no da el orden de las declaraciones, así que nada marca cuál es el principal.
    for a3, rows in native.items():
        langs = [NATIVE_LANG[a3]] if a3 in NATIVE_LANG else out[a3].get("languages", [])
        r = min(rows, key=lambda r: (r["lang"].split("-")[0] not in langs, r["lang"], len(r["text"]), r["text"]))
        out[a3]["nativeName"] = {"text": r["text"], "lang": r["lang"]}
    return {a3: dict(sorted(c.items())) for a3, c in out.items()}
