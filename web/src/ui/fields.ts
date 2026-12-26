// Valores de los `fields` de una capa (contrato en pipeline/layers.yaml) para el tooltip, la ficha y la tabla.
import type { TFunction } from 'i18next'
import { FLOW_LIMIT } from '../map/flows'
import type { Layer, LayerField } from '../state/data'
import type { Language } from '../state/store'

export type Properties = Record<string, unknown>
export interface FieldValue {
  text: string
  lang?: string
}

const countryFormats: Partial<Record<Language, { name: (a2: unknown) => string; list: Intl.ListFormat }>> = {}

/** Nombres de «ITA», «CHL-BOL» o «JPN-RUS:administered» (contrato en pipeline/layers.yaml); vacío en «:undersea». */
function countryList(value: string, countries: Record<string, string>, language: Language): string {
  const { name, list } = (countryFormats[language] ??= { name: regionNames(language), list: new Intl.ListFormat(language) })
  return list.format(value.split(':')[0].split('-').filter(Boolean).map((a3) => name(countries[a3] ?? a3)))
}

/** Lo mismo, con la nota de la fuente si la hay. */
function countryText(value: string, countries: Record<string, string>, language: Language, t: TFunction): string {
  const [codes, note] = value.split(':')
  if (note === 'undersea') return t('layers.undersea')
  if (note !== 'claimed' && note !== 'administered') return countryList(value, countries, language)
  const [country, other] = codes.split('-').map((a3) => countryList(a3, countries, language))
  return t(`layers.${note}`, { country, other })
}

/** Valor en bruto del campo, en el idioma activo si hay una propiedad por idioma; `null` sin valor o si no es de su tipo. */
export function rawValue({ property, format, countries }: LayerField, properties: Properties, language: Language): string | number | null {
  const value = properties[typeof property === 'string' ? property : property[language]]
  if (value == null || value === '') return null
  if (countries) return countryList(String(value), countries, language) || null
  if (format === 'text') return String(value)
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** Año entero; los negativos, con la era del idioma: -753 es «753 a. C.». */
export function yearFormat(language: Language): (year: number) => string {
  const era = new Intl.DateTimeFormat(language, { year: 'numeric', era: 'short', timeZone: 'UTC' })
  // El año 0 de `Date` es el 1 antes de nuestra era.
  return (year) => (year < 0 ? era.format(new Date(0).setUTCFullYear(year + 1)) : String(year))
}

/** Formato de un campo, para usarlo con muchos elementos sin volver a crear los objetos `Intl`. */
export function fieldFormatter(field: LayerField, language: Language, t: TFunction): (properties: Properties) => FieldValue | null {
  const { format, decimals, lang, countries, property } = field
  if (countries)
    return (properties) => {
      const value = properties[property as string]
      return value ? { text: countryText(String(value), countries, language, t) } : null
    }
  let write: (value: number) => string
  if (format === 'year') write = yearFormat(language)
  else if (format === 'datetime') {
    // Sin `timeZone`: la del navegador, que se dice al final.
    const date = new Intl.DateTimeFormat(language, {
      year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
    })
    write = (v) => (Number.isNaN(new Date(v).getTime()) ? '' : date.format(v))
  } else {
    const number = new Intl.NumberFormat(language, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
    const unit = field.unit?.[language]
    write = (v) => (unit ? t('values.withUnit', { value: number.format(v), unit }) : number.format(v))
  }
  return (properties) => {
    const value = rawValue(field, properties, language)
    const text = typeof value === 'number' ? write(value) : value
    return text ? { text, ...(lang && { lang }) } : null
  }
}

/** Nombre de un país por su alfa-2. */
export const regionNames = (language: Language) => {
  const names = new Intl.DisplayNames([language], { type: 'region', fallback: 'code' })
  return (a2: unknown) => names.of(String(a2)) ?? String(a2)
}

function flowTitle({ origin, destination }: Properties, language: Language, t: TFunction): FieldValue {
  const name = regionNames(language)
  return { text: t('layers.flow', { origin: name(origin), destination: name(destination) }) }
}

/** Qué flujos se ven, según haya o no un país elegido; `none`, si ese país no tiene ninguno. */
export const flowScope = (country: string | null, none: boolean, t: TFunction) =>
  country && none ? t('layers.flowsNone') : country ? t('layers.flowsCountry', { max: FLOW_LIMIT.country }) : t('layers.flowsWorld', { max: FLOW_LIMIT.world })

/** Título y filas de un elemento, en el orden de `fields`; las filas sin valor no salen. */
export function describeFeature(layer: Pick<Layer, 'fields' | 'kind'>, properties: Properties, language: Language, t: TFunction) {
  const values = layer.fields.map((field) => ({ field, value: fieldFormatter(field, language, t)(properties) }))
  return {
    title: layer.kind === 'flows' ? flowTitle(properties, language, t) : values.find(({ field }) => field.title)?.value ?? null,
    rows: values.flatMap(({ field, value }) => (value && !field.title ? [{ label: field.label[language], value }] : [])),
  }
}
