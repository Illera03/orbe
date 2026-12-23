// Cálculos de la ficha de país, sin DOM.
import { scaleLinear } from 'd3-scale'
import type { IndicatorData, IndicatorMeta } from '../state/data'
import type { Language } from '../state/store'
import type { CountryEntry } from './countryIndex'
import { rankCountries } from './rankingOrder'

export interface GroupStats {
  /** Puesto con empates «1, 2, 2, 4»; `null` si el país no tiene dato o no está en el grupo. */
  rank: number | null
  /** Otros países del grupo con el mismo puesto. */
  tied: number
  /** Países del grupo con dato. */
  count: number
  median: number | null
}

export function median(values: readonly number[]): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** Puesto de `a3` y mediana entre los países de `group` (el mundo o una región) con los valores de un año. */
export function groupStats(
  values: Map<string, number>,
  group: CountryEntry[],
  a3: string,
  order: IndicatorMeta['order'],
  language: Language,
): GroupStats {
  const rows = rankCountries(values, group, order, language)
  const rank = rows.find((r) => r.a3 === a3)?.rank ?? null
  return {
    rank,
    tied: rank === null ? 0 : rows.filter((r) => r.rank === rank).length - 1,
    count: rows.length,
    median: median(rows.map((r) => r.value)),
  }
}

export interface Point {
  year: number
  value: number | null
}

/** Serie del país, con `null` en los años sin dato: ahí la línea se corta. */
export const countrySeries = (data: IndicatorData, a3: string): Point[] =>
  data.years.map((year, i) => ({ year, value: data.values[a3]?.[i] ?? null }))

/** Años que debe durar un tramo inicial de ceros para recortarlo (CO₂ desde 1750): uno más corto se enseña, es un dato. */
const LEADING_ZERO_YEARS = 50

/**
 * Primer y último año con dato del país, sin un tramo inicial de ceros largo; `null` si no tiene ninguno.
 * Los ceros se quedan si toda la serie es cero o si solo quedaría un año, que no es el único con dato.
 */
export function dataSpan(data: IndicatorData, a3: string) {
  const known = countrySeries(data, a3).filter((p): p is { year: number; value: number } => p.value !== null)
  if (!known.length) return null
  const last = known[known.length - 1]
  const start = known.find((p) => p.value !== 0)
  const trim = start && start !== last && start.year - known[0].year >= LEADING_ZERO_YEARS
  return { first: trim ? start : known[0], last }
}

/**
 * Mediana anual de los países de `group`. Solo en los años con dato de al menos la mitad de los países que llegan a
 * tenerlo en un mismo año: con menos (encuestas trienales, CO₂ del siglo XVIII) la línea saltaría con quién responde.
 */
export function medianSeries(data: IndicatorData, group: readonly { a3: string }[]): Point[] {
  const series = group.flatMap((c) => (data.values[c.a3] ? [data.values[c.a3]] : []))
  const byYear = data.years.map((_, i) => series.map((s) => s[i]).filter((v) => v != null))
  const most = Math.max(...byYear.map((v) => v.length))
  return data.years.map((year, i) => ({ year, value: byYear[i].length * 2 >= most ? median(byYear[i]) : null }))
}

/** Años con dato entre dos huecos: la línea no los dibuja y llevan un punto. */
export const isolated = (points: readonly Point[]) =>
  points.filter((p, i) => p.value !== null && points[i - 1]?.value == null && points[i + 1]?.value == null)

/**
 * Dominio y pocas marcas (2–4) del eje Y. Con `log`, potencias de 10 o, si no caben dos, 1-2-5; si tampoco, lineales.
 * Una serie casi plana (la superficie) no se estira: el dominio abarca al menos un 5 % del valor.
 */
export function valueAxis(values: readonly number[], log: boolean): { domain: [number, number]; ticks: number[] } {
  let [min, max] = [Math.min(...values), Math.max(...values)]
  const pad = Math.max(0, (Math.max(Math.abs(min), Math.abs(max)) * 0.05 - (max - min)) / 2)
  min -= pad
  max += pad
  if (log) {
    const powers = Array.from({ length: Math.ceil(Math.log10(max)) - Math.floor(Math.log10(min)) + 1 }, (_, i) => 10 ** (Math.floor(Math.log10(min)) + i))
    const inside = (steps: number[]) => powers.flatMap((p) => steps.map((s) => s * p)).filter((v) => v >= min && v <= max)
    for (const steps of [[1], [1, 2, 5]]) {
      const ticks = inside(steps)
      if (ticks.length > 1) return { domain: [min, max], ticks: ticks.filter((_, i) => i % Math.ceil(ticks.length / 4) === 0) }
    }
  }
  return { domain: [min, max], ticks: scaleLinear([min, max], [0, 1]).ticks(3) }
}
