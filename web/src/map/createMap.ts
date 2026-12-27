import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'

// En la v6, con un empaquetador, MapLibre no localiza su worker solo: Vite lo emite y se lo indicamos.
maplibregl.setWorkerUrl(workerUrl)

export type ProjectionType = 'globe' | 'mercator'

/** El mapa nace vacío: quien lo llama aplica el estilo con `setStyle` (con `transformStyle`), que ya lleva la proyección. */
export function createMap(container: HTMLElement): maplibregl.Map {
  return new maplibregl.Map({
    container,
    center: [0, 20],
    zoom: 1.5,
    // Sin plegar nunca, tampoco en móvil: la atribución de OpenStreetMap debe verse siempre.
    attributionControl: { compact: false },
  })
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
