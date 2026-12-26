// Qué país en 3D hay bajo un punto de pantalla. `queryRenderedFeatures` falla justo ahí: en el globo busca desde el suelo
// que hay bajo el puntero, así que fuera del disco responde con el horizonte, y no ordena bien los que se tapan.
import { MercatorCoordinate, type Map as MaplibreMap, type Point } from 'maplibre-gl'
import { COUNTRY_ID_PROPERTY, MAX_HEIGHT, SOURCE } from './choropleth'

/** Un país (o el trozo que cabe en una tesela): sus anillos en [lon, lat] y su encuadre. */
export interface Shape {
  id: string
  rings: GeoJSON.Position[][]
  bbox: [number, number, number, number]
}

/** Punto del rayo de la vista: [lon, lat] del suelo que tiene debajo y altura en metros. */
export type RayPoint = [lon: number, lat: number, altitude: number]

export interface Ray {
  /** Punto en `t`: 0 a la altura máxima de los países y 1 en el suelo, o donde sale de esa altura si no lo toca. */
  at: (t: number) => RayPoint
  /** `t` en que baja a esa altura; `null` si no llega. */
  when: (altitude: number) => number | null
}

export function toShape(id: string, geometry: GeoJSON.Geometry): Shape {
  const rings = geometry.type === 'Polygon' ? geometry.coordinates : geometry.type === 'MultiPolygon' ? geometry.coordinates.flat() : []
  const bbox: Shape['bbox'] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const ring of rings)
    for (const [x, y] of ring) {
      bbox[0] = Math.min(bbox[0], x)
      bbox[1] = Math.min(bbox[1], y)
      bbox[2] = Math.max(bbox[2], x)
      bbox[3] = Math.max(bbox[3], y)
    }
  return { id, rings, bbox }
}

/** Regla par-impar con todos los anillos a la vez: los huecos restan solos. */
function contains({ rings, bbox: [w, s, e, n] }: Shape, lon: number, lat: number): boolean {
  if (lon < w || lon > e || lat < s || lat > n) return false
  let inside = false
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [[xi, yi], [xj, yj]] = [ring[i], ring[j]]
      if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside
    }
  return inside
}

/** Muestras a lo largo del rayo para las paredes; las tapas y el suelo se comprueban exactos. */
const WALL_STEPS = 64

/** Primer país con el que choca el rayo: su tapa, una pared o, si es plano, el suelo. */
export function firstHit(shapes: readonly Shape[], heightOf: (id: string) => number, ray: Ray): string | null {
  let best = Infinity
  let hit: string | null = null
  const steps = Array.from({ length: WALL_STEPS }, (_, i) => ray.at((i + 1) / WALL_STEPS))
  for (const shape of shapes) {
    const height = heightOf(shape.id)
    const top = ray.when(height)
    if (top !== null && top < best) {
      const [lon, lat] = ray.at(top)
      if (contains(shape, lon, lat)) {
        best = top
        hit = shape.id
        continue
      }
    }
    if (!height) continue
    const wall = steps.findIndex(([lon, lat, altitude], i) => (i + 1) / WALL_STEPS < best && altitude < height && contains(shape, lon, lat))
    if (wall >= 0) {
      best = (wall + 1) / WALL_STEPS
      hit = shape.id
    }
  }
  return hit
}

const EARTH_RADIUS = 6371008.8

/** Rayo sobre la esfera de radio 1, desde `origin` y en dirección `direction` (unitaria), en los ejes de MapLibre. */
export function globeRay(origin: ArrayLike<number>, direction: ArrayLike<number>): Ray | null {
  const along = origin[0] * direction[0] + origin[1] * direction[1] + origin[2] * direction[2]
  const distance2 = origin[0] ** 2 + origin[1] ** 2 + origin[2] ** 2
  /** Media cuerda del rayo dentro de la esfera de radio `r`; NaN si no la toca. */
  const half = (r: number) => Math.sqrt(along ** 2 - distance2 + r ** 2)
  const outer = half(1 + MAX_HEIGHT / EARTH_RADIUS)
  if (Number.isNaN(outer)) return null
  // Con la cámara ya por debajo de la altura máxima, desde la cámara.
  const start = Math.max(0, -along - outer)
  const ground = half(1)
  const end = -along + (Number.isNaN(ground) ? outer : -ground)
  if (end <= start) return null
  return {
    at: (t) => {
      const d = start + t * (end - start)
      const [x, y, z] = [0, 1, 2].map((i) => origin[i] + d * direction[i])
      const r = Math.hypot(x, y, z)
      return [(Math.atan2(x, z) * 180) / Math.PI, (Math.asin(y / r) * 180) / Math.PI, (r - 1) * EARTH_RADIUS]
    },
    when: (altitude) => {
      const t = (-along - half(1 + altitude / EARTH_RADIUS) - start) / (end - start)
      return t >= 0 && t <= 1 + 1e-9 ? t : null
    },
  }
}

/** Rayo sobre el mapa plano, de la cámara (a `altitude` metros) al suelo, en coordenadas Mercator de 0 a 1. */
export function flatRay(camera: { x: number; y: number }, altitude: number, ground: { x: number; y: number }): Ray {
  const top = Math.min(altitude, MAX_HEIGHT)
  return {
    at: (t) => {
      const a = top * (1 - t)
      const f = a / altitude
      const x = ground.x + (camera.x - ground.x) * f
      const y = ground.y + (camera.y - ground.y) * f
      const { lng, lat } = new MercatorCoordinate(x - Math.floor(x), y).toLngLat()
      return [lng, lat, a]
    },
    when: (a) => (a > top ? null : 1 - a / top),
  }
}

/** `transform` y estos métodos son API interna de MapLibre: revisarlos al subir de versión. */
function rayAt(map: MaplibreMap, point: Point): Ray | null {
  const transform = map._camera.transform as typeof map._camera.transform & {
    cameraPosition: ArrayLike<number>
    getRayDirectionFromPixel: (p: Point) => ArrayLike<number>
  }
  if ((map.style.projection?.transitionState ?? 1) >= 0.5) return globeRay(transform.cameraPosition, transform.getRayDirectionFromPixel(point))
  const ground = map.unproject(point)
  return flatRay(MercatorCoordinate.fromLngLat(transform.getCameraLngLat()), transform.getCameraAltitude(), MercatorCoordinate.fromLngLat(ground))
}

/** Formas de las teselas a la vista de cada mapa, guardadas mientras no cambien. */
const cache = new WeakMap<MaplibreMap, { shapes: Shape[] | null }>()

/** País en 3D bajo un punto de pantalla. Con la cámara en movimiento no se busca: las formas cambian en cada fotograma. */
export function raisedAt(map: MaplibreMap, point: Point): string | null {
  if (map.isMoving()) return null
  let entry = cache.get(map)
  if (!entry) {
    const created = (entry = { shapes: null })
    cache.set(map, created)
    map.on('moveend', () => (created.shapes = null))
    map.on('sourcedata', (e) => e.sourceId === SOURCE.source && (created.shapes = null))
  }
  const shapes = (entry.shapes ??= map
    .querySourceFeatures(SOURCE.source, { sourceLayer: SOURCE.sourceLayer })
    .map((f) => toShape(String(f.properties[COUNTRY_ID_PROPERTY]), f.geometry)))
  const heights = new Map(shapes.map(({ id }) => [id, (map.getFeatureState({ ...SOURCE, id }).height as number | undefined) ?? 0]))
  const ray = rayAt(map, point)
  return ray && firstHit(shapes, (id) => heights.get(id)!, ray)
}
