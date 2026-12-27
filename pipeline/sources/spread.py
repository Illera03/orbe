"""Zoom desde el que se ve cada punto para que no se amontonen, calculado aquí y no en el navegador."""

import math
from collections import defaultdict

RADIUS = 512 / (2 * math.pi)  # radio en px del globo de MapLibre a zoom 0


def min_zooms(points: list[tuple[float, float]], gap: float, max_zoom: int) -> list[int]:
    """Zoom entero de cada [lon, lat], de más a menos importante.

    Cada punto sale en el primer zoom desde el que siempre está al menos a `gap` px de los más importantes que se ven, así que
    uno menor nunca retrasa a otro mayor. Los que no caben antes salen todos en `max_zoom`, donde ya no se mira la separación.
    La distancia es la del globo: en plano solo puede ser mayor.
    """
    cells = [gap / (RADIUS * 2**z) for z in range(max_zoom)]
    grids = [defaultdict(list) for _ in cells]  # por zoom, los puntos que ya se ven en él
    out = []
    for lon, lat in points:
        x, y = math.radians(lon), math.radians(lat)
        p = (math.cos(y) * math.cos(x), math.cos(y) * math.sin(x), math.sin(y))
        keys = [tuple(math.floor(c / cell) for c in p) for cell in cells]

        def fits(z):
            a, b, c = keys[z]
            near = (q for da in (-1, 0, 1) for db in (-1, 0, 1) for dc in (-1, 0, 1) for q in grids[z].get((a + da, b + db, c + dc), ()))
            return all(math.dist(p, q) >= cells[z] for q in near)

        zoom = max_zoom
        while zoom and fits(zoom - 1):
            zoom -= 1
        for z in range(zoom, max_zoom):
            grids[z][keys[z]].append(p)
        out.append(zoom)
    return out
