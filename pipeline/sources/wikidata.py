"""Wikidata, consulta SPARQL de capitales y nombre oficial por país (https://query.wikidata.org/).

Idiomas y monedas vienen de Unicode CLDR (sources/cldr.py). Una sola consulta con una rama por propiedad;
cada fila es una declaración con su rango y su fecha de fin, y el filtro de vigencia se hace aquí (en
`parse`) para poder probarlo con una respuesta grabada:
- se descartan las declaraciones obsoletas (deprecated) y las que tienen fecha de fin (P582);
- si en una propiedad de un país queda alguna con rango `preferred`, se ignoran las de rango normal
  (en el nombre oficial, por idioma: un nombre preferente en inglés no anula el español);
- se excluyen las entidades disueltas (P576) que comparten el código P298 con el país vigente.
"""

import json
import urllib.parse
import urllib.request

URL = "https://query.wikidata.org/sparql"
# Política de Wikidata: User-Agent descriptivo con forma de contacto; la URL del repositorio, sin datos personales.
USER_AGENT = "Orbe-pipeline/1.0 (+https://github.com/Illera03/orbe)"

# Una rama por propiedad; el rango y la fecha de fin, dentro de cada rama para que el planificador
# empiece por los ≈ 250 países y no por todas las declaraciones (si no, la consulta agota el tiempo).
BRANCHES = {
    "officialName": '?item p:P1448 ?st . ?st ps:P1448 ?text . FILTER(LANG(?text) IN ("es", "en"))',
    "capitals": """?item p:P36 ?st . ?st ps:P36 ?v .
    OPTIONAL { ?v rdfs:label ?es FILTER(LANG(?es) = "es") }
    OPTIONAL { ?v rdfs:label ?en FILTER(LANG(?en) = "en") }
    OPTIONAL { ?v rdfs:label ?mul FILTER(LANG(?mul) = "mul") }""",
}
QUERY = (
    "SELECT ?a3 ?item ?dissolved ?prop ?st ?rank ?end ?text ?es ?en ?mul WHERE {\n"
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
    """{a3: datos} de los países de `valid` con `capitals` [{es, en}] y `officialName` {es?, en?}."""
    groups: dict[tuple[str, str, str | None], list[dict]] = {}
    items: dict[str, set[str]] = {}
    for b in payload["results"]["bindings"]:
        r = {k: v["value"] for k, v in b.items()}
        r["a3"] = ALIAS.get(r["a3"], r["a3"])
        if r["a3"] not in valid or "dissolved" in r or CHOSEN.get(r["a3"], r["item"]) != r["item"]:
            continue
        r["lang"] = b.get("text", {}).get("xml:lang")
        items.setdefault(r["a3"], set()).add(r["item"])
        groups.setdefault((r["a3"], r["prop"], r["lang"]), []).append(r)
    if dup := sorted(a3 for a3, s in items.items() if len(s) > 1):
        raise ValueError(f"varias entidades vigentes con el mismo P298: {[(a3, sorted(items[a3])) for a3 in dup[:5]]}")

    out: dict[str, dict] = {a3: {} for a3 in items}
    for (a3, prop, lang), rows in sorted(groups.items(), key=lambda kv: (kv[0][0], kv[0][1], kv[0][2] or "")):
        rows = _current(rows)
        if not rows:
            continue
        c = out[a3]
        if prop == "officialName":
            c.setdefault("officialName", {})[lang] = min(r["text"] for r in rows)
        else:
            caps = []
            for r in rows:
                es, en = r.get("es") or r.get("mul") or r.get("en"), r.get("en") or r.get("mul") or r.get("es")
                if es and {"es": es, "en": en} not in caps:
                    caps.append({"es": es, "en": en})
            c["capitals"] = sorted(caps, key=lambda x: x["en"])
    return {a3: dict(sorted(c.items())) for a3, c in out.items() if c}
