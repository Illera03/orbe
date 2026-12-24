// Coropleta nativa de MapLibre: color por país con feature-state sobre la fuente `countries`, sin deck.gl.
import type * as maplibregl from 'maplibre-gl'
import type { LayerSpecification } from 'maplibre-gl'
import { createStore } from 'zustand'
import { mapColors } from '../theme/map'
import type { ThemeName } from '../theme/tokens'
import { loadIndicator, type IndicatorData, type IndicatorMeta } from '../state/data'
import { useAppStore } from '../state/store'
import type { ColorScale } from './colorScale'
import { countFeatureStateUpdate } from './fps'

export const FILL_LAYER = 'countries-fill'
export const NODATA_LAYER = 'countries-nodata'
export const SOURCE = { source: 'countries', sourceLayer: 'countries' }
const NODATA_IMAGE = 'orbe-nodata-'
/** Propiedad de las teselas de `countries.pmtiles` con el ISO alfa-3; la fuente la promueve a id. */
export const COUNTRY_ID_PROPERTY = 'ISO_A3'
/** Clave de feature-state del país seleccionado (`countries-selected`). */
export const SELECTED_STATE = 'selected'

/** Año que se ve en el mapa, fraccionario durante la transición; `null` sin indicador pintado. Las burbujas lo siguen. */
export const shownYear = createStore<{ year: number | null }>()(() => ({ year: null }))
/** Color de feature-state de un país con dato cuando el indicador va en burbujas: el de la tierra del tema. */
const LAND = 'land'

let yearTransitionMs = 500
/** Duración del paso de un año al siguiente; la línea temporal (INT-14) puede igualarla al ritmo de reproducción. */
export const setYearTransitionMs = (ms: number) => {
  yearTransitionMs = ms
}
// Unas 30 tandas de feature-state por segundo como mucho (≈ 200 países cada una); el margen absorbe el jitter de rAF.
const MIN_STEP_MS = 1000 / 30 - 2
// Sin matchMedia (Vitest en Node) se trata como movimiento reducido: salto directo.
const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true

/**
 * Capas de la coropleta, bajo `countries-line`. El rayado de «sin dato» va debajo, oculto sin indicador; el relleno
 * encima, transparente donde no hay color. El relleno existe siempre para que el puntero publique el país.
 */
export function choroplethLayers(theme: ThemeName): LayerSpecification[] {
  return [
    {
      id: NODATA_LAYER,
      type: 'fill',
      source: 'countries',
      'source-layer': 'countries',
      layout: { visibility: 'none' },
      paint: { 'fill-pattern': NODATA_IMAGE + theme },
    },
    {
      id: FILL_LAYER,
      type: 'fill',
      source: 'countries',
      'source-layer': 'countries',
      paint: {
        // `LAND` no es un color CSS: toma el de reserva, que cambia con el tema.
        'fill-color': ['to-color', ['feature-state', 'color'], mapColors(theme).land],
        'fill-opacity': ['case', ['!=', ['feature-state', 'color'], null], 1, 0],
      },
    },
  ]
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))

/**
 * Rayado diagonal de «sin dato» con los tokens del tema (`noDataStripe` sobre `noDataBg`), en píxeles RGBA.
 * Se repite sin costuras: la raya depende de (x + y) módulo el lado. A `pixelRatio` 2 queda una raya de 3 px CSS cada 8:
 * densa para que un territorio pequeño a zoom de globo lleve varias, y lo bastante gruesa para no fundirse con el fondo.
 */
export function stripes(theme: ThemeName, size = 16, width = 6): { width: number; height: number; data: Uint8Array } {
  const { noDataBg, noDataStripe } = mapColors(theme)
  const [bg, fg] = [rgb(noDataBg), rgb(noDataStripe)]
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) data.set([...((x + y) % size < width ? fg : bg), 255], (y * size + x) * 4)
  return { width: size, height: size, data }
}

/**
 * Si un punto de pantalla cae sobre el mapa. Fuera del disco del globo `unproject` devuelve el punto del horizonte más
 * cercano (y MapLibre, el país que haya allí), que al proyectarlo ya no vuelve al mismo píxel; en plano siempre vuelve.
 * `isPointOnMapSurface` haría lo mismo, pero es interno de MapLibre y no está en sus tipos públicos.
 */
export function onMapSurface(map: maplibregl.Map, point: { x: number; y: number }): boolean {
  const back = map.project(map.unproject([point.x, point.y]))
  return Math.hypot(back.x - point.x, back.y - point.y) < 1
}

/** País bajo un punto de pantalla. Fuera del disco del globo no hay, aunque MapLibre devuelva el del horizonte. */
export function countryAt(map: maplibregl.Map, point: maplibregl.Point): string | null {
  if (!map.style?._loaded || !map.getLayer(FILL_LAYER) || !onMapSurface(map, point)) return null
  return (map.queryRenderedFeatures(point, { layers: [FILL_LAYER] })[0]?.id as string | undefined) ?? null
}

/** Publica el país señalado; sin cambios no avisa a quien escucha el store. */
export function hoverCountry(a3: string | null): void {
  const { hoveredCountry, setHoveredCountry } = useAppStore.getState()
  if (a3 !== hoveredCountry) setHoveredCountry(a3)
}

/**
 * Conecta la coropleta al store: pinta `indicatorId`/`year` sin recargar el estilo; al cambiar solo el año interpola
 * desde el año pintado hasta el nuevo en `yearTransitionMs` (salto directo con `prefers-reduced-motion`), lo vuelve a pintar si un cambio
 * de tema lo borra (D32) y publica en `hoveredCountry` el país bajo el puntero. Marca `data-choropleth="<id>:<año>"`
 * en `el` cuando el mapa ya lo ha dibujado (e2e). Un indicador en burbujas (`overlays.ts`) solo deja aquí la tierra lisa y el
 * rayado donde falta el dato. Devuelve la función que lo desconecta.
 */
export function attachChoropleth(map: maplibregl.Map, el: HTMLElement): () => void {
  let data: IndicatorData | null = null
  let scale: ColorScale | null = null
  let lib: typeof import('./colorScale') | null = null
  let meta: IndicatorMeta | null = null
  // Colores pintados ahora; `null` sin indicador.
  let colors: Map<string, string> | null = null
  let key = ''
  let frame = 0

  // El rayado se registra antes de mostrar su capa: si llega tarde por `styleimagemissing`, las teselas ya analizadas
  // se quedan sin patrón hasta recargarse (en móvil, Somalilandia salía del color de la tierra).
  const addPattern = (id: string) => {
    if (id.startsWith(NODATA_IMAGE) && !map.hasImage(id)) map.addImage(id, stripes(id.slice(NODATA_IMAGE.length) as ThemeName), { pixelRatio: 2 })
  }

  const colorsAt = (year: number) => {
    const out = new Map<string, string>()
    for (const [a3, v] of lib!.valuesAt(data!, year, scale!.transform === 'log')) {
      const c = meta!.layer === 'bubbles' ? LAND : scale!.color(v)
      if (c) out.set(a3, c)
    }
    return out
  }

  // setFeatureState no lanza `dataloading`: se espera al siguiente idle para saber que ya se ve.
  const settle = () => {
    const painted = key
    map.once('idle', () => {
      if (key === painted && painted) el.dataset.choropleth = painted
    })
  }

  const paint = () => {
    if (!map.style?._loaded || !map.getLayer(FILL_LAYER)) return
    countFeatureStateUpdate()
    map.removeFeatureState(SOURCE)
    // Borrar todo el feature-state también quita la selección: se repone.
    const selected = useAppStore.getState().selectedCountry
    if (selected) map.setFeatureState({ ...SOURCE, id: selected }, { [SELECTED_STATE]: true })
    for (const [id, color] of colors ?? []) map.setFeatureState({ ...SOURCE, id }, { color })
    if (colors) addPattern(map.getPaintProperty(NODATA_LAYER, 'fill-pattern') as string)
    map.setLayoutProperty(NODATA_LAYER, 'visibility', colors ? 'visible' : 'none')
    settle()
  }

  // Fotograma de la transición: solo escribe los países cuyo color cambia.
  const step = (next: Map<string, string>) => {
    if (map.style?._loaded && map.getLayer(FILL_LAYER)) {
      countFeatureStateUpdate()
      for (const id of colors!.keys()) if (!next.has(id)) map.removeFeatureState({ ...SOURCE, id }, 'color')
      for (const [id, color] of next) if (colors!.get(id) !== color) map.setFeatureState({ ...SOURCE, id }, { color })
    }
    colors = next
  }

  // Última tanda, compartida entre transiciones: el límite vale aunque el año cambie más rápido que las tandas.
  let last = -Infinity
  const animate = (from: number, to: number) => {
    const start = performance.now()
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / yearTransitionMs)
      // En t ≤ 0 no hay nada que pintar; las tandas intermedias esperan al limitador.
      if (t <= 0 || (t < 1 && now - last < MIN_STEP_MS)) {
        frame = requestAnimationFrame(tick)
        return
      }
      last = now
      const year = from + (to - from) * t
      step(colorsAt(year))
      shownYear.setState({ year })
      if (t < 1) frame = requestAnimationFrame(tick)
      else settle()
    }
    frame = requestAnimationFrame(tick)
  }

  // Un cambio de tema (setStyle) puede dejar el rayado oculto o borrar el feature-state: se comprueba y se repinta.
  const onStyle = () => {
    if (!map.style?._loaded || !map.getLayer(FILL_LAYER)) return
    const visible = map.getLayoutProperty(NODATA_LAYER, 'visibility') === 'visible'
    const first = colors?.entries().next().value
    const lost = first && map.getFeatureState({ ...SOURCE, id: first[0] }).color !== first[1]
    if (visible !== !!colors || lost) paint()
  }

  const update = async () => {
    const { catalog, indicatorId, year } = useAppStore.getState()
    const next = catalog?.indicators.find((i) => i.id === indicatorId) ?? null
    const nextKey = next && year != null ? `${next.id}:${year}` : ''
    if (nextKey === key) return
    key = nextKey
    if (frame) cancelAnimationFrame(frame)
    delete el.dataset.choropleth
    if (!next || year == null) {
      colors = null
      paint()
      shownYear.setState({ year: null })
      return
    }
    // Solo cambia el año del indicador ya pintado: transición desde el año que se ve (también a mitad de otra).
    const shown = shownYear.getState().year
    if (next === meta && colors && shown != null && !reducedMotion()) {
      animate(shown, year)
      return
    }
    if (next !== meta) {
      let loaded: IndicatorData
      try {
        // d3-scale y sus paletas (≈ 18 KB con gzip) llegan con el primer indicador, fuera del JS inicial.
        const [d, l] = await Promise.all([loadIndicator(next), lib ?? import('./colorScale')])
        loaded = d
        lib = l
      } catch (error) {
        // Sin datos se queda el mapa como estaba; el aviso al usuario es de la interfaz (estado de carga de INT-4).
        console.error(error)
        key = ''
        return
      }
      // Mientras se descargaba pudo cambiar el indicador o el año: lo pinta la llamada más reciente.
      if (key !== nextKey) return
      meta = next
      data = loaded
      scale = lib.colorScaleFor(next, loaded)
    }
    colors = colorsAt(year)
    paint()
    shownYear.setState({ year })
  }

  // Con una burbuja o un elemento de otra capa bajo el puntero (`defaultPrevented`), el país lo publica attachOverlays.
  const onMove = (e: maplibregl.MapMouseEvent) => {
    if (!e.defaultPrevented) hoverCountry(countryAt(map, e.point))
  }
  const onOut = () => hoverCountry(null)

  map.on('styledata', onStyle)
  map.on('mousemove', onMove)
  map.on('mouseout', onOut)
  // Respaldo: el rayado sigue al tema y cualquier estilo que lo pida sin tenerlo lo genera al vuelo.
  const onMissing = (e: { id: string }) => addPattern(e.id)
  map.on('styleimagemissing', onMissing)
  const unsubscribe = useAppStore.subscribe((s, prev) => {
    // «Reintentar» (`loadAttempt`) vuelve a pedir los datos si fallaron; si ya están pintados, `update` no hace nada.
    const changed = s.indicatorId !== prev.indicatorId || s.year !== prev.year || s.catalog !== prev.catalog
    if (changed || s.loadAttempt !== prev.loadAttempt) void update()
  })
  void update()
  return () => {
    if (frame) cancelAnimationFrame(frame)
    unsubscribe()
    shownYear.setState({ year: null })
    map.off('styledata', onStyle)
    map.off('mousemove', onMove)
    map.off('mouseout', onOut)
    map.off('styleimagemissing', onMissing)
  }
}
