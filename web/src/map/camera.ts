// Cámara <-> store: vuelo al país seleccionado, `camera` de la URL (atrás y adelante) y publicación al soltar.
import type * as maplibregl from 'maplibre-gl'
import { isExtruded, useAppStore } from '../state/store'
import { DEFAULTS, parseUrl, serializeUrl, type Camera } from '../state/url'
import { loadCountries } from '../ui/countryIndex'
import { prefersReducedMotion } from './createMap'
import { cameraMs, flyToBounds, getFlightPitch, setFlightPitch } from './globe'

/** Cámara del mapa con el redondeo de la URL (el mismo `serializeUrl`), o `null` si no cabe en sus límites. */
export function cameraOf(map: maplibregl.Map): Camera | null {
  const { lng, lat } = map.getCenter().wrap()
  const camera = { lon: lng, lat, zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() }
  return parseUrl(serializeUrl({ ...DEFAULTS, camera })).camera
}

export const jumpTo = (map: maplibregl.Map, c: Camera) =>
  map.jumpTo({ center: [c.lon, c.lat], zoom: c.zoom, bearing: c.bearing, pitch: c.pitch })

/**
 * Vuela al encuadre del país de `countries.json` (la misma descarga del buscador); sin el país, o si `wanted` dice que
 * ya no (el usuario movió el mapa mientras se descargaba), no hace nada.
 */
export async function flyToCountry(a3: string, wanted = () => true): Promise<void> {
  try {
    const bbox = (await loadCountries()).find((c) => c.a3 === a3)?.bbox
    // Mientras se descargaba pudo cambiar la selección.
    if (bbox && useAppStore.getState().selectedCountry === a3 && wanted()) flyToBounds(bbox)
  } catch (error) {
    // Sin encuadre el mapa se queda donde está; la selección sigue valiendo.
    console.error(error)
  }
}

/**
 * Conecta la cámara al store. Al cambiar `selectedCountry` vuela a su encuadre, salvo si en el mismo cambio llega
 * `camera` (atrás o adelante en el historial), que se aplica tal cual. Publica `camera` en cada `moveend` que no sea
 * la rotación de entrada (`isSpinning`) e ignora en el store la que acaba de publicar. `stopSpin` para la rotación
 * antes de volar. Devuelve la función que lo desconecta.
 */
export function attachCamera(map: maplibregl.Map, isSpinning: () => boolean, stopSpin: () => void): () => void {
  let published: Camera | null = null
  const onMoveEnd = () => {
    if (isSpinning()) return
    published = cameraOf(map)
    if (published) useAppStore.getState().setCamera(published)
  }
  map.on('moveend', onMoveEnd)
  const unsubscribe = useAppStore.subscribe((s, prev) => {
    const cameraChanged = s.camera !== prev.camera
    if (cameraChanged && s.camera && s.camera !== published) {
      stopSpin()
      jumpTo(map, s.camera)
    } else if (!cameraChanged && s.selectedCountry && s.selectedCountry !== prev.selectedCountry) {
      stopSpin()
      void flyToCountry(s.selectedCountry)
    }
  })
  return () => {
    unsubscribe()
    map.off('moveend', onMoveEnd)
  }
}

/** Inclinación, en grados, con la que se ven los países en 3D. */
export const TILT = 30

/**
 * Inclinación que toca al pasar a 3D o volver, o `null` si la cámara se queda como está: solo se inclina la que mira de
 * frente y solo se endereza la que sigue con `TILT`. Cualquier otra la ha puesto el usuario, salvo a mitad de una
 * inclinación nuestra (`tilting`).
 */
export const tiltFor = (extruded: boolean, pitch: number, tilting = false): number | null =>
  extruded ? (tilting || pitch < 1 ? TILT : null) : tilting || Math.abs(pitch - TILT) < 0.1 ? 0 : null

/**
 * Inclina la cámara al pasar a 3D y la endereza al volver, con `tiltFor`. Una cámara que llega en el mismo cambio (atrás
 * o adelante en el historial) o que ya había al cargar se respeta. Devuelve la función que lo desconecta.
 */
export function attachTilt(map: maplibregl.Map): () => void {
  const tilt = (ms: number) => {
    const pitch = tiltFor(isExtruded(useAppStore.getState()), map.getPitch(), getFlightPitch() !== null)
    const pending = pitch !== null && Math.abs(map.getPitch() - pitch) > 0.1
    setFlightPitch(pending ? pitch : null)
    if (!pending) return
    // Si hay un vuelo en marcha acaba antes, y si otro corta la inclinación la lleva él: al parar se comprueba que ha llegado.
    map.once('moveend', () => queueMicrotask(() => tilt(ms)))
    if (!map.isMoving()) map.easeTo({ pitch, duration: ms })
  }
  // Un gesto a mitad de la inclinación la deja donde está.
  const onMoveStart = (e: { originalEvent?: unknown }) => {
    if (e.originalEvent) setFlightPitch(null)
  }
  map.on('movestart', onMoveStart)
  const unsubscribe = useAppStore.subscribe((s, prev) => {
    if (isExtruded(s) === isExtruded(prev)) return
    if (s.camera && (!prev.catalog || s.camera !== prev.camera)) return setFlightPitch(null)
    // Al cargar, sin animación.
    const ms = prev.catalog && !prefersReducedMotion() ? cameraMs() : 0
    // Fuera de este aviso del store: sin animación publica la cámara en el acto, y la URL perdería su entrada en el historial.
    queueMicrotask(() => tilt(ms))
  })
  return () => {
    unsubscribe()
    setFlightPitch(null)
    map.off('movestart', onMoveStart)
  }
}
