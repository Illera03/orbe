// Movimientos de un paso para los botones del mapa (MapControls): lo mismo que los gestos, sin arrastrar ni dos dedos.
import type * as maplibregl from 'maplibre-gl'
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
function panStep(map: maplibregl.Map, size: number, flat: boolean): number {
  if (flat) return size / 3
  const radius = (512 * 2 ** map.getZoom()) / (2 * Math.PI * Math.cos((map.getCenter().lat * Math.PI) / 180))
  return Math.min(size, 2 * radius) / 3
}

const PAN: Partial<Record<Move, [number, number]>> = { up: [0, 1], down: [0, -1], left: [-1, 0], right: [1, 0] }

/** Zoom al que se quedaría MapLibre: en plano el mundo llena la ventana y no se aleja hasta `minZoom`. API interna. */
const allowedZoom = (map: maplibregl.Map, zoom: number) => map._camera.transform.applyConstrain(map.getCenter(), zoom).zoom

/** Da un paso. `event` lo marca como gesto del usuario: manda sobre un vuelo o una inclinación en marcha. */
export function moveMap(move: Move, event: Event): void {
  const map = getActiveMap()
  if (!map) return
  useAppStore.getState().markInteraction()
  const pan = PAN[move]
  const flat = useAppStore.getState().projection === 'mercator'
  const { clientWidth, clientHeight } = map.getContainer()
  const { lng, lat } = map.getCenter()
  const target: maplibregl.EaseToOptions = pan
    ? { center: panCenter([lng, lat], map.getZoom(), map.getBearing(), pan[0] * panStep(map, clientWidth, flat), pan[1] * panStep(map, clientHeight, flat), flat) }
    : move === 'zoomIn' || move === 'zoomOut'
      ? { zoom: allowedZoom(map, map.getZoom() + (move === 'zoomIn' ? ZOOM_STEP : -ZOOM_STEP)) }
      : move === 'tiltMore' || move === 'tiltLess'
        ? { pitch: Math.max(0, Math.min(map.getMaxPitch(), map.getPitch() + (move === 'tiltMore' ? TILT_STEP : -TILT_STEP))) }
        : // Como el icono: a la izquierda, el mapa gira en sentido antihorario.
          { bearing: move === 'north' ? 0 : map.getBearing() + (move === 'rotateLeft' ? ROTATE_STEP : -ROTATE_STEP) }
  // Con `prefers-reduced-motion`, MapLibre salta sin animar.
  map.easeTo({ ...target, duration: parseInt(shared.motion.base, 10) }, { originalEvent: event })
}

/** Mantiene `ready` y `blocked` con la cámara del mapa. Devuelve la función que lo desconecta. */
export function attachMoves(map: maplibregl.Map): () => void {
  const update = () => {
    const zoom = map.getZoom()
    const blocked = [
      allowedZoom(map, zoom + ZOOM_STEP) - zoom < 0.01 && 'zoomIn',
      zoom - allowedZoom(map, zoom - ZOOM_STEP) < 0.01 && 'zoomOut',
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
