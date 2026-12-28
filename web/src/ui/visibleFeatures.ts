import { LngLat, type Map as MaplibreMap } from 'maplibre-gl'
import { overlaySource } from '../map/overlays'
import type { Layer } from '../state/data'
import type { Language } from '../state/store'
import { rawValue, type Properties } from './fields'

/** Filas de la tabla de una capa PMTiles: tiene miles de elementos y el mapa solo carga los de la zona que se ve. */
export const MAX_VISIBLE = 100

/** Campo que da el tamaño en el mapa (importancia o población): por él se ordena y se recorta. */
export const sizeField = ({ fields, style }: Pick<Layer, 'fields' | 'style'>) => fields.find((f) => f.property === style.size?.property)

/**
 * Quita los repetidos y ordena de mayor a menor. Las teselas parten los ríos, y cada tramo lleva su importancia: de los que
 * se llaman igual queda el mayor. Las ciudades que se llaman igual son otras, y se conservan. Sin nombre no hay qué listar.
 */
export function rankFeatures(layer: Pick<Layer, 'kind' | 'fields' | 'style'>, features: readonly Properties[], language: Language): Properties[] {
  const size = sizeField(layer)
  const title = layer.fields.find((f) => f.title)
  const collator = new Intl.Collator(language)
  const seen = new Set<string>()
  return features
    .map((properties) => ({
      properties,
      name: title ? rawValue(title, properties, language) : null,
      size: Number((size && rawValue(size, properties, language)) ?? -Infinity),
    }))
    .filter((f) => f.name !== null)
    .sort((a, b) => b.size - a.size || collator.compare(String(a.name), String(b.name)))
    .filter(({ name, properties }) => {
      const key = layer.kind === 'lines' ? String(name) : JSON.stringify(properties)
      return !seen.has(key) && seen.add(key)
    })
    .map((f) => f.properties)
}

/** Elementos de una capa que enseña el mapa ahora mismo; `null` si aún no la ha montado. */
export function visibleFeatures(map: MaplibreMap, layer: Layer, language: Language): Properties[] | null {
  const id = overlaySource(layer.id)
  if (!map.getLayer(id)) return null
  // MapLibre también devuelve lo que queda justo tras el horizonte del globo: ahí el píxel es de otro sitio (como en overlays.ts).
  const inFront = ([lng, lat]: GeoJSON.Position) => map.unproject(map.project([lng, lat])).distanceTo(new LngLat(lng, lat)) < 111_000
  const isVisible = ({ geometry: g }: GeoJSON.Feature) =>
    g.type === 'Point' ? inFront(g.coordinates) : g.type === 'LineString' ? g.coordinates.some(inFront) : g.type !== 'MultiLineString' || g.coordinates.flat().some(inFront)
  const features = map.queryRenderedFeatures({ layers: [id] }).filter(isVisible)
  return rankFeatures(layer, features.map((f) => f.properties), language)
}
