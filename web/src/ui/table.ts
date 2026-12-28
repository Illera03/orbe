import type { TFunction } from 'i18next'
import type { IndicatorMeta, Layer, LayerField } from '../state/data'
import type { Language } from '../state/store'
import type { ActiveOverlay } from './activeOverlays'
import type { Country } from './countryIndex'
import { fieldFormatter, rawValue, regionNames, type FieldValue, type Properties } from './fields'

/** Lo que se puede ver como tabla. */
export type TableView = { id: string; meta: IndicatorMeta; year?: number } | (ActiveOverlay & { layer: object })

/** El indicador activo y todo lo superpuesto. */
export const tableViews = (main: IndicatorMeta | undefined, overlays: ActiveOverlay[]): TableView[] => [
  ...(main ? [{ id: main.id, meta: main }] : []),
  ...overlays,
]

export interface FeatureSort {
  field: LayerField
  dir: 'asc' | 'desc'
}

/** Columnas de una capa: el título primero y, en los flujos, el origen y el destino delante. */
export function layerFields({ kind, fields }: Pick<Layer, 'kind' | 'fields'>, t: TFunction): LayerField[] {
  const ends = (['origin', 'destination'] as const).map((property): LayerField => {
    const label = t(`layers.${property}`)
    return { property, label: { es: label, en: label }, format: 'text' }
  })
  return [...(kind === 'flows' ? ends : []), ...[...fields].sort((a, b) => Number(!!b.title) - Number(!!a.title))]
}

/** Flujos con sus países por su nombre en vez de por su código. */
export function nameFlows(features: readonly { properties: Properties | null }[], language: Language): { properties: Properties }[] {
  const name = regionNames(language)
  return features.map(({ properties: p }) => ({ properties: { ...p, origin: name(p?.origin), destination: name(p?.destination) } }))
}

/** Un elemento por fila, con sus propiedades y un valor por campo; sin `sort`, en el orden de la fuente. Sin valor, siempre al final. */
export function featureRows(
  features: readonly { properties: Properties | null }[],
  fields: readonly LayerField[],
  language: Language,
  t: TFunction,
  sort: FeatureSort | null,
): { properties: Properties; cells: (FieldValue | null)[] }[] {
  const formats = fields.map((f) => fieldFormatter(f, language, t))
  const collator = new Intl.Collator(language)
  const rows = features.map(({ properties }) => ({
    properties: properties ?? {},
    key: sort && rawValue(sort.field, properties ?? {}, language),
    cells: formats.map((format) => format(properties ?? {})),
  }))
  if (sort) {
    const sign = sort.dir === 'asc' ? 1 : -1
    rows.sort((a, b) => {
      if (a.key === null || b.key === null) return Number(a.key === null) - Number(b.key === null)
      return sign * (typeof a.key === 'number' && typeof b.key === 'number' ? a.key - b.key : collator.compare(String(a.key), String(b.key)))
    })
  }
  return rows
}

export type SortKey = 'country' | 'value'
export interface Sort {
  key: SortKey
  dir: 'asc' | 'desc'
}

export interface Row {
  a3: string
  name: string
  /** `null`: sin dato en el año activo. */
  value: number | null
}

/**
 * Filas de la tabla: todos los países de `countries.json`, con o sin dato, en el orden pedido.
 * Los países sin dato van siempre al final, ordenen por lo que ordenen, y entre ellos por nombre.
 * A igualdad de valor, por nombre.
 */
export function tableRows(countries: readonly Country[], values: ReadonlyMap<string, number>, language: Language, sort: Sort): Row[] {
  const names = new Intl.DisplayNames([language], { type: 'region', fallback: 'code' })
  const collator = new Intl.Collator(language)
  const sign = sort.dir === 'asc' ? 1 : -1
  return countries
    .map((c) => ({ a3: c.a3, name: names.of(c.a2) ?? c.a3, value: values.get(c.a3) ?? null }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) {
        const missing = Number(a.value === null) - Number(b.value === null)
        if (missing) return missing
        return sort.key === 'country' ? sign * collator.compare(a.name, b.name) : collator.compare(a.name, b.name)
      }
      if (sort.key === 'country') return sign * collator.compare(a.name, b.name)
      return sign * (a.value - b.value) || collator.compare(a.name, b.name)
    })
}

/** Cifras con los decimales del catálogo y el formato del idioma, siempre completas (sin compacta): la tabla es la alternativa textual precisa y «B» es billón en es y mil millones en en. */
export const valueFormat = (language: Language, decimals: number) =>
  new Intl.NumberFormat(language, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
