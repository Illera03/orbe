import type { FeatureCollection, MultiLineString, MultiPolygon } from 'geojson'

/** Contrato de `data/catalog.json` y `data/indicators/<id>.json` (DAT-2). */

export type Localized = { es: string; en: string }

export type Category =
  | 'demografia'
  | 'economia'
  | 'salud'
  | 'educacion'
  | 'medio-ambiente'
  | 'energia'
  | 'geografia'
  | 'sociedad'

export interface IndicatorMeta {
  id: string
  sourceCode: string
  /** Qué extremo encabeza el ranking. */
  order: 'desc' | 'asc'
  name: Localized
  description: Localized
  unit: Localized
  decimals: number
  /** `total`: el tamaño del país (población, PIB); `rate`: comparable entre países. */
  measure: 'total' | 'rate'
  category: Category
  /** `bubbles`: principal o superpuesto a una coropleta (D87). */
  layer: 'choropleth' | 'bubbles'
  scale: {
    kind: 'sequential' | 'diverging'
    transform: 'linear' | 'log' | 'quantile'
    palette: string
    midpoint?: number
    /** Dominio fijo [min, max] de la escala; si falta, percentiles 2 y 98 de `latestYear` (MAPA-5). */
    domain?: [number, number]
  }
  source: { name: string; url: string; accessed: string }
  license: { id: string; url: string; attribution: string; commercial: boolean }
  years: [number, number]
  latestYear: number
  /** Ruta relativa a `data/`, p. ej. `indicators/esperanza-vida.json`. */
  file: string
}

export interface Catalog {
  generated: string
  indicators: IndicatorMeta[]
}

export interface IndicatorData {
  id: string
  years: number[]
  /** Un valor por año de `years`, por código ISO alfa-3. */
  values: Record<string, (number | null)[]>
}

const cache = new Map<string, Promise<unknown>>()

/**
 * Descarga `<base>/data/<path>` una sola vez, también con peticiones simultáneas.
 * Si falla, se olvida y el siguiente intento vuelve a pedirlo.
 */
export function loadData<T>(path: string): Promise<T> {
  let pending = cache.get(path) as Promise<T> | undefined
  if (!pending) {
    pending = fetch(`${import.meta.env.BASE_URL}data/${path}`)
      .then((r) => {
        if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`, { cause: r.status })
        return r.json() as Promise<T>
      })
      .catch((error: unknown) => {
        cache.delete(path)
        throw error
      })
    cache.set(path, pending)
  }
  return pending
}

export const loadCatalog = () => loadData<Catalog>('catalog.json')

/** Contrato de `data/layers.json`; cada campo está explicado al principio de `pipeline/layers.yaml`. */
export interface LayerVariant {
  id: string
  name: Localized
  url: string
}

export type LiveData = { type: 'live'; refreshSeconds: number; defaultVariant: string; variants: LayerVariant[] }
/** `file` es relativo a `data/`. */
export type GeojsonData = { type: 'geojson'; file: string }
export type FlowsData = { type: 'flows'; file: string }
export type PmtilesData = { type: 'pmtiles'; file: string; sourceLayer: string }

export interface LayerStyle {
  /** Nombre de un token de `theme/tokens.ts`. */
  color: string
  /** Atributo `d` de un trazado SVG sobre un lienzo de 24×24. */
  icon?: string
  /** Sin `domain` en los flujos: su tamaño va de 0 al mayor de los que se ven. */
  size?: { property: string; domain?: [number, number]; range: [number, number] }
  minzoom?: { property: string; steps: [value: number, zoom: number][] }
}

export interface LayerField {
  property: string | Localized
  label: Localized
  format: 'text' | 'number' | 'year' | 'datetime'
  decimals?: number
  unit?: Localized
  lang?: 'es' | 'en'
  /** Solo si el campo lleva países: alfa-2 de cada alfa-3 que sale en él, para nombrarlos con `Intl.DisplayNames`. */
  countries?: Record<string, string>
  title?: true
}

interface LayerBase {
  id: string
  name: Localized
  description: Localized
  /** Año fijo de los datos: la capa no sigue el deslizador. */
  year?: number
  style: LayerStyle
  fields: LayerField[]
  /** Las capas `live` no llevan fecha de consulta. */
  source: { name: string; url: string; accessed?: string }
  license: IndicatorMeta['license']
}

export type Layer = LayerBase &
  ({ kind: 'flows'; data: FlowsData } | { kind: 'points' | 'lines'; data: GeojsonData | PmtilesData | LiveData })

export interface LayersFile {
  generated: string
  layers: Layer[]
}

export const loadLayers = () => loadData<LayersFile>('layers.json')

export const loadIndicator = (meta: Pick<IndicatorMeta, 'file'>) => loadData<IndicatorData>(meta.file)

/** Contrato de `data/countries/facts.json` (DAT-7): datos de cada país por alfa-3. */
export interface CountryFacts {
  capitals?: Localized[]
  /** Parcial u omitido: entonces, el nombre corto de `Intl.DisplayNames`. */
  officialName?: Partial<Localized>
  /** BCP 47 ordenados por población; el primero es el principal. Puede faltar (ATF, HMD). */
  languages?: string[]
  /** ISO 4217. */
  currencies?: string[]
  /** Id de región del Banco Mundial; puede faltar. */
  region?: string
}

export interface FieldSource {
  id: string
  fields: string[]
  source: IndicatorMeta['source']
  license: IndicatorMeta['license']
}

export interface Facts {
  /** Fuente y licencia de cada campo. */
  sources: FieldSource[]
  /** Nombres de los códigos de `languages` y `currencies` (CLDR): los navegadores no saben nombrarlos todos. */
  names: Record<'languages' | 'currencies', Record<string, Localized>>
  countries: Record<string, CountryFacts>
}

export const loadFacts = () => loadData<Facts>('countries/facts.json')

export interface City {
  name: Localized
  lon: number
  lat: number
  population?: number
  capital?: boolean
}

/** Contrato de `data/countries/map/<a3>.json` (D109). */
export interface CountryMapFile {
  /** Rotación de la proyección que centra el país. */
  rotate: [number, number]
  /** Sin nombre, el terreno que la fuente no asigna a ninguna (Antártida, una isla rusa). */
  provinces: FeatureCollection<MultiPolygon, { name?: Localized }>
  outline: MultiLineString
  cities: City[]
  /** Provincias que no se dibujan por su lejanía (Guayana Francesa, Bonaire…). */
  omitted?: Localized[]
}

export interface CountryMapData {
  map: CountryMapFile
  sources: FieldSource[]
}

/** Mapa interior de un país (capitales primero y luego por población) con sus fuentes, o `null` si el país no tiene fichero. */
export async function loadCountryMap(a3: string): Promise<CountryMapData | null> {
  const [map, { sources }] = await Promise.all([
    loadData<CountryMapFile>(`countries/map/${a3}.json`).catch((error: unknown) => {
      if (error instanceof Error && error.cause === 404) return null
      throw error
    }),
    loadData<{ sources: FieldSource[] }>('countries/map.json'),
  ])
  if (!map) return null
  // El fichero no garantiza el orden.
  const cities = [...map.cities].sort(
    (a, b) => Number(!!b.capital) - Number(!!a.capital) || (b.population ?? 0) - (a.population ?? 0),
  )
  return { map: { ...map, cities }, sources }
}
