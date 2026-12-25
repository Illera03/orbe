# data/geo

Geometría de países y provincias de producción y tabla de encuadres. Lo que sigue vale para los países; las provincias
tienen su apartado.

- Fuente: [Natural Earth](https://www.naturalearthdata.com/) 1:50m Admin 0 – Countries, v5.1.2
  (`ne_50m_admin_0_countries.geojson` del repositorio
  [nvkelso/natural-earth-vector](https://github.com/nvkelso/natural-earth-vector),
  <https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_50m_admin_0_countries.geojson>).
- Licencia: dominio público ([términos de Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/)).
- Fecha de consulta y generación: 2026-11-13 (`countries.json`, regenerado el 2026-12-24 para añadir `point`).
- Fronteras en disputa: representación de facto de Natural Earth.

## countries.pmtiles

Capa `countries`, zoom 0 a 6, simplificada por zoom con tippecanoe 2.79 (mismos parámetros que `data/poc/`,
validados en #7). Unos 1,4 MB. Propiedades por polígono:

- `ISO_A3`: ISO 3166-1 alfa-3 (con `ADM0_A3` cuando Natural Earth da `-99`, por ejemplo Francia y Noruega).
- `ISO_A2`: ISO 3166-1 alfa-2. Falta en las entidades sin código ISO (ver abajo).
- `NAME_ES` y `NAME_EN`: nombres de Natural Earth (la interfaz usa `Intl.DisplayNames`).

## countries.json

Lista de 237 países con código ISO, ordenada por `a3`, una entrada por línea:

```json
{"a3":"ESP","a2":"ES","bbox":[-18.17,27.64,4.33,43.77],"point":[-3.46,40.09]}
```

- `bbox` es `[oeste, sur, este, norte]` en grados, redondeado hacia fuera a 0,01°, pensado para encuadrar la cámara:
  cubre el polígono mayor del país y las islas a menos de 10° de alguna parte ya incluida. Los territorios lejanos
  que Natural Earth incluye en el país quedan fuera (Guayana Francesa en Francia, Hawái en EE. UU., Caribe en Países Bajos).
- Si `oeste > este`, el encuadre cruza el antimeridiano: hay que usar `este + 360`. Pasa en Fiyi, Nueva Zelanda
  (islas Chatham) y Rusia (Chukotka). La Antártida va de -180 a 180.
- Encuadres fijados a mano (`BBOX_OVERRIDE` en el script): EE. UU. `[-172.0,24.54,-66.98,71.41]`, cortado en el
  estrecho de Bering. Deja fuera las Aleutianas occidentales y no cruza el antimeridiano (unos 105° en vez de 120°).
- `point` es `[longitud, latitud]` en grados con 2 decimales, siempre dentro de `bbox`: el punto de rótulo de Natural Earth
  (`LABEL_X`, `LABEL_Y`), donde van las burbujas y los extremos de los flujos. En tres territorios ese punto cae fuera
  del encuadre y se usa el centro de este: Territorio Británico del Océano Índico (`IOT`), Macao (`MAC`) y el Vaticano (`VAT`).
- El PMTiles se genera sin rutas locales en sus metadatos (`name` y `description` fijos) y es reproducible byte a byte.

## provinces.pmtiles

Líneas de provincia y fronteras de países para dibujar al acercarse (D85). No es una capa de `pipeline/layers.yaml`: la pinta el mapa.

- Fuente: Natural Earth 1:10m v5.1.2 (`ne_10m_admin_1_states_provinces_lines` y `ne_10m_admin_0_boundary_lines_land`).
  Dominio público, con los mismos términos que arriba. Fecha de consulta y generación: 2026-12-25.
- Zoom 4 a 7, `--simplification=4`. Unos 2,4 MB que se leen por rangos (D86); la tesela mayor ocupa 36 KB.

| `sourceLayer` | Contenido | Propiedades |
|---|---|---|
| `provinces` | Límites interiores entre provincias, sin costa ni frontera del país | `a3`: el país, como en `countries.json`; vacío si Natural Earth no lo da |
| `borders` | Fronteras terrestres entre países, sin costa | `disputed: true` si no es una frontera internacional reconocida (en disputa, línea de control, indefinida…); si lo es, no lleva la propiedad |

Natural Earth también traza límites por el mar (entre Valencia e Ibiza, por ejemplo). `build_provinces.py` quita los tramos
que no son borde de ninguna provincia y caen fuera de todas; los de ríos, lagos y los estuarios de `ESTUARIES` se quedan.

Las entidades sin fila en `countries.json` llevan en `a3` el código de Natural Earth (ver «Casos especiales»).

## data/countries/map/ (mapa interior de la ficha)

Un `<ISO3>.json` por cada país de `countries.json`, de 30 KB con gzip como mucho; `data/countries/map.json` lleva las fuentes
y licencias de todos, con el formato de `sources` en `facts.json`. Se dibujan con Observable Plot y la proyección
`{ type: 'azimuthal-equal-area', rotate: mapa.rotate, domain: mapa.provinces }`.

- `rotate`: `[-longitud, -latitud]` del centro del país; evita el corte del antimeridiano.
- `provinces`: `FeatureCollection` de `MultiPolygon`, con el exterior en sentido horario (el de d3-geo, contrario al de la
  RFC 7946). `properties.name` es `{es, en}`; falta en las seis provincias a las que Natural Earth no da nombre.
- `outline`: `MultiLineString` con la costa y la frontera del país, sin los límites entre provincias.
- `cities`: hasta diez, `{name: {es, en}, lon, lat, population, capital}`, con las capitales primero. `capital` solo aparece si
  es `true` (las mismas de `facts.json`) y `population`, si se conoce. Vacía en la Antártida (`ATA`) y Heard y McDonald (`HMD`).
- Fuentes: Natural Earth 1:10m v5.1.2 (`ne_10m_admin_1_states_provinces`, dominio público) y GeoNames `cities1000`
  (CC BY 4.0), consultadas el 2026-12-25. Encuadre: el `bbox` de arriba, salvo en 16 archipiélagos y territorios pequeños.
- Están todas las provincias de la fuente, aunque caigan fuera del encuadre (Hawái), menos las 25 de `EXCLUDED` en
  `build_country_maps.py`: territorios muy lejanos e islotes. Un test compara los ficheros con la lista completa de la fuente.
- `omitted` (opcional): nombres `{es, en}` de esas provincias excluidas, que la ficha dice que no se dibujan. No incluye los
  islotes sin nombre ni las islas Paracelso, que están en disputa y tampoco se dibujan en el mapa principal.

## Casos especiales

- Kosovo: Natural Earth da `KOS`; se publica `XKX` / `XK`, el código de usuario que usan el Banco Mundial e `Intl.DisplayNames`.
- Taiwán: `ISO_A2` de Natural Earth es `CN-TW`; se usa `TW` (`ISO_A2_EH`).
- Sin código ISO 3166-1: se dibujan en el PMTiles con el `ADM0_A3` de Natural Earth y sin `ISO_A2`, pero no están en
  `countries.json`: Somalilandia (`SOL`), Chipre del Norte (`CYN`), territorios australianos del Índico (`IOA`),
  islas Ashmore y Cartier (`ATC`) y glaciar de Siachen (`KAS`).

## Regenerar

Necesita uv y tippecanoe:

```bash
uv run --directory pipeline python geo/build_countries.py
uv run --directory pipeline python geo/build_provinces.py   # también regenera las dos variantes de data/poc/
uv run --directory pipeline python -m geo.build_country_maps     # data/countries/map/; descarga unos 260 MB
uv run --directory pipeline pytest
```
