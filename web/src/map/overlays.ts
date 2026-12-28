// Capas superpuestas de puntos, líneas y flujos, montadas solo con lo que dice `data/layers.json` (D83, D87), y burbujas de los
// indicadores `bubbles`, superpuestas o del principal. Sin nada propio de ninguna.
import { LngLat, type GeoJSONSource, type Map as MaplibreMap, type MapMouseEvent } from 'maplibre-gl'
import type { ExpressionSpecification, LayerSpecification } from 'maplibre-gl'
import { create } from 'zustand'
import { loadData, type IndicatorMeta, type Layer, type LayerStyle } from '../state/data'
import { isExtruded, useAppStore } from '../state/store'
import { mapColors } from '../theme/map'
import { layerColor, mapLayers, type ThemeName } from '../theme/tokens'
import { loadBubbles, type Bubbles } from './bubbles'
import { countryAt, hoverCountry, onMapSurface, shownYear } from './choropleth'
import { loadFlows, type FlowProperties } from './flows'
import { preloadPmtiles } from './pmtiles'

/** Un indicador `bubbles` se monta con su ficha del catálogo. */
type MountedLayer = Layer | IndicatorMeta
const isBubbles = (layer: MountedLayer): layer is IndicatorMeta => !('kind' in layer)

/** Elemento de una capa bajo el cursor o elegido con clic o toque. */
export interface OverlayFeature {
  /** `id` de la capa en `layers.json`. */
  layer: string
  properties: Record<string, unknown>
  /** Es un flujo: elegirlo no quita el país elegido, que es el que lo hace visible. */
  flow?: true
}

/** El mapa da un objeto nuevo en cada consulta: se comparan por su contenido. */
const sameFeature = (a: OverlayFeature | null, b: OverlayFeature | null) =>
  a?.layer === b?.layer && JSON.stringify(a?.properties) === JSON.stringify(b?.properties)

interface OverlayState {
  hovered: OverlayFeature | null
  /**
   * Se quita al pulsar fuera, al retirar u ocultarse su capa o con `useOverlayStore.setState({ selected: null })`. Un
   * refresco no lo toca aunque el elemento ya no venga: sus datos llevan su propia fecha y no se cierra lo que se lee.
   */
  selected: OverlayFeature | null
  /** Burbujas y capas `geojson` y `live` activas que no se ven porque falló su descarga; las de PMTiles las reintenta MapLibre por tesela. */
  failed: string[]
  /** Lo que se ve de cada capa `live` y cuándo llegó (`Date.now()`); `null` sin mapa que las descargue (sin WebGL). */
  live: Record<string, { features: GeoJSON.Feature[]; updated: number } | undefined> | null
  /** Valor del mayor flujo a la vista de cada capa `flows`; 0 si el país elegido no tiene ninguno. Falta hasta que llegan. */
  flowMax: Record<string, number | undefined>
}

const EMPTY: OverlayState = { hovered: null, selected: null, failed: [], live: null, flowMax: {} }
export const useOverlayStore = create<OverlayState>()(() => EMPTY)

/**
 * Descargas de las capas `live`, en ms. Tras un fallo, un reintento rápido; si también falla, la espera se dobla desde
 * `backoff` hasta el refresco normal de la capa. `timeout` cubre la respuesta entera, también con una conexión lenta.
 */
export const LIVE = { timeout: 20_000, quickRetry: 3_000, backoff: 15_000 }

const PREFIX = 'overlay-'
/** Fuente de MapLibre de una capa superpuesta. */
export const overlaySource = (id: string) => PREFIX + id
/** Clave de feature-state con el diámetro de la burbuja de cada país. */
const DIAMETER = 'diameter'
// Diámetro de punto, lado de icono y grosor de línea, en px, de las capas sin `size`.
const DEFAULT_SIZE = { circle: 8, icon: 18, line: 1.5 }
const HALO = mapLayers.haloWidth
/** Punta de flecha que se repite a lo largo de cada flujo: lo que mide de más que su línea y cada cuánto sale, en px. */
const ARROW = { icon: 'M4 2L22 12L4 22L9 12Z', extra: 9, spacing: 140 }
/** Lado del lienzo de los trazados de `icon`. */
const ICON_BOX = 24
const ICON_PIXEL_RATIO = 2
/** Margen para acertar en un elemento, en px: un dedo necesita más que un cursor. Burbujas y flujos solo lo tienen en el mar (D96). */
const HIT_MARGIN = { fine: 2, coarse: 12 }

const defaultSize = (layer: Layer) =>
  layer.kind !== 'points' ? DEFAULT_SIZE.line : layer.style.icon ? DEFAULT_SIZE.icon : DEFAULT_SIZE.circle

/** Tamaño en px: lineal entre los extremos y limitado a ellos; sin valor, el mínimo. */
export function sizeExpression({ property, domain, range }: NonNullable<LayerStyle['size']>): ExpressionSpecification {
  // Sin dominio es un flujo, que ya lleva calculada su fracción del mayor.
  if (!domain) return sizeExpression({ property: 'share' satisfies keyof FlowProperties, domain: [0, 1], range })
  return ['interpolate', ['linear'], ['number', ['get', property], domain[0]], domain[0], range[0], domain[1], range[1]]
}

/**
 * Oculta cada elemento por debajo de su zoom.
 * shortcut: los filtros ven el zoom entero de la tesela, así que un 2,5 entra en 3; con opacidad habría precisión, pero
 * los elementos ocultos seguirían cargándose y respondiendo al puntero.
 */
export function minzoomFilter({ property, steps }: NonNullable<LayerStyle['minzoom']>): ExpressionSpecification {
  const value = ['number', ['get', property], steps[0][0]]
  return ['>=', ['zoom'], ['step', value, steps[0][1], ...steps.flat()]] as unknown as ExpressionSpecification
}

/** Medidas del icono, en px: se dibuja al tamaño mayor y con un halo que en el menor aún mide `haloWidth`. */
export function iconMetrics(style: LayerStyle): { size: number; halo: number } {
  const range = style.size?.range ?? [DEFAULT_SIZE.icon, DEFAULT_SIZE.icon]
  const size = Math.max(...range)
  return { size, halo: (HALO * size) / Math.min(...range) }
}

/** Imagen de una capa: su icono o, en los flujos, la flecha, más ancha que la línea en todos los tamaños. */
export function imageStyle({ kind, style }: Layer): LayerStyle | null {
  if (kind !== 'flows') return kind === 'points' && style.icon ? style : null
  const wider = (px: number) => px + ARROW.extra
  const size = style.size ?? { property: 'value', range: [DEFAULT_SIZE.line, DEFAULT_SIZE.line] }
  return { color: style.color, icon: ARROW.icon, size: { ...size, range: [wider(size.range[0]), wider(size.range[1])] } }
}

/** Capas de MapLibre de una capa superpuesta, de abajo arriba. Su icono es la imagen `source`. */
export function overlayLayers(layer: MountedLayer, theme: ThemeName, source: string): LayerSpecification[] {
  if (isBubbles(layer)) {
    const { bubbleFill, bubbleOpacity, layerHalo } = mapColors(theme)
    const stroke = mapLayers.bubbleStrokeWidth
    return [
      {
        id: source,
        type: 'circle',
        source,
        paint: {
          // Sin dato, un radio que anula el borde: no se dibuja nada y basta un valor por país en cada fotograma.
          'circle-radius': ['/', ['number', ['feature-state', DIAMETER], -2 * stroke], 2],
          'circle-color': bubbleFill,
          'circle-opacity': bubbleOpacity,
          'circle-stroke-color': layerHalo,
          'circle-stroke-width': stroke,
          'circle-pitch-scale': 'viewport',
        },
      },
    ]
  }
  const { style } = layer
  const size = style.size ? sizeExpression(style.size) : defaultSize(layer)
  const color = layerColor(theme, style.color)
  const halo = mapColors(theme).layerHalo
  const base = {
    id: source,
    source,
    ...(layer.data.type === 'pmtiles' && { 'source-layer': layer.data.sourceLayer }),
    ...(style.minzoom && { filter: minzoomFilter(style.minzoom) }),
  }
  // Los elementos grandes se pintan antes para no tapar a los pequeños.
  const order = style.size && (['-', size] as ExpressionSpecification)
  if (layer.kind !== 'points') {
    const layout = { 'line-cap': 'round', 'line-join': 'round', ...(order && { 'line-sort-key': order }) } as const
    const arrow = imageStyle(layer)
    return [
      { ...base, id: `${source}-halo`, type: 'line', layout, paint: { 'line-color': halo, 'line-width': ['+', size, 2 * HALO] } },
      { ...base, type: 'line', layout, paint: { 'line-color': color, 'line-width': size } },
      ...(arrow?.size
        ? [{
            ...base,
            id: `${source}-arrow`,
            type: 'symbol' as const,
            layout: {
              'symbol-placement': 'line' as const,
              'symbol-spacing': ARROW.spacing,
              'icon-image': source,
              'icon-size': ['/', sizeExpression(arrow.size), iconMetrics(arrow).size] as ExpressionSpecification,
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
            },
          }]
        : []),
    ]
  }
  if (style.icon)
    return [
      {
        ...base,
        type: 'symbol',
        layout: {
          'icon-image': source,
          'icon-size': ['/', size, iconMetrics(style).size],
          // Pegados a la esfera para no asomar por el borde del globo (D83).
          'icon-pitch-alignment': 'map',
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          ...(order && { 'symbol-sort-key': order }),
        },
      },
    ]
  return [
    {
      ...base,
      type: 'circle',
      ...(order && { layout: { 'circle-sort-key': order } }),
      paint: {
        'circle-radius': ['/', size, 2],
        'circle-color': color,
        'circle-stroke-color': halo,
        'circle-stroke-width': HALO,
        // De cara a la pantalla y siempre del mismo tamaño: tumbados, junto al borde del globo se quedaban en una raya sin
        // halo. Los de la cara oculta no se ven (D83).
        'circle-pitch-scale': 'viewport',
      },
    },
  ]
}

/** Dibuja el icono de una capa, de `size` px de lado desde el origen, con su halo por fuera. */
export function paintIcon(ctx: CanvasRenderingContext2D, { icon, color }: LayerStyle, theme: ThemeName, size: number, halo: number): void {
  const path = new Path2D(icon)
  ctx.scale(size / ICON_BOX, size / ICON_BOX)
  ctx.lineJoin = 'round'
  ctx.lineWidth = (2 * halo * ICON_BOX) / size
  ctx.strokeStyle = mapColors(theme).layerHalo
  ctx.stroke(path)
  ctx.fillStyle = layerColor(theme, color)
  ctx.fill(path)
}

function iconImage(style: LayerStyle, theme: ThemeName): ImageData {
  const { size, halo } = iconMetrics(style)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = Math.ceil((size + 2 * halo) * ICON_PIXEL_RATIO)
  const ctx = canvas.getContext('2d')!
  ctx.scale(ICON_PIXEL_RATIO, ICON_PIXEL_RATIO)
  ctx.translate(halo, halo)
  paintIcon(ctx, style, theme, size, halo)
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

/**
 * MapLibre también devuelve los puntos que quedan justo tras el horizonte del globo. De esos, el píxel en el que caen es
 * el de otro sitio de la cara visible; se deja un grado de margen, porque en el borde `unproject` pierde precisión.
 */
function onVisibleSide(map: MaplibreMap, coordinates: GeoJSON.Position): boolean {
  const [lng, lat] = coordinates
  const front = map.unproject(map.project([lng, lat]))
  return front.distanceTo(new LngLat(lng, lat)) < 111_000
}

async function fetchLive(url: string, request: AbortController): Promise<GeoJSON.FeatureCollection> {
  const timeout = setTimeout(() => request.abort(), LIVE.timeout)
  try {
    const r = await fetch(url, { signal: request.signal })
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`)
    const data = (await r.json()) as GeoJSON.FeatureCollection
    if (!Array.isArray(data?.features)) throw new Error(`${url}: no es una FeatureCollection`)
    return data
  } finally {
    clearTimeout(timeout)
  }
}

interface Entry {
  layer: MountedLayer
  /** Dirección de la variante efectiva; solo en las `live`. */
  url?: string
  request?: AbortController
  /** En las `live`: cuándo toca la próxima descarga (falta mientras hay una en curso), su temporizador y los fallos seguidos. */
  due?: number
  timer?: ReturnType<typeof setTimeout>
  failures?: number
  /** Falta hasta que llega la descarga; las de PMTiles no la necesitan. */
  data?: GeoJSON.FeatureCollection
  /** Lo mismo que `data`, en las burbujas; `drawn` es lo que hay ahora en el mapa. */
  bubbles?: Bubbles
  /** En los flujos, de dónde sale `data` según el país elegido. */
  flows?: Awaited<ReturnType<typeof loadFlows>>
  drawn?: { year: number; diameters: Map<string, number> }
}

/**
 * Capas activas que se pintan aquí, en orden de activación; las burbujas del indicador principal, debajo de todas. Con los
 * países en 3D, ninguna: quedarían a ras de suelo, bajo ellos.
 */
function activeEntries(): Entry[] {
  if (isExtruded(useAppStore.getState())) return []
  const { catalog, indicatorId, layers, overlays, overlayVariants } = useAppStore.getState()
  const ids = indicatorId ? [indicatorId, ...overlays] : overlays
  return ids.flatMap((id): Entry[] => {
    const meta = catalog?.indicators.find((i) => i.id === id)
    if (meta) return meta.layer === 'bubbles' ? [{ layer: meta }] : []
    const layer = layers?.find((l) => l.id === id)
    if (!layer) return []
    const { data } = layer
    if (data.type !== 'live') return [{ layer }]
    const variant = overlayVariants[id] ?? data.defaultVariant
    return [{ layer, url: data.variants.find((v) => v.id === variant)?.url }]
  })
}

/**
 * Año de unas burbujas: el que se ve en el mapa (el del store hasta que se pinta) o, sin indicador principal, su último.
 * Fuera de los suyos se queda en el del extremo, para no redibujar lo mismo.
 */
function bubbleYear({ years, latestYear }: IndicatorMeta): number {
  const year = shownYear.getState().year ?? useAppStore.getState().year ?? latestYear
  return Math.min(Math.max(year, years[0]), years[1])
}

/**
 * Conecta las capas superpuestas al store: descarga, monta y retira las de `overlays`, y las repone si un cambio de tema
 * se las lleva. Publica el elemento señalado y el elegido en `useOverlayStore`; con uno bajo el puntero hace
 * `preventDefault()` del evento del mapa, así que debe conectarse antes que la coropleta y la selección de país. Marca
 * `data-overlays="<id>:<elementos>,…"` en `el` con el mapa en reposo (e2e; en globo, sin contar todos los del borde). Devuelve cómo desconectarlo.
 */
export function attachOverlays(map: MaplibreMap, el: HTMLElement): () => void {
  // En orden de activación.
  let entries: Entry[] = []
  const sourceId = (entry: Entry) => overlaySource(entry.layer.id)
  const layerIds = (entry: Entry) => {
    const id = sourceId(entry)
    if (isBubbles(entry.layer) || entry.layer.kind === 'points') return [id]
    return [`${id}-halo`, id, ...(entry.layer.kind === 'flows' ? [`${id}-arrow`] : [])]
  }
  const isMounted = (entry: Entry) => !!map.getLayer(sourceId(entry))
  // `Style._loaded` es API interna de MapLibre: revisarla al subir de versión.
  const ready = () => !!map.style?._loaded

  /** Lleva las burbujas al año que toca, escribiendo solo los países que cambian. */
  const draw = (entry: Entry) => {
    const { layer, bubbles, drawn } = entry
    if (!isBubbles(layer) || !bubbles || !ready() || !isMounted(entry)) return
    const year = bubbleYear(layer)
    if (year === drawn?.year) return
    const source = sourceId(entry)
    // Con el año entero más cercano cambia el orden: una sola vez por paso, no en cada fotograma.
    if (drawn && Math.round(year) !== Math.round(drawn.year)) map.getSource<GeoJSONSource>(source)!.setData(bubbles.points(Math.round(year)))
    const diameters = bubbles.diameters(year)
    for (const id of drawn?.diameters.keys() ?? []) if (!diameters.has(id)) map.removeFeatureState({ source, id }, DIAMETER)
    for (const [id, d] of diameters) if (drawn?.diameters.get(id) !== d) map.setFeatureState({ source, id }, { [DIAMETER]: d })
    entry.drawn = { year, diameters }
  }

  /** Los flujos del país elegido o, sin ninguno, los mayores del mundo. */
  const drawFlows = (entry: Entry) => {
    if (!entry.flows) return
    const { id } = entry.layer
    const data = entry.flows(useAppStore.getState().selectedCountry)
    entry.data = data
    useOverlayStore.setState((s) => ({ flowMax: { ...s.flowMax, [id]: data.features[0]?.properties.value ?? 0 } }))
    if (useOverlayStore.getState().hovered?.layer === id) hover(null)
    if (ready() && isMounted(entry)) map.getSource<GeoJSONSource>(sourceId(entry))?.setData(entry.data)
  }

  const mount = (entry: Entry, before: string | undefined) => {
    const id = sourceId(entry)
    const { layer } = entry
    const { theme } = useAppStore.getState()
    if (isBubbles(layer)) {
      // Una sola tesela: una única llamada de dibujo y el orden de tamaños vale para todo el mapa.
      // shortcut: a z0 el punto se redondea a ≈ 5 km (2 px a z6, el mayor zoom de encuadre); subir `maxzoom` si se nota más cerca.
      if (!map.getSource(id))
        map.addSource(id, { type: 'geojson', data: entry.bubbles!.points(Math.round(bubbleYear(layer))), promoteId: 'a3', maxzoom: 0 })
      for (const spec of overlayLayers(layer, theme, id)) map.addLayer(spec, before)
      entry.drawn = undefined
      draw(entry)
      return
    }
    const image = imageStyle(layer)
    if (image) {
      // La del tema anterior puede seguir ahí.
      if (map.hasImage(id)) map.removeImage(id)
      map.addImage(id, iconImage(image, theme), { pixelRatio: ICON_PIXEL_RATIO })
    }
    if (!map.getSource(id))
      map.addSource(
        id,
        layer.data.type === 'pmtiles'
          ? { type: 'vector', url: preloadPmtiles(`data/${layer.data.file}`) }
          : // Sin simplificar, los arcos no hacen esquinas de lejos.
            { type: 'geojson', data: entry.data!, ...(layer.kind === 'flows' && { tolerance: 0 }) },
      )
    for (const spec of overlayLayers(layer, theme, id)) map.addLayer(spec, before)
  }

  // `addImage` lanza `styledata` en el acto: sin esto, `sync` se llamaría a sí misma a medio montar.
  let syncing = false
  /** Monta las que ya tienen datos y faltan en el mapa; con `reorder`, recoloca también las que ya están. */
  const sync = (reorder = false) => {
    if (syncing || !ready() || !entries.length) return
    syncing = true
    try {
      // Encima de las fronteras y del contorno del país elegido, y debajo de las etiquetas de lugares.
      const order = map.getLayersOrder()
      let before = order
        .slice(order.indexOf('countries-selected') + 1)
        .find((id) => !id.startsWith(PREFIX) && map.getLayer(id)?.type === 'symbol')
      for (const entry of [...entries].reverse()) {
        if (!entry.data && !entry.bubbles && (isBubbles(entry.layer) || entry.layer.data.type !== 'pmtiles')) continue
        if (!isMounted(entry)) mount(entry, before)
        else if (reorder) for (const id of layerIds(entry)) map.moveLayer(id, before)
        before = layerIds(entry)[0]
      }
    } finally {
      syncing = false
    }
  }

  /** Las `live` vuelven solas; el resto saca el aviso con «Reintentar» (D73). */
  const setFailed = ({ layer }: Entry, failed: boolean) => {
    const { id } = layer
    useOverlayStore.setState((s) => {
      if (s.failed.includes(id) === failed) return s
      return { failed: failed ? [...s.failed, id] : s.failed.filter((f) => f !== id) }
    })
    if (!isBubbles(layer) && layer.data.type === 'live') return
    const { reportLoadError, resolveLoadError } = useAppStore.getState()
    ;(failed ? reportLoadError : resolveLoadError)(`overlay:${id}`)
  }

  const setLive = ({ layer: { id } }: Entry, shown?: { features: GeoJSON.Feature[]; updated: number }) =>
    useOverlayStore.setState((s) => ({ live: { ...s.live, [id]: shown } }))

  /** Pone el único temporizador de una capa `live` para su `due`; con la pestaña oculta, espera a que vuelva. */
  const schedule = (entry: Entry) => {
    clearTimeout(entry.timer)
    if (entry.due === undefined || document.hidden) return
    entry.timer = setTimeout(() => void load(entry), Math.max(0, entry.due - Date.now()))
  }

  const loadLive = async (entry: Entry, url: string, refresh: number) => {
    clearTimeout(entry.timer)
    entry.due = undefined
    const request = (entry.request = new AbortController())
    // Mientras llegaba se quitó la capa, cambió la variante o se pidió otra vez.
    const stale = () => entry.request !== request
    let wait = refresh
    try {
      const next = await fetchLive(url, request)
      if (stale()) return
      entry.data = next
      entry.failures = 0
      setFailed(entry, false)
      setLive(entry, { features: next.features, updated: Date.now() })
      if (ready() && isMounted(entry)) map.getSource<GeoJSONSource>(sourceId(entry))?.setData(next)
      else sync()
    } catch (error) {
      if (stale()) return
      console.error(error)
      const failures = (entry.failures = (entry.failures ?? 0) + 1)
      wait = Math.min(refresh, failures === 1 ? LIVE.quickRetry : LIVE.backoff * 2 ** (failures - 2))
      // Lo que ya se ve aguanta un corte breve; después se oculta para no pasar por reciente.
      if (!entry.data || failures > 1) {
        entry.data = undefined
        // Antes de quitarla: urlSync distingue así una ficha cerrada por el fallo de la que cierra el usuario.
        setFailed(entry, true)
        unmount(entry)
      }
    }
    entry.due = Date.now() + wait
    schedule(entry)
  }

  const load = async (entry: Entry) => {
    const { layer } = entry
    const data = isBubbles(layer) ? null : layer.data
    if (data?.type === 'pmtiles') return
    entry.request?.abort()
    if (data?.type === 'live') return loadLive(entry, entry.url!, data.refreshSeconds * 1000)
    const { signal } = (entry.request = new AbortController())
    try {
      if (isBubbles(layer)) {
        const bubbles = await loadBubbles(layer)
        if (signal.aborted) return
        entry.bubbles = bubbles
      } else if (data?.type === 'flows') {
        const flows = await loadFlows(data.file)
        if (signal.aborted) return
        entry.flows = flows
        drawFlows(entry)
      } else if (data) {
        const next = await loadData<GeoJSON.FeatureCollection>(data.file)
        if (signal.aborted) return
        entry.data = next
      }
      setFailed(entry, false)
      sync()
    } catch (error) {
      if (signal.aborted) return
      console.error(error)
      setFailed(entry, true)
    }
  }

  /** Quita del mapa lo que haya de la capa, y con ello su elemento señalado o elegido. */
  const unmount = (entry: Entry) => {
    const { id } = entry.layer
    if (entry.url) setLive(entry)
    const { hovered, selected } = useOverlayStore.getState()
    if (hovered?.layer === id) hover(null)
    if (selected?.layer === id) useOverlayStore.setState({ selected: null })
    if (entry.flows) useOverlayStore.setState((s) => ({ flowMax: { ...s.flowMax, [id]: undefined } }))
    if (!map.style) return
    const source = sourceId(entry)
    for (const l of layerIds(entry)) if (map.getLayer(l)) map.removeLayer(l)
    if (map.getSource(source)) map.removeSource(source)
    if (map.hasImage(source)) map.removeImage(source)
  }

  const remove = (entry: Entry) => {
    entry.request?.abort()
    entry.request = undefined
    clearTimeout(entry.timer)
    setFailed(entry, false)
    unmount(entry)
  }

  const update = () => {
    const previous = entries
    entries = activeEntries().map((next) => previous.find((e) => e.layer === next.layer && e.url === next.url) ?? next)
    // Una variante nueva retira la anterior: sus puntos no deben verse bajo el nombre de otra.
    for (const entry of previous) if (!entries.includes(entry)) remove(entry)
    sync(true)
    for (const entry of entries) if (!previous.includes(entry)) void load(entry)
    if (!entries.length) delete el.dataset.overlays
  }

  const canvas = map.getCanvas()
  const hover = (hovered: OverlayFeature | null) => {
    canvas.classList.toggle('map__canvas--hit', !!hovered)
    if (!sameFeature(hovered, useOverlayStore.getState().hovered)) useOverlayStore.setState({ hovered })
  }

  const isFlows = ({ layer }: Entry) => !isBubbles(layer) && layer.kind === 'flows'
  /** Capas en las que se acierta: de los flujos cuenta todo lo que se ve, también el halo y las flechas. */
  const hitLayers = (entry: Entry) => (isFlows(entry) ? layerIds(entry) : [sourceId(entry)])

  /**
   * Elemento de más arriba en ese punto o, si no hay, a menos de `HIT_MARGIN`; fuera del disco del globo, ninguno. Solo
   * mira las burbujas (`bubbles`) o solo el resto; a las burbujas y a los flujos el margen les vale en el mar, no sobre un país.
   */
  const find = (e: MapMouseEvent, bubbles: boolean) => {
    if (!ready()) return
    const candidates = entries.filter((entry) => isBubbles(entry.layer) === bubbles && isMounted(entry))
    if (!candidates.length || !onMapSurface(map, e.point)) return
    const { x, y } = e.point
    const m = globalThis.matchMedia?.('(pointer: coarse)').matches ? HIT_MARGIN.coarse : HIT_MARGIN.fine
    const top = (at: Parameters<typeof map.queryRenderedFeatures>[0], among: Entry[]) =>
      among.length ? map
        .queryRenderedFeatures(at, { layers: among.flatMap(hitLayers) })
        .find((f) => (!bubbles || DIAMETER in f.state) && (f.geometry.type !== 'Point' || onVisibleSide(map, f.geometry.coordinates))) : undefined
    const direct = top(e.point, candidates)
    if (direct) return direct
    const onLand = countryAt(map, e.point)
    return top([[x - m, y - m], [x + m, y + m]], candidates.filter((entry) => !onLand || !(bubbles || isFlows(entry))))
  }

  const hit = (e: MapMouseEvent): OverlayFeature | null => {
    const f = find(e, false)
    if (!f) return null
    const entry = entries.find((x) => layerIds(x).includes(f.layer.id))!
    return { layer: entry.layer.id, properties: f.properties, ...(isFlows(entry) && { flow: true as const }) }
  }

  /** País de la burbuja que hay en ese punto: equivale a él, y cualquier elemento de otra capa manda sobre ella. */
  const bubbleAt = (e: MapMouseEvent) => find(e, true)?.properties.a3 as string | undefined

  const onMove = (e: MapMouseEvent) => {
    const feature = hit(e)
    const country = feature ? undefined : bubbleAt(e)
    hover(feature)
    if (!feature && !country) return
    e.preventDefault()
    canvas.classList.add('map__canvas--hit')
    hoverCountry(country ?? null)
  }
  const onOut = () => hover(null)
  const onClick = (e: MapMouseEvent) => {
    const selected = hit(e)
    const country = selected ? undefined : bubbleAt(e)
    if (selected || country) e.preventDefault()
    // Si debajo hay otro país, la ficha del elemento la cierra App al elegirlo: cerrarla ya dejaría una entrada de más en el historial.
    const next = selected ? null : (country ?? countryAt(map, e.point))
    const replaced = !!next && next !== useAppStore.getState().selectedCountry
    if (!replaced && !sameFeature(selected, useOverlayStore.getState().selected)) useOverlayStore.setState({ selected })
    if (country) useAppStore.getState().setSelectedCountry(country)
  }
  const onStyle = () => sync()
  const onIdle = () => {
    const mounted = ready() ? entries.filter(isMounted) : []
    if (!mounted.length) delete el.dataset.overlays
    else
      el.dataset.overlays = mounted
        .map((entry) => {
          const features = map.queryRenderedFeatures({ layers: [sourceId(entry)] })
          return `${entry.layer.id}:${features.filter((f) => !isBubbles(entry.layer) || DIAMETER in f.state).length}`
        })
        .join(',')
  }

  map.on('styledata', onStyle)
  map.on('mousemove', onMove)
  map.on('mouseout', onOut)
  map.on('click', onClick)
  map.on('idle', onIdle)
  const unsubscribe = useAppStore.subscribe((s, prev) => {
    if (
      s.overlays !== prev.overlays || s.overlayVariants !== prev.overlayVariants || s.layers !== prev.layers ||
      s.catalog !== prev.catalog || s.indicatorId !== prev.indicatorId || s.extrusion !== prev.extrusion
    )
      update()
    if (s.year !== prev.year) entries.forEach(draw)
    if (s.selectedCountry !== prev.selectedCountry) entries.forEach(drawFlows)
    // «Reintentar» (`loadAttempt`) vuelve a pedir lo que falló.
    if (s.loadAttempt !== prev.loadAttempt) {
      const { failed } = useOverlayStore.getState()
      for (const entry of entries) if (failed.includes(entry.layer.id)) void load(entry)
    }
  })
  const unsubscribeYear = shownYear.subscribe(() => entries.forEach(draw))
  // Oculta, para los temporizadores; a la vista, los repone: lo que ya tocaba se pide en el acto.
  const onVisibility = () => entries.forEach(schedule)
  const onOnline = () => {
    for (const entry of entries) {
      if (!entry.failures) continue
      entry.due = Date.now()
      schedule(entry)
    }
  }
  document.addEventListener('visibilitychange', onVisibility)
  addEventListener('online', onOnline)
  useOverlayStore.setState({ live: {} })
  update()
  return () => {
    unsubscribe()
    unsubscribeYear()
    document.removeEventListener('visibilitychange', onVisibility)
    removeEventListener('online', onOnline)
    map.off('styledata', onStyle)
    map.off('mousemove', onMove)
    map.off('mouseout', onOut)
    map.off('click', onClick)
    map.off('idle', onIdle)
    entries.forEach(remove)
    entries = []
    canvas.classList.remove('map__canvas--hit')
    delete el.dataset.overlays
    useOverlayStore.setState(EMPTY)
  }
}
