// Coropleta nativa de MapLibre: color por país con feature-state sobre la fuente `countries`.
import type * as maplibregl from 'maplibre-gl'
import type { ExpressionSpecification, LayerSpecification } from 'maplibre-gl'
import { createStore } from 'zustand'
import { mapColors } from '../theme/map'
import type { ThemeName } from '../theme/tokens'
import { loadIndicator, type IndicatorData, type IndicatorMeta } from '../state/data'
import { isExtruded, useAppStore } from '../state/store'
import { bubbleMax } from './bubbles'
import type { ColorScale } from './colorScale'
import { countFeatureStateUpdate } from './fps'
import { heightFactor } from './globe'
import { raisedAt } from './pick'

export const FILL_LAYER = 'countries-fill'
export const NODATA_LAYER = 'countries-nodata'
export const EXTRUSION_LAYER = 'countries-extrusion'
/** Estado global de MapLibre: si los países se ven en 3D (`isExtruded`). */
export const EXTRUDED_STATE = 'orbe-extruded'
export const IS_EXTRUDED: ExpressionSpecification = ['==', ['global-state', EXTRUDED_STATE], true]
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
/** Altura, en metros, del mayor valor de todos los años: así es comparable entre ellos. Las demás, en proporción desde cero (D84). De cerca, por `heightFactor`. */
export const MAX_HEIGHT = 1_500_000
// Quien no se eleva se manda más allá de lo que alcanza la cámara: a altura cero taparía su rayado, y quitarlo con un
// filtro recargaría las teselas cada vez que cambia quién tiene dato.
const OUT_OF_SIGHT = 1e10
/** Opacidad del color de selección en 3D sobre un país sin dato: deja ver su rayado. */
const SELECTED_NODATA_OPACITY = 0.6
const IS_SELECTED: ExpressionSpecification = ['boolean', ['feature-state', SELECTED_STATE], false]

/** Feature-state de un país con dato; sin `height` se queda plano. */
type CountryState = { color: string; height?: number }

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
  // `LAND` no es un color CSS: toma el de reserva, que cambia con el tema.
  const color: ExpressionSpecification = ['to-color', ['feature-state', 'color'], mapColors(theme).land]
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
        // En 3D el elegido va de su color, también si se queda plano; sin dato, deja ver el rayado.
        'fill-color': ['case', ['all', IS_EXTRUDED, IS_SELECTED], mapColors(theme).countrySelected3d, color],
        'fill-opacity': ['case', ['!=', ['feature-state', 'color'], null], 1, ['all', IS_EXTRUDED, IS_SELECTED], SELECTED_NODATA_OPACITY, 0],
      },
    },
  ]
}

/**
 * Países en 3D, sobre la coropleta plana y sus líneas y bajo las etiquetas. La Antártida no se eleva: cierra en el polo
 * y se le abre una ranura (D84). El elegido va de un color liso: su contorno se queda en el suelo, tapado.
 */
export function extrusionLayer(theme: ThemeName): LayerSpecification {
  const color: ExpressionSpecification = ['to-color', ['feature-state', 'color'], mapColors(theme).land]
  const height = (missing: number, value: ExpressionSpecification | number): ExpressionSpecification =>
    ['case', ['==', ['feature-state', 'height'], null], missing, value]
  return {
    id: EXTRUSION_LAYER,
    type: 'fill-extrusion',
    source: 'countries',
    'source-layer': 'countries',
    filter: ['!=', ['get', COUNTRY_ID_PROPERTY], 'ATA'],
    layout: { visibility: ['case', IS_EXTRUDED, 'visible', 'none'] },
    paint: {
      'fill-extrusion-color': [
        'case',
        IS_SELECTED,
        mapColors(theme).countrySelected3d,
        color,
      ],
      'fill-extrusion-height': height(OUT_OF_SIGHT, ['number', ['feature-state', 'height'], 0]),
      'fill-extrusion-base': height(OUT_OF_SIGHT, 0),
    },
  }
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

/** País bajo un punto de pantalla, elevado o plano. Fuera del disco del globo solo hay lo que asoma en 3D, aunque MapLibre devuelva el del horizonte. */
export function countryAt(map: maplibregl.Map, point: maplibregl.Point): string | null {
  if (!map.style?._loaded || !map.getLayer(FILL_LAYER)) return null
  if (isExtruded(useAppStore.getState())) return raisedAt(map, point)
  if (!onMapSurface(map, point)) return null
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
 * en `el` cuando el mapa ya lo ha dibujado, y cuántos países se elevan en `data-extruded` (e2e), o `data-choropleth-failed` si no llegaron sus datos. Un indicador en burbujas (`overlays.ts`) solo deja aquí la tierra lisa y el
 * rayado donde falta el dato. Devuelve la función que lo desconecta.
 */
export function attachChoropleth(map: maplibregl.Map, el: HTMLElement): () => void {
  let data: IndicatorData | null = null
  let scale: ColorScale | null = null
  let lib: typeof import('./colorScale') | null = null
  let meta: IndicatorMeta | null = null
  // Mayor valor de todos los años.
  let max = 0
  // Lo pintado ahora; `null` sin indicador.
  let painted: Map<string, CountryState> | null = null
  let key = ''
  let frame = 0

  // El rayado se registra antes de mostrar su capa: si llega tarde por `styleimagemissing`, las teselas ya analizadas
  // se quedan sin patrón hasta recargarse (en móvil, Somalilandia salía del color de la tierra).
  const addPattern = (id: string) => {
    if (id.startsWith(NODATA_IMAGE) && !map.hasImage(id)) map.addImage(id, stripes(id.slice(NODATA_IMAGE.length) as ThemeName), { pixelRatio: 2 })
  }

  const currentFactor = () => {
    const { clientWidth, clientHeight } = map.getContainer()
    return heightFactor(map.getZoom(), map.getCenter().lat, clientWidth, clientHeight, map.getVerticalFieldOfView())
  }
  // El de las alturas pintadas.
  let factor = 1

  const statesAt = (year: number) => {
    const extruded = isExtruded(useAppStore.getState())
    if (extruded) factor = currentFactor()
    const out = new Map<string, CountryState>()
    for (const [a3, v] of lib!.valuesAt(data!, year, scale!.transform === 'log')) {
      const color = meta!.layer === 'bubbles' && !extruded ? LAND : scale!.color(v)
      // Cero y los negativos se quedan planos, con su color.
      if (color) out.set(a3, extruded && v > 0 ? { color, height: (v / max) * MAX_HEIGHT * factor } : { color })
    }
    return out
  }

  // setFeatureState no lanza `dataloading`: se espera al siguiente idle para saber que ya se ve.
  const settle = () => {
    const settled = key
    map.once('idle', () => {
      if (key !== settled || !settled) return
      const raised = [...painted!.values()].filter((s) => s.height !== undefined).length
      if (raised) el.dataset.extruded = String(raised)
      else delete el.dataset.extruded
      el.dataset.choropleth = settled
    })
    // Si la última tanda no cambia ningún color no hay nada que pintar, y sin fotograma no llegaría otro `idle`.
    map.triggerRepaint()
  }

  const paint = () => {
    if (!map.style?._loaded || !map.getLayer(FILL_LAYER)) return
    countFeatureStateUpdate()
    map.removeFeatureState(SOURCE)
    // Borrar todo el feature-state también quita la selección: se repone.
    const selected = useAppStore.getState().selectedCountry
    if (selected) map.setFeatureState({ ...SOURCE, id: selected }, { [SELECTED_STATE]: true })
    for (const [id, state] of painted ?? []) map.setFeatureState({ ...SOURCE, id }, state)
    if (painted) addPattern(map.getPaintProperty(NODATA_LAYER, 'fill-pattern') as string)
    map.setLayoutProperty(NODATA_LAYER, 'visibility', painted ? 'visible' : 'none')
    settle()
  }

  // Fotograma de la transición: solo escribe los países que cambian.
  const step = (next: Map<string, CountryState>) => {
    if (map.style?._loaded && map.getLayer(FILL_LAYER)) {
      countFeatureStateUpdate()
      for (const [id, old] of painted!) {
        const state = next.get(id)
        if (!state) map.removeFeatureState({ ...SOURCE, id }, 'color')
        if (old.height !== undefined && state?.height === undefined) map.removeFeatureState({ ...SOURCE, id }, 'height')
      }
      for (const [id, state] of next) {
        const old = painted!.get(id)
        if (old?.color !== state.color || old.height !== state.height) map.setFeatureState({ ...SOURCE, id }, state)
      }
    }
    painted = next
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
      step(statesAt(year))
      shownYear.setState({ year })
      if (t < 1) frame = requestAnimationFrame(tick)
      else {
        frame = 0
        settle()
      }
    }
    frame = requestAnimationFrame(tick)
  }

  // Un cambio de tema (setStyle) puede dejar el rayado oculto o borrar el feature-state: se comprueba y se repinta.
  const onStyle = () => {
    if (!map.style?._loaded || !map.getLayer(FILL_LAYER)) return
    const visible = map.getLayoutProperty(NODATA_LAYER, 'visibility') === 'visible'
    const first = painted?.entries().next().value
    const lost = first && map.getFeatureState({ ...SOURCE, id: first[0] }).color !== first[1].color
    if (visible !== !!painted || lost) paint()
  }

  const update = async () => {
    const { catalog, indicatorId, year } = useAppStore.getState()
    const next = catalog?.indicators.find((i) => i.id === indicatorId) ?? null
    const nextKey = next && year != null ? `${next.id}:${year}` : ''
    if (nextKey === key) return
    key = nextKey
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    delete el.dataset.choropleth
    delete el.dataset.choroplethFailed
    if (!next || year == null) {
      painted = null
      paint()
      shownYear.setState({ year: null })
      return
    }
    // Solo cambia el año del indicador ya pintado: transición desde el año que se ve (también a mitad de otra).
    const shown = shownYear.getState().year
    if (next === meta && painted && shown != null && !reducedMotion()) {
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
        if (key === nextKey) el.dataset.choroplethFailed = nextKey
        key = ''
        return
      }
      // Mientras se descargaba pudo cambiar el indicador o el año: lo pinta la llamada más reciente.
      if (key !== nextKey) return
      meta = next
      data = loaded
      scale = lib.colorScaleFor(next, loaded)
      max = bubbleMax(loaded)
    }
    painted = statesAt(year)
    paint()
    shownYear.setState({ year })
  }

  // Al pasar a 3D o volver cambian las alturas y, en burbujas, el color. A mitad de una transición lo hace su siguiente tanda.
  const restate = () => {
    const { year } = shownYear.getState()
    if (!painted || year == null || frame) return
    delete el.dataset.choropleth
    step(statesAt(year))
    settle()
  }

  // Las alturas siguen al zoom por feature-state. Una expresión con `zoom` se calcula para el nivel de cada tesela y el
  // siguiente: donde se ven teselas de varios niveles, un mismo país saldría partido en dos alturas.
  const rescale = (e: { type: string }) => {
    const { year } = shownYear.getState()
    if (!painted || year == null || frame || !isExtruded(useAppStore.getState())) return
    const change = Math.abs(currentFactor() / factor - 1)
    const now = performance.now()
    // Al parar, exacto; en marcha, solo lo que se nota (un 2 % son menos de 2 px en el país más alto).
    if (!change || (e.type === 'move' && (change < 0.02 || now - last < MIN_STEP_MS))) return
    last = now
    step(statesAt(year))
  }

  // Con una burbuja o un elemento de otra capa bajo el puntero (`defaultPrevented`), el país lo publica attachOverlays.
  const onMove = (e: maplibregl.MapMouseEvent) => {
    if (!e.defaultPrevented) hoverCountry(countryAt(map, e.point))
  }
  const onOut = () => hoverCountry(null)

  map.on('styledata', onStyle)
  map.on('move', rescale)
  map.on('moveend', rescale)
  map.on('resize', rescale)
  map.on('mousemove', onMove)
  map.on('mouseout', onOut)
  // Respaldo: el rayado sigue al tema y cualquier estilo que lo pida sin tenerlo lo genera al vuelo.
  const onMissing = (e: { id: string }) => addPattern(e.id)
  map.on('styleimagemissing', onMissing)
  const unsubscribe = useAppStore.subscribe((s, prev) => {
    // «Reintentar» (`loadAttempt`) vuelve a pedir los datos si fallaron; si ya están pintados, `update` no hace nada.
    const changed = s.indicatorId !== prev.indicatorId || s.year !== prev.year || s.catalog !== prev.catalog
    if (changed || s.loadAttempt !== prev.loadAttempt) void update()
    else if (isExtruded(s) !== isExtruded(prev)) restate()
  })
  void update()
  return () => {
    if (frame) cancelAnimationFrame(frame)
    unsubscribe()
    shownYear.setState({ year: null })
    map.off('styledata', onStyle)
    map.off('move', rescale)
    map.off('moveend', rescale)
    map.off('resize', rescale)
    map.off('mousemove', onMove)
    map.off('mouseout', onOut)
    map.off('styleimagemissing', onMissing)
  }
}
