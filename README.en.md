# Orbe

[Español](README.md) · **English**

A data atlas of the world on an interactive globe: pick an indicator and the planet shows it, always with its source in view.

**[Open Orbe](https://illera03.github.io/orbe/en/)**

![Orbe's globe showing life expectancy by country, with Spain's profile and the legend](docs/img/escritorio.png)

| 3D view | Migration | On a phone |
| --- | --- | --- |
| ![GDP per person as the height of each country](docs/img/3d.png) | ![Arcs showing the largest migrant flows](docs/img/migrantes.png) | ![A country profile on a phone](docs/img/movil.png) |

## What you can do

- Explore 55 indicators on population, the economy, health, education, energy and the environment, and play them year by year.
- Switch from the globe to a flat map, or raise countries in 3D according to their value.
- Open a profile for each country: key facts, world ranking, charts, and a map with provinces and cities.
- Add layers: live earthquakes, volcanoes, rivers, cities, airports, world heritage sites and migration.
- Share any view with its link, or download it as an image or as data (CSV).
- Use it in Spanish or English, in a light or dark theme, with the keyboard alone, and with the data in tables too.

## How it works

```mermaid
flowchart LR
  subgraph Repository
    P["Pipeline (Python)<br>downloads, validates, converts"] --> D["data/<br>JSON, GeoJSON and PMTiles"]
    D --> B["Web (React + MapLibre)<br>Vite build"]
  end
  F["World Bank, Our World in Data,<br>UN, Natural Earth, GeoNames…"] -->|"monthly, through a PR"| P
  B --> G[GitHub Pages] --> N[Browser]
  O["OpenFreeMap<br>base map"] --> N
  U["USGS<br>live earthquakes"] --> N
```

There is no server and no database: everything is a static file, and hosting costs nothing.

| Part | Technology |
| --- | --- |
| Map | MapLibre GL 6 (globe, flat and 3D) with PMTiles served from GitHub Pages |
| Interface | React 19, TypeScript, Vite, Zustand, Observable Plot and i18next |
| Data | Python 3.12 with uv and pydantic; tippecanoe for the tiles |
| Quality | Vitest, Playwright (Chromium, WebKit and Firefox), axe-core, Lighthouse CI and pytest |

Some of the more interesting parts:

- **A data map that stays smooth on a phone.** Values are painted with `feature-state`, so changing the year does not reload any geometry. The initial JavaScript is capped at 500 KB compressed, and CI enforces it.
- **The whole view lives in the URL**, with a history that does what you expect when you press “back”.
- **No data without a source and a licence.** The pipeline refuses to publish it, and the “About” page is generated from the data itself.
- **Accessibility audited** criterion by criterion against WCAG 2.2 AA, with a test for every issue fixed: [docs/accesibilidad.md](docs/accesibilidad.md) (in Spanish).

## How it was built

Orbe is a project by Jorge Illera, built with Claude Code and specialised subagents (map, interface, data, design and QA) working under his direction, milestone by milestone. He defined the product and its scope, made the decisions and signed off each milestone on the live site.

Features went in with an issue, a pull request, a green CI run and a QA review. The trail is public, in Spanish:

- [Specification](docs/SPEC.md): what Orbe is and what it has to meet.
- [Decision log](docs/DECISIONS.md): more than 130 decisions, each with its reasons.
- [Ideas for v2](docs/v2.md).

## Run it locally

You need Node 22. The data is already in the repository.

```bash
npm --prefix web ci
npm --prefix web run dev
```

To regenerate the data, with [uv](https://docs.astral.sh/uv/):

```bash
uv sync --directory pipeline
uv run --directory pipeline pytest
```

Adding an indicator does not require touching the interface: describe it in `pipeline/catalog.yaml` and the site picks it up.

## Licence

The code is [MIT](LICENSE). The data keeps the licence of its source: they are all listed in [About Orbe](https://illera03.github.io/orbe/en/about/). Volcano data is for non-commercial use only.
