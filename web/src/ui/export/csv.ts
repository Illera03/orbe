import type { TFunction } from 'i18next'
import { loadIndicator, type IndicatorData, type IndicatorMeta } from '../../state/data'
import type { Language } from '../../state/store'
import { loadCountries, type Country } from '../countryIndex'
import { regionNames } from '../fields'
import { licenseName } from '../licenseName'

/** Campo de RFC 4180: entre comillas, dobladas las de dentro, solo si le hace falta. */
export const csvField = (value: string | number) => {
  const text = String(value)
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/**
 * Todos los años del indicador en formato largo, por país (en el orden del idioma) y año, sin las filas sin dato. Antes,
 * la fuente y la licencia en líneas «# ». Punto decimal y coma en los dos idiomas: el fichero no depende del idioma.
 */
export function indicatorCsv(
  meta: IndicatorMeta,
  data: Pick<IndicatorData, 'years' | 'values'>,
  countries: readonly Pick<Country, 'a3' | 'a2'>[],
  language: Language,
  t: TFunction,
): string {
  const { source, license } = meta
  const head = [
    [t('export.csv.indicator'), `${meta.name[language]} (${meta.unit[language]})`],
    [t('export.csv.description'), meta.description[language]],
    [t('source.source'), source.name],
    [t('export.csv.url'), source.url],
    [t('export.csv.accessed'), source.accessed],
    [t('source.license'), licenseName(license, t)],
    [t('export.csv.licenseUrl'), license.url],
    [t('export.csv.attribution'), license.attribution],
  ].map(([label, value]) => `${label}: ${value}`)
  if (!license.commercial) head.push(t('source.nonCommercial'))

  const a2 = new Map(countries.map((c) => [c.a3, c.a2]))
  const nameOf = regionNames(language)
  const collator = new Intl.Collator(language)
  const rows = Object.entries(data.values)
    .map(([a3, series]) => ({ a3, name: a2.has(a3) ? nameOf(a2.get(a3)) : a3, series }))
    .sort((a, b) => collator.compare(a.name, b.name))
    .flatMap(({ a3, name, series }) => data.years.flatMap((year, i) => (series[i] == null ? [] : [[a3, name, year, series[i]]])))
  return [
    ...head.map((line) => `# ${line.replace(/\s+/g, ' ')}`),
    ...[['iso3', t('export.csv.country'), t('export.csv.year'), t('export.csv.value')], ...rows].map((row) => row.map(csvField).join(',')),
    '',
  ].join('\r\n')
}

export async function exportCsv(meta: IndicatorMeta, language: Language, t: TFunction): Promise<{ blob: Blob; name: string }> {
  const [data, countries] = await Promise.all([loadIndicator(meta), loadCountries()])
  // Con BOM: sin él, Excel no lee los acentos como UTF-8.
  return { blob: new Blob(['\uFEFF', indicatorCsv(meta, data, countries, language, t)], { type: 'text/csv;charset=utf-8' }), name: `orbe-${meta.id}.csv` }
}
