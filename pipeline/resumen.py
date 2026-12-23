"""Ejecuta el pipeline y escribe en Markdown qué ha cambiado en data/ (cuerpo del PR mensual): indicadores,
capas y, país a país, los campos de countries/facts.json (capital, moneda, idioma, región…).

    uv run --directory pipeline python -m resumen /ruta/absoluta/resumen.md

La ruta, absoluta: `uv run --directory` cambia el directorio de trabajo a pipeline/.

Código de salida (D60): 0 si todo se publicó, 2 si algún indicador o capa falló (conserva lo anterior) y
1 si el proceso entero se cae (p. ej. catalog.yaml inválido; entonces no hay resumen).
"""

import json
import sys
from pathlib import Path

import build_data as bd

# Cambio grande (D60): variación relativa > 20 % en un valor ya publicado y de más de una unidad del
# último decimal (para no contar saltos de redondeo); se listan los TOP_N mayores por indicador.
THRESHOLD = 0.20
TOP_N = 5
FACTS_TOP_N = 50  # líneas de cambios de facts.json


def snapshot(data_dir: Path) -> tuple[dict, dict]:
    """Entradas del catálogo y ficheros publicados, por id."""
    cat = bd._read_json(data_dir / "catalog.json") or {"indicators": []}
    entries = {i["id"]: i for i in cat["indicators"]}
    return entries, {k: bd._read_json(data_dir / e["file"]) for k, e in entries.items()}


def layers_snapshot(data_dir: Path) -> dict[str, tuple[dict, bytes | None]]:
    """Entrada de layers.json y contenido de su fichero (None si es en vivo), por id."""
    pub = bd._read_json(data_dir / "layers.json") or {"layers": []}
    return {x["id"]: (x, (data_dir / f).read_bytes() if (f := x["data"].get("file")) else None) for x in pub["layers"]}


def _at(data: dict, year: int) -> set[str]:
    i = data["years"].index(year)
    return {a3 for a3, v in data["values"].items() if v[i] is not None}


def big_changes(old: dict, new: dict, decimals: int) -> list[tuple[float, str, int, float, float]]:
    """(variación relativa, país, año, antes, ahora) de los valores publicados en ambos que cambian mucho."""
    col = {y: i for i, y in enumerate(new["years"])}
    out = []
    for a3, vals in old["values"].items():
        for y, a in zip(old["years"], vals):
            b = new["values"].get(a3, [None] * len(col))[col[y]] if y in col else None
            # Con a == 0 la variación relativa no está definida: no se lista.
            if a is None or b is None or a == 0 or round(abs(b - a) * 10**decimals) <= 1:
                continue
            if (rel := abs(b - a) / abs(a)) > THRESHOLD:
                out.append((rel, a3, y, a, b))
    return sorted(out, key=lambda c: (-c[0], c[1], c[2]))


def _fact(v) -> str:
    """Valor de facts.json legible: capitales y nombres en español (o en inglés si falta), listas separadas por comas."""
    if v is None:
        return "—"
    if isinstance(v, list):
        return ", ".join(_fact(x) for x in v) or "—"
    if isinstance(v, dict):
        return v.get("es") or v.get("en") or json.dumps(v, ensure_ascii=False)
    return str(v)


def facts_changes(old: dict | None, new: dict | None) -> list[str]:
    """Una línea por país y campo de facts.json que cambia (capital, moneda, idioma, región…)."""
    if old == new:
        return []
    a_all, b_all = (old or {}).get("countries", {}), (new or {}).get("countries", {})
    out = [
        f"- {a3} `{f}`: {_fact(a.get(f))} → {_fact(b.get(f))}"
        for a3 in sorted(a_all.keys() | b_all.keys())
        for a, b in [(a_all.get(a3, {}), b_all.get(a3, {}))]
        for f in sorted(a.keys() | b.keys())
        if a.get(f) != b.get(f)
    ]
    if len(out) > FACTS_TOP_N:  # p. ej. la primera publicación: el PR sigue legible
        out = out[:FACTS_TOP_N] + [f"- (y {len(out) - FACTS_TOP_N} cambios más)"]
    return out or ["- Cambian solo los metadatos (fuentes, licencias o nombres de idiomas y monedas)."]


def summarize(before: tuple[dict, dict], after: tuple[dict, dict], failures: dict[str, str],
              facts: tuple[dict | None, dict | None] = (None, None), layers: tuple[dict, dict] = ({}, {})) -> str:
    (old_cat, old), (new_cat, new) = before, after
    old_layers, new_layers = layers
    lines = ["# Resumen de la actualización de datos", ""]
    # También cuenta un cambio solo de metadatos (nombre, licencia…): catalog.json cambia y el PR no debe decir «Sin cambios».
    changed = [k for k in new if k in old and (new[k] != old[k] or new_cat[k] != old_cat[k])]
    added, removed = sorted(new.keys() - old.keys()), sorted(old.keys() - new.keys())
    fchanges = facts_changes(*facts)
    lchanges = [
        f"- `{k}`: " + ("nueva" if k not in old_layers else "retirada" if k not in new_layers else "con cambios")
        for k in sorted(old_layers.keys() | new_layers.keys()) if old_layers.get(k) != new_layers.get(k)
    ]
    if not (changed or added or removed or failures or fchanges or lchanges):
        return "\n".join(lines + ["Sin cambios: ningún indicador ni capa tiene datos nuevos y `data/` no se ha modificado.", ""])

    lines += [f"- Indicadores publicados: {len(new)}", f"- Con cambios: {len(changed)}",
              f"- Nuevos: {len(added)}", f"- Retirados: {len(removed)}", f"- Capas publicadas: {len(new_layers)}", f"- Fallidos: {len(failures)}", ""]
    if failures:
        lines += ["## Fallidos (se conserva lo publicado)", ""]
        published = old_cat.keys() | old_layers.keys() | ({bd.FACTS} if facts[0] else set())
        lines += [f"- `{k}`: {msg}" + ("" if k in published else " (sin publicación previa)") for k, msg in sorted(failures.items())]
        lines.append("")
    if fchanges:
        lines += [f"## Ficha de país (`{bd.FACTS}`)", ""] + fchanges + [""]
    if lchanges:
        lines += ["## Capas", ""] + lchanges + [""]
    if added:
        lines += ["## Nuevos", ""] + [f"- `{k}` (último año {new_cat[k]['latestYear']})" for k in added] + [""]
    if removed:
        lines += ["## Retirados del catálogo (fichero borrado)", ""] + [f"- `{k}`" for k in removed] + [""]
    years = [k for k in changed if new_cat[k]["latestYear"] != old_cat[k]["latestYear"]]
    if years:
        lines += ["## Años nuevos", ""]
        lines += [f"- `{k}`: {old_cat[k]['latestYear']} → {new_cat[k]['latestYear']}" for k in years] + [""]
    moves = []
    for k in changed:
        a, b = _at(old[k], old_cat[k]["latestYear"]), _at(new[k], new_cat[k]["latestYear"])
        if a != b:
            moves.append(f"- `{k}` ({new_cat[k]['latestYear']}): " + "; ".join(
                f"{label} {', '.join(sorted(s))}" for label, s in (("entran", b - a), ("salen", a - b)) if s))
    if moves:
        lines += ["## Países que entran o salen en el año más reciente", ""] + moves + [""]
    big = [(k, c) for k in changed if (c := big_changes(old[k], new[k], new_cat[k]["decimals"]))]
    if big:
        lines += [f"## Cambios de más del {THRESHOLD * 100:.0f} % en valores ya publicados", ""]
        for k, c in big:
            more = f" (y {len(c) - TOP_N} más)" if len(c) > TOP_N else ""
            lines.append(f"- `{k}`: {len(c)} valores{more}")
            lines += [f"  - {a3} {y}: {a} → {b} ({(b - a) / abs(a):+.0%})" for _, a3, y, a, b in c[:TOP_N]]
        lines.append("")
    return "\n".join(lines)


def main(out: Path, entries: list[bd.Entry] | None = None, data_dir: Path = bd.DATA, **kwargs) -> int:
    before, facts_before, layers_before = snapshot(data_dir), bd._read_json(data_dir / bd.FACTS), layers_snapshot(data_dir)
    if entries is None:
        entries = bd.load_catalog()
        kwargs["layers"] = bd.load_layers({e.id for e in entries})
    failures = bd.run(entries, data_dir, **kwargs)
    facts = (facts_before, bd._read_json(data_dir / bd.FACTS))
    out.write_text(summarize(before, snapshot(data_dir), failures, facts, (layers_before, layers_snapshot(data_dir))), encoding="utf-8")
    return 2 if failures else 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("uso: python -m resumen RUTA.md")
    sys.exit(main(Path(sys.argv[1]).resolve()))
