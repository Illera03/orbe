// Capas superpuestas de puntos y líneas: se montan solo con lo que dice `data/layers.json` (D83, D87), sin nada propio
// de ninguna. Los `flows` y los indicadores `bubbles` de `overlays` se ignoran aquí.
import { LngLat, type GeoJSONSource, type Map as MaplibreMap, type MapMouseEvent } from 'maplibre-gl'
import type { ExpressionSpecification, LayerSpecification } from 'maplibre-gl'
import { create } from 'zustand'
import { loadData, type Layer, type LayerStyle } from '../state/data'
import { useAppStore } from '../state/store'
import { mapColors } from '../theme/map'
import { layerColor, mapLayers, type ThemeName } from '../theme/tokens'
import { onMapSurface } from './choropleth'
import { preloadPmtiles } from './pmtiles'

type FeatureLayer = Extract<Layer, { kind: 'points' | 'lines' }>

/** Elemento de una capa bajo el cursor o elegido con clic o toque. */
export interface OverlayFeature {
  /** `id` de la capa en `layers.json`. */
  layer: string
  properties: Record<string, unknown>
  /** El punto o, en una línea, el sitio señalado. */
  lngLat: [number, number]
  /** Posición del puntero en el lienzo, en px. */
  point: { x: number; y: number }
}

interface OverlayState {
  hovered: OverlayFeature | null
  /** Se quita al pulsar fuera, al retirar su capa o con `useOverlayStore.setState({ selected: null })`. */
  selected: OverlayFeature | null
  /** Capas `geojson` y `live` activas cuya última descarga falló; las de PMTiles las reintenta MapLibre por tesela. */
  failed: string[]
}

const EMPTY: OverlayState = { hovered: null, selected: null, failed: [] }
export const useOverlayStore = create<OverlayState>()(() => EMPTY)

let reload: ((id: string) => Promise<void>) | null = null

/**
 * Vuelve a descargar una capa `geojson` o `live` activa, sin quitar del mapa lo que haya. Nunca rechaza: si falla, el
 * id queda en `failed` y se conservan los datos anteriores.
 */
export const reloadOverlay = (id: string): Promise<void> => reload?.(id) ?? Promise.resolve()

const PREFIX = 'overlay-'
// Diámetro de punto, lado de icono y grosor de línea, en px, de las capas sin `size`.
const DEFAULT_SIZE = { circle: 8, icon: 18, line: 1.5 }
const HALO = mapLayers.haloWidth
/** Lado del lienzo de los trazados de `icon`. */
const ICON_BOX = 24
const ICON_PIXEL_RATIO = 2
/** Margen para acertar en un elemento, en px: un dedo necesita más que un cursor. */
const HIT_MARGIN = { fine: 2, coarse: 12 }

const defaultSize = (layer: FeatureLayer) =>
  layer.kind === 'lines' ? DEFAULT_SIZE.line : layer.style.icon ? DEFAULT_SIZE.icon : DEFAULT_SIZE.circle

/** Tamaño en px: lineal entre los extremos y limitado a ellos; sin valor, el mínimo. */
export function sizeExpression(size: NonNullable<LayerStyle['size']>): ExpressionSpecification {
  const { property, domain, range } = size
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

/** Capas de MapLibre de una capa superpuesta, de abajo arriba. Su icono es la imagen `source`. */
export function overlayLayers(layer: FeatureLayer, theme: ThemeName, source: string): LayerSpecification[] {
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
  if (layer.kind === 'lines') {
    const layout = { 'line-cap': 'round', 'line-join': 'round', ...(order && { 'line-sort-key': order }) } as const
    return [
      { ...base, id: `${source}-halo`, type: 'line', layout, paint: { 'line-color': halo, 'line-width': ['+', size, 2 * HALO] } },
      { ...base, type: 'line', layout, paint: { 'line-color': color, 'line-width': size } },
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

function iconImage(style: LayerStyle, theme: ThemeName): ImageData {
  const { size, halo } = iconMetrics(style)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = Math.ceil((size + 2 * halo) * ICON_PIXEL_RATIO)
  const ctx = canvas.getContext('2d')!
  const path = new Path2D(style.icon)
  const scale = (size / ICON_BOX) * ICON_PIXEL_RATIO
  ctx.translate(halo * ICON_PIXEL_RATIO, halo * ICON_PIXEL_RATIO)
  ctx.scale(scale, scale)
  ctx.lineJoin = 'round'
  ctx.lineWidth = (2 * halo * ICON_BOX) / size
  ctx.strokeStyle = mapColors(theme).layerHalo
  ctx.stroke(path)
  ctx.fillStyle = layerColor(theme, style.color)
  ctx.fill(path)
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

async function fetchGeojson(url: string, signal: AbortSignal): Promise<GeoJSON.FeatureCollection> {
  const r = await fetch(url, { signal })
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`)
  const data = (await r.json()) as GeoJSON.FeatureCollection
  if (!Array.isArray(data?.features)) throw new Error(`${url}: no es una FeatureCollection`)
  return data
}

interface Entry {
  layer: FeatureLayer
  /** Dirección de la variante efectiva; solo en las `live`. */
  url?: string
  request?: AbortController
  /** Falta hasta que llega la descarga; las de PMTiles no la necesitan. */
  data?: GeoJSON.FeatureCollection
}

/** Capas activas que se pintan aquí, en orden de activación. */
function activeEntries(): Entry[] {
  const { layers, overlays, overlayVariants } = useAppStore.getState()
  return overlays.flatMap((id) => {
    const layer = layers?.find((l) => l.id === id)
    if (!layer || layer.kind === 'flows') return []
    const { data } = layer
    if (data.type !== 'live') return [{ layer }]
    const variant = overlayVariants[id] ?? data.defaultVariant
    return [{ layer, url: data.variants.find((v) => v.id === variant)?.url }]
  })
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
  const sourceId = (entry: Entry) => PREFIX + entry.layer.id
  const layerIds = (entry: Entry) =>
    entry.layer.kind === 'lines' ? [`${sourceId(entry)}-halo`, sourceId(entry)] : [sourceId(entry)]
  const isMounted = (entry: Entry) => !!map.getLayer(sourceId(entry))
  // `Style._loaded` es API interna de MapLibre: revisarla al subir de versión.
  const ready = () => !!map.style?._loaded

  const mount = (entry: Entry, before: string | undefined) => {
    const id = sourceId(entry)
    const { layer } = entry
    const { theme } = useAppStore.getState()
    if (layer.kind === 'points' && layer.style.icon) {
      // La del tema anterior puede seguir ahí.
      if (map.hasImage(id)) map.removeImage(id)
      map.addImage(id, iconImage(layer.style, theme), { pixelRatio: ICON_PIXEL_RATIO })
    }
    if (!map.getSource(id))
      map.addSource(
        id,
        layer.data.type === 'pmtiles'
          ? { type: 'vector', url: preloadPmtiles(`data/${layer.data.file}`) }
          : { type: 'geojson', data: entry.data! },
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
        if (!entry.data && entry.layer.data.type !== 'pmtiles') continue
        if (!isMounted(entry)) mount(entry, before)
        else if (reorder) for (const id of layerIds(entry)) map.moveLayer(id, before)
        before = layerIds(entry)[0]
      }
    } finally {
      syncing = false
    }
  }

  const setFailed = (id: string, failed: boolean) =>
    useOverlayStore.setState((s) => {
      if (s.failed.includes(id) === failed) return s
      return { failed: failed ? [...s.failed, id] : s.failed.filter((f) => f !== id) }
    })

  const load = async (entry: Entry) => {
    const { id, data } = entry.layer
    if (data.type === 'pmtiles') return
    entry.request?.abort()
    const { signal } = (entry.request = new AbortController())
    try {
      const next = await (data.type === 'live' ? fetchGeojson(entry.url!, signal) : loadData<GeoJSON.FeatureCollection>(data.file))
      // Mientras llegaba se quitó la capa, cambió la variante o se pidió otra vez.
      if (signal.aborted) return
      entry.data = next
      setFailed(id, false)
      if (ready() && isMounted(entry)) map.getSource<GeoJSONSource>(sourceId(entry))?.setData(next)
      else sync()
    } catch (error) {
      if (signal.aborted) return
      console.error(error)
      setFailed(id, true)
    }
  }

  const remove = (entry: Entry) => {
    entry.request?.abort()
    const { id } = entry.layer
    setFailed(id, false)
    const { hovered, selected } = useOverlayStore.getState()
    if (hovered?.layer === id) hover(null)
    if (selected?.layer === id) useOverlayStore.setState({ selected: null })
    if (!map.style) return
    const source = sourceId(entry)
    for (const l of layerIds(entry)) if (map.getLayer(l)) map.removeLayer(l)
    if (map.getSource(source)) map.removeSource(source)
    if (map.hasImage(source)) map.removeImage(source)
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
    if (hovered || useOverlayStore.getState().hovered) useOverlayStore.setState({ hovered })
  }

  /** Elemento de más arriba en ese punto o, si no hay, a menos de `HIT_MARGIN`; fuera del disco del globo, ninguno. */
  const hit = (e: MapMouseEvent): OverlayFeature | null => {
    if (!ready()) return null
    const layers = entries.filter(isMounted).map(sourceId)
    if (!layers.length || !onMapSurface(map, e.point)) return null
    const { x, y } = e.point
    const m = globalThis.matchMedia?.('(pointer: coarse)').matches ? HIT_MARGIN.coarse : HIT_MARGIN.fine
    const top = (at: Parameters<typeof map.queryRenderedFeatures>[0]) =>
      map.queryRenderedFeatures(at, { layers }).find((f) => f.geometry.type !== 'Point' || onVisibleSide(map, f.geometry.coordinates))
    const f = top(e.point) ?? top([[x - m, y - m], [x + m, y + m]])
    if (!f) return null
    const [lng, lat] = f.geometry.type === 'Point' ? f.geometry.coordinates : e.lngLat.toArray()
    return {
      layer: f.layer.id.slice(PREFIX.length),
      properties: f.properties,
      // En plano, la copia del mundo que se ha señalado.
      lngLat: [lng + 360 * Math.round((e.lngLat.lng - lng) / 360), lat],
      point: { x, y },
    }
  }

  const onMove = (e: MapMouseEvent) => {
    const feature = hit(e)
    if (feature) e.preventDefault()
    hover(feature)
  }
  const onOut = () => hover(null)
  const onClick = (e: MapMouseEvent) => {
    const selected = hit(e)
    if (selected) e.preventDefault()
    if (selected || useOverlayStore.getState().selected) useOverlayStore.setState({ selected })
  }
  const onStyle = () => sync()
  const onIdle = () => {
    const mounted = ready() ? entries.filter(isMounted) : []
    if (!mounted.length) delete el.dataset.overlays
    else
      el.dataset.overlays = mounted
        .map((entry) => `${entry.layer.id}:${map.queryRenderedFeatures({ layers: [sourceId(entry)] }).length}`)
        .join(',')
  }

  map.on('styledata', onStyle)
  map.on('mousemove', onMove)
  map.on('mouseout', onOut)
  map.on('click', onClick)
  map.on('idle', onIdle)
  const unsubscribe = useAppStore.subscribe((s, prev) => {
    if (s.overlays !== prev.overlays || s.overlayVariants !== prev.overlayVariants || s.layers !== prev.layers) update()
  })
  const reloadActive = async (id: string) => {
    const entry = entries.find((e) => e.layer.id === id)
    if (entry) await load(entry)
  }
  reload = reloadActive
  update()
  return () => {
    unsubscribe()
    map.off('styledata', onStyle)
    map.off('mousemove', onMove)
    map.off('mouseout', onOut)
    map.off('click', onClick)
    map.off('idle', onIdle)
    entries.forEach(remove)
    entries = []
    if (reload === reloadActive) reload = null
    canvas.classList.remove('map__canvas--hit')
    delete el.dataset.overlays
    useOverlayStore.setState(EMPTY)
  }
}
