# Orbe

**Español** · [English](README.en.md)

Un atlas de datos del mundo en un globo interactivo: eliges un indicador y el planeta lo muestra, con la fuente siempre a la vista.

**[Abrir Orbe](https://illera03.github.io/orbe/es/)**

![Globo de Orbe con la esperanza de vida por país, la ficha de España y la leyenda](docs/img/escritorio.png)

| Vista 3D | Migraciones | En el móvil |
| --- | --- | --- |
| ![PIB por habitante como altura de cada país](docs/img/3d.png) | ![Arcos con los mayores flujos de migrantes](docs/img/migrantes.png) | ![Ficha de un país en el móvil](docs/img/movil.png) |

## Qué se puede hacer

- Ver 55 indicadores de población, economía, salud, educación, energía y medio ambiente, y reproducir su evolución año a año.
- Pasar del globo al mapa plano, o levantar los países en 3D según su valor.
- Abrir la ficha de cada país: datos clave, puesto en el mundo, gráficas y un mapa con provincias y ciudades.
- Añadir capas: terremotos en directo, volcanes, ríos, ciudades, aeropuertos, patrimonio mundial y migraciones.
- Compartir cualquier vista con su enlace, o descargarla como imagen o como datos (CSV).
- Usarlo en español o inglés, con tema claro u oscuro, solo con el teclado y con los datos también en tablas.

## Cómo está hecho

```mermaid
flowchart LR
  subgraph Repositorio
    P["Pipeline (Python)<br>descarga, valida y convierte"] --> D["data/<br>JSON, GeoJSON y PMTiles"]
    D --> B["Web (React + MapLibre)<br>build de Vite"]
  end
  F["Banco Mundial, Our World in Data,<br>ONU, Natural Earth, GeoNames…"] -->|"cada mes, con un PR"| P
  B --> G[GitHub Pages] --> N[Navegador]
  O["OpenFreeMap<br>mapa base"] --> N
  U["USGS<br>terremotos en vivo"] --> N
```

No hay servidor ni base de datos: todo son ficheros estáticos, y publicarlo no cuesta nada.

| Parte | Tecnología |
| --- | --- |
| Mapa | MapLibre GL 6 (globo, plano y 3D) con teselas PMTiles servidas desde GitHub Pages |
| Interfaz | React 19, TypeScript, Vite, Zustand, Observable Plot e i18next |
| Datos | Python 3.12 con uv y pydantic; tippecanoe para las teselas |
| Calidad | Vitest, Playwright (Chromium, WebKit y Firefox), axe-core, Lighthouse CI y pytest |

Algunas soluciones que tienen miga:

- **Un mapa de datos fluido en el móvil.** Los valores se pintan con `feature-state`, así que cambiar de año no recarga la geometría. El JavaScript inicial no pasa de 500 KB comprimidos, y la CI lo impide.
- **Toda la vista cabe en la URL**, con un historial que hace lo que se espera al pulsar «atrás».
- **Ningún dato sin fuente ni licencia.** El pipeline se niega a publicarlo, y la página «Acerca de» se genera de los propios datos.
- **Accesibilidad auditada** criterio a criterio frente a WCAG 2.2 AA, con una prueba por cada fallo corregido: [docs/accesibilidad.md](docs/accesibilidad.md).

## Cómo se ha desarrollado

Orbe es un proyecto de Jorge Illera, desarrollado con Claude Code y subagentes especializados (mapa, interfaz, datos, diseño y QA) que él ha dirigido por hitos. Definió el producto y su alcance, tomó las decisiones y validó cada hito en la web publicada.

Las funciones han entrado con su issue, su pull request, la CI en verde y una revisión de QA. El rastro está a la vista:

- [Especificación](docs/SPEC.md): qué es Orbe y qué tiene que cumplir.
- [Registro de decisiones](docs/DECISIONS.md): más de 130, cada una con su porqué.
- [Ideas para la v2](docs/v2.md).

## Ejecutarlo en local

Hace falta Node 22. Los datos ya vienen en el repositorio.

```bash
npm --prefix web ci
npm --prefix web run dev
```

Para regenerar los datos, con [uv](https://docs.astral.sh/uv/):

```bash
uv sync --directory pipeline
uv run --directory pipeline pytest
```

Añadir un indicador no requiere tocar la interfaz: se describe en `pipeline/catalog.yaml` y la web lo recoge sola.

## Licencia

El código es [MIT](LICENSE). Los datos conservan la licencia de su fuente: están todas en [Acerca de Orbe](https://illera03.github.io/orbe/es/acerca/). Los de volcanes son solo para uso no comercial.
