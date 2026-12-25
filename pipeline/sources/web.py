"""Descarga con agente de usuario genérico, límite de tiempo, pausa y reintentos."""

import time
import urllib.parse
import urllib.request

USER_AGENT = "geodata-pipeline/1.0"
PAUSE = 2.0  # segundos antes de cada petición, multiplicados por el número de intento


def get(url: str, form: dict | None = None, accept: str = "*/*", parse=bytes, timeout: int = 90, tries: int = 3):
    """`parse(cuerpo)`; con `form`, por POST. Un cuerpo que `parse` rechaza con ValueError (cortado) también se reintenta."""
    req = urllib.request.Request(
        url, data=urllib.parse.urlencode(form).encode() if form else None,
        headers={"User-Agent": USER_AGENT, "Accept": accept},
    )
    for attempt in range(1, tries + 1):
        time.sleep(PAUSE * attempt)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return parse(resp.read())
        except (OSError, ValueError):
            if attempt == tries:
                raise
