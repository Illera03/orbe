# data/poc

## countries.pmtiles

Polígonos de países para la prueba de concepto del hito M0.

- Fuente: [Natural Earth](https://www.naturalearthdata.com/) 1:50m Admin 0 – Countries, v5.1.2
  (`ne_50m_admin_0_countries.geojson` del repositorio
  [nvkelso/natural-earth-vector](https://github.com/nvkelso/natural-earth-vector)). Dominio público.
- Fecha de consulta y generación: 2026-11-13.
- Capa `countries`, zoom 0 a 6, simplificada por zoom con tippecanoe 2.79. Unos 1,4 MB.
- Propiedades: `ISO_A3` (con `ADM0_A3` cuando Natural Earth da `-99`; por ejemplo, `KOS` para Kosovo, que no es un código ISO oficial),
  `NAME_ES` y `NAME_EN`.

Para regenerarlo (necesita curl, uv y tippecanoe):

```bash
pipeline/geo/build_countries_pmtiles.sh
```

## provincias-poligonos.pmtiles y provincias-lineas.pmtiles

Dos variantes para la prueba de riesgo de provincias del hito M4 (#146), pendientes de decisión.

- Fuente: [Natural Earth](https://www.naturalearthdata.com/) 1:10m v5.1.2 (`ne_10m_admin_1_states_provinces`,
  `ne_10m_admin_1_states_provinces_lines` y `ne_10m_admin_0_boundary_lines_land`). Dominio público.
- Fecha de consulta y generación: 2026-12-23.
- Zoom 4 a 7, `--simplification=4`. Se leen por rangos: 6,0 MB los polígonos y 2,3 MB las líneas.
- Capa `provinces`: `a3` (como en `data/geo/countries.json`) y, en los polígonos, `iso` (ISO 3166-2; vacío si Natural Earth
  no da uno con forma válida, y repetido en algunas provincias).
- Capa `borders`: fronteras terrestres entre países, sin costa; `disputed` si no es una frontera internacional reconocida.
- Página: `web/poc/provincias.html`. Medida con red simulada: `node web/poc/medir-provincias.mjs [URL base]`.

Para regenerarlos (necesita uv y tippecanoe):

```bash
uv run --directory pipeline python geo/build_provinces.py
```
