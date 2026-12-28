// Movimientos de un paso para los botones del mapa (MapControls): lo mismo que los gestos, sin arrastrar ni dos dedos.
import { LngLat, type Map as MaplibreMap } from 'maplibre-gl'
import { create } from 'zustand'
import { shared } from '../theme/tokens'
import { getActiveMap } from './globe'
import { useAppStore } from '../state/store'

export type Move =
  | 'zoomIn' | 'zoomOut' | 'up' | 'down' | 'left' | 'right' | 'rotateLeft' | 'rotateRight' | 'tiltMore' | 'tiltLess' | 'north'

const ZOOM_STEP = 1
const ROTATE_STEP = 30
const TILT_STEP = 15

interface MovesState {
  /** Hay un mapa que mover. */
  ready: boolean
  /** El globo da la vuelta de entrada. */
  spinning: boolean
  /** Movimientos que ahora no harían nada, separados por espacios (texto: así solo avisa si cambian). */
  blocked: string
}
export const useMovesStore = create<MovesState>()(() => ({ ready: false, spinning: false, blocked: '' }))

/**
 * Centro tras desplazar la vista `right` y `up` px, en el globo o en plano (`flat`), que en el centro tienen los mismos
 * píxeles por grado. Al este, 90° como mucho: cerca de los polos un paso daría la vuelta al mundo.
 */
export function panCenter([lng, lat]: [number, number], zoom: number, bearing: number, right: number, up: number, flat: boolean): [number, number] {
  const rad = Math.PI / 180
  const degrees = 360 / (512 * 2 ** zoom)
  const [cos, sin] = [Math.cos(bearing * rad), Math.sin(bearing * rad)]
  const east = (right * cos + up * sin) * degrees
  const north = (up * cos - right * sin) * degrees
  // En plano, los grados de latitud se estiran hacia los polos (Mercator).
  const to = flat ? Math.atan(Math.sinh(Math.asinh(Math.tan(lat * rad)) + north * rad)) / rad : lat + north * Math.cos(lat * rad)
  return [lng + Math.max(-90, Math.min(90, east)), Math.max(-85, Math.min(85, to))]
}

/** Px de un paso: un tercio de la vista, o del disco si el globo no la llena. */
function panStep({ center: [, lat], zoom }: Camera, size: number, flat: boolean): number {
  if (flat) return size / 3
  const radius = (512 * 2 ** zoom) / (2 * Math.PI * Math.cos((lat * Math.PI) / 180))
  return Math.min(size, 2 * radius) / 3
}

const PAN: Partial<Record<Move, [number, number]>> = { up: [0, 1], down: [0, -1], left: [-1, 0], right: [1, 0] }

/** Centro y zoom con los que se quedaría MapLibre: en plano, el mundo llena siempre la ventana. API interna. */
const constrain = (map: MaplibreMap, center: [number, number], zoom: number) =>
  map._camera.transform.applyConstrain(new LngLat(...center), zoom)

/** Zoom tras `step` niveles. Al alejar no baja de 0, el mínimo de la URL (con la rueda sí se puede). */
const zoomBy = (map: MaplibreMap, center: [number, number], zoom: number, step: number) =>
  constrain(map, center, step < 0 ? Math.max(Math.min(zoom, 0), zoom + step) : zoom + step).zoom

interface Camera {
  center: [number, number]
  zoom: number
  bearing: number
  pitch: number
}
/** Adónde va el paso en marcha: el siguiente parte de ahí y no de la cámara a medio camino. */
let pending: Camera | null = null

/** Da un paso. `event` lo marca como gesto del usuario: manda sobre un vuelo o una inclinación en marcha. */
export function moveMap(move: Move, event: Event): void {
  const map = getActiveMap()
  if (!map) return
  useAppStore.getState().markInteraction()
  const { lng, lat } = map.getCenter()
  const from = pending ?? { center: [lng, lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() }
  const to = { ...from }
  const pan = PAN[move]
  if (pan) {
    const flat = useAppStore.getState().projection === 'mercator'
    const { clientWidth, clientHeight } = map.getContainer()
    const [right, up] = [pan[0] * panStep(from, clientWidth, flat), pan[1] * panStep(from, clientHeight, flat)]
    const center = panCenter(from.center, from.zoom, from.bearing, right, up, flat)
    // Mientras se ve curvo, el tamaño del globo depende de la latitud: el zoom lo compensa, como hace MapLibre.
    const cos = (deg: number) => Math.cos((deg * Math.PI) / 180)
    const curved = (map.style.projection?.transitionState ?? 0) > 0
    const allowed = constrain(map, center, from.zoom + (curved ? Math.log2(cos(center[1]) / cos(from.center[1])) : 0))
    to.center = [allowed.center.lng, allowed.center.lat]
    to.zoom = allowed.zoom
  } else if (move === 'zoomIn' || move === 'zoomOut') to.zoom = zoomBy(map, from.center, from.zoom, move === 'zoomIn' ? ZOOM_STEP : -ZOOM_STEP)
  else if (move === 'tiltMore' || move === 'tiltLess')
    to.pitch = Math.max(0, Math.min(map.getMaxPitch(), from.pitch + (move === 'tiltMore' ? TILT_STEP : -TILT_STEP)))
  // Como el icono: a la izquierda, el mapa gira en sentido antihorario.
  else to.bearing = move === 'north' ? 0 : from.bearing + (move === 'rotateLeft' ? ROTATE_STEP : -ROTATE_STEP)
  // Con `prefers-reduced-motion`, MapLibre salta sin animar. Al empezar corta el paso anterior, que olvida `pending`.
  map.easeTo({ ...to, duration: parseInt(shared.motion.base, 10) }, { originalEvent: event })
  if (!map.isMoving()) return
  pending = to
  map.once('moveend', () => {
    pending = null
  })
}

/** Mantiene `ready` y `blocked` con la cámara del mapa. Devuelve la función que lo desconecta. */
export function attachMoves(map: MaplibreMap): () => void {
  const update = () => {
    const zoom = map.getZoom()
    const { lng, lat } = map.getCenter()
    const center: [number, number] = [lng, lat]
    const blocked = [
      zoomBy(map, center, zoom, ZOOM_STEP) - zoom < 0.01 && 'zoomIn',
      zoom - zoomBy(map, center, zoom, -ZOOM_STEP) < 0.01 && 'zoomOut',
      map.getMaxPitch() - map.getPitch() < 0.1 && 'tiltMore',
      map.getPitch() < 0.1 && 'tiltLess',
      Math.abs(map.getBearing()) < 0.1 && 'north',
    ].filter(Boolean).join(' ')
    if (blocked !== useMovesStore.getState().blocked) useMovesStore.setState({ blocked })
  }
  update()
  useMovesStore.setState({ ready: true })
  // `idle`: cambiar de proyección o de tamaño cambia el zoom mínimo sin mover siempre la cámara.
  map.on('moveend', update)
  map.on('idle', update)
  return () => {
    map.off('moveend', update)
    map.off('idle', update)
    useMovesStore.setState({ ready: false })
  }
}
