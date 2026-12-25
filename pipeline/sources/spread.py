"""Zoom desde el que se ve cada punto para que no se amontonen, calculado aquí y no en el navegador."""

import math
from collections import defaultdict

RADIUS = 512 / (2 * math.pi)  # radio en px del globo de MapLibre a zoom 0


def min_zooms(points: list[tuple[float, float]], gap: float, max_zoom: int) -> list[int]:
    """Zoom entero de cada [lon, lat], de más a menos importante.

    Cada punto sale en el primer zoom en el que está al menos a `gap` px de todos los que ya se ven; los que no caben
    antes salen todos en `max_zoom`. La distancia es la del globo: en plano solo puede ser mayor.
    """
    xyz = []
    for lon, lat in points:
        x, y = math.radians(lon), math.radians(lat)
        xyz.append((math.cos(y) * math.cos(x), math.cos(y) * math.sin(x), math.sin(y)))
    out: list[int | None] = [None] * len(points)
    for z in range(max_zoom):
        cell = gap / (RADIUS * 2**z)
        grid = defaultdict(list)

        def key(p):
            return tuple(math.floor(c / cell) for c in p)

        for p, seen in zip(xyz, out):
            if seen is not None:
                grid[key(p)].append(p)
        for i, p in enumerate(xyz):
            if out[i] is not None:
                continue
            a, b, c = key(p)
            near = (q for da in (-1, 0, 1) for db in (-1, 0, 1) for dc in (-1, 0, 1) for q in grid.get((a + da, b + db, c + dc), ()))
            if all(math.dist(p, q) >= cell for q in near):
                out[i] = z
                grid[a, b, c].append(p)
    return [max_zoom if z is None else z for z in out]
