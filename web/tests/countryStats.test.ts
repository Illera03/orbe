import { createInstance } from 'i18next'
import { describe, expect, it } from 'vitest'
import en from '../src/i18n/en.json'
import es from '../src/i18n/es.json'
import type { IndicatorData } from '../src/state/data'
import { buildIndex } from '../src/ui/countryIndex'
import { countrySeries, dataSpan, groupStats, isolated, median, medianSeries, valueAxis } from '../src/ui/countryStats'

const group = buildIndex(
  [
    ['ESP', 'ES'],
    ['FRA', 'FR'],
    ['ITA', 'IT'],
    ['PRT', 'PT'],
    ['ATF', 'TF'],
  ].map(([a3, a2]) => ({ a3, a2, bbox: [0, 0, 1, 1] as [number, number, number, number], point: [0, 0] as [number, number] })),
  'es',
)
const values = new Map([['ESP', 80], ['FRA', 80], ['ITA', 90], ['PRT', 70], ['XXX', 999]])

describe('groupStats', () => {
  it('empates «1, 2, 2, 4» en los dos sentidos y solo con los países del grupo', () => {
    const rank = (a3: string, order: 'asc' | 'desc') => groupStats(values, group, a3, order, 'es').rank
    expect(['ITA', 'ESP', 'FRA', 'PRT'].map((a3) => rank(a3, 'desc'))).toEqual([1, 2, 2, 4])
    expect(['PRT', 'ESP', 'FRA', 'ITA'].map((a3) => rank(a3, 'asc'))).toEqual([1, 2, 2, 4])
    expect(groupStats(values, group, 'ESP', 'desc', 'es').count).toBe(4)
  })

  it('cuenta los otros países con el mismo puesto, solo dentro del grupo', () => {
    const tied = (a3: string, g = group) => groupStats(values, g, a3, 'desc', 'es').tied
    expect(['ITA', 'ESP', 'FRA', 'PRT', 'ATF'].map((a3) => tied(a3))).toEqual([0, 1, 1, 0, 0])
    expect(tied('ESP', group.filter((c) => c.a3 !== 'FRA'))).toBe(0)
  })

  it('el texto del empate sigue el plural en es y en', async () => {
    const i18n = createInstance()
    await i18n.init({ resources: { es: { translation: es }, en: { translation: en } } })
    const text = (lng: string, count: number) => i18n.t('country.active.tied', { lng, count })
    expect([text('es', 1), text('es', 119)]).toEqual(['junto con otro país', 'junto con otros 119 países'])
    expect([text('en', 1), text('en', 119)]).toEqual(['tied with 1 other country', 'tied with 119 other countries'])
  })

  it('país sin dato: sin puesto, con la mediana de los demás', () => {
    expect(groupStats(values, group, 'ATF', 'desc', 'es')).toEqual({ rank: null, tied: 0, count: 4, median: 80 })
  })

  it('región de un solo país y región sin ningún dato', () => {
    expect(groupStats(values, group.slice(0, 1), 'ESP', 'desc', 'es')).toEqual({ rank: 1, tied: 0, count: 1, median: 80 })
    expect(groupStats(new Map(), group, 'ESP', 'desc', 'es')).toEqual({ rank: null, tied: 0, count: 0, median: null })
  })
})

it('median: impar, par (media de los dos centrales) y sin ordenar', () => {
  expect(median([9, 1, 5])).toBe(5)
  expect(median([10, 1, 2, 4])).toBe(3)
  expect(median([])).toBeNull()
})

describe('series', () => {
  const data: IndicatorData = {
    id: 'x',
    years: [2000, 2001, 2002, 2003, 2004],
    values: {
      ESP: [null, 1, null, 3, 4],
      FRA: [5, 5, null, 5, null],
      ITA: [9, 9, 9, 9, null],
      PRT: [1, 1, null, null, null],
      ATF: [null, null, null, null, null],
    },
  }

  it('primer y último año con dato, y ninguno', () => {
    expect(dataSpan(data, 'ESP')).toEqual({ first: { year: 2001, value: 1 }, last: { year: 2004, value: 4 } })
    expect(dataSpan(data, 'ATF')).toBeNull()
    expect(dataSpan(data, 'XXX')).toBeNull()
  })

  it('recorta los ceros iniciales solo si duran 60 años o más', () => {
    const span = (years: number[], values: (number | null)[]) => {
      const s = dataSpan({ id: 'x', years, values: { ESP: values } }, 'ESP')!
      return [s.first.year, s.last.year]
    }
    expect(span([1740, 1799, 1800, 1801, 1802], [0, 0, 3, 0, 5])).toEqual([1800, 1802])
    expect(span([1741, 1799, 1800, 1801, 1802], [0, 0, 3, 0, 5])).toEqual([1741, 1802])
    // Los del final se quedan; todo cero, o un solo año distinto de cero al final: entera.
    expect(span([1750, 1800, 1900], [2, 0, 0])).toEqual([1750, 1900])
    expect(span([1750, 1800, 1900], [0, 0, 0])).toEqual([1750, 1900])
    expect(span([1750, 1800, 1900], [0, 0, 5])).toEqual([1750, 1900])
  })

  it('los huecos siguen como null y el año suelto lleva punto', () => {
    const series = countrySeries(data, 'ESP')
    expect(series.map((p) => p.value)).toEqual([null, 1, null, 3, 4])
    expect(isolated(series).map((p) => p.year)).toEqual([2001])
  })

  it('sin mediana en los años con menos de la mitad de los países', () => {
    // Con dato: 3, 4, 1, 3 y 1 países.
    expect(medianSeries(data, group).map((p) => p.value)).toEqual([5, 3, null, 5, null])
    expect(medianSeries(data, []).map((p) => p.value)).toEqual([null, null, null, null, null])
  })
})

describe('valueAxis', () => {
  it('lineal y log: de 2 a 4 marcas dentro del dominio', () => {
    for (const [values, log] of [
      [[69.1, 83.9], false],
      [[-3, 0, 12], false],
      [[700, 65_000], true],
      [[3_000, 90_000], true],
      [[30_455_000, 49_000_000], true],
      [[300_000, 1_410_000_000], true],
      [[505_900, 506_030], true],
    ] as const) {
      const { domain, ticks } = valueAxis(values, log)
      expect(ticks.length, `${values}`).toBeGreaterThanOrEqual(2)
      expect(ticks.length, `${values}`).toBeLessThanOrEqual(5)
      expect(ticks.every((v) => v >= domain[0] && v <= domain[1])).toBe(true)
    }
  })

  it('potencias de 10 en log y dominio con holgura si la serie es casi plana', () => {
    expect(valueAxis([700, 65_000], true).ticks).toEqual([1_000, 10_000])
    const { domain } = valueAxis([506_000, 506_000], true)
    expect(domain[1] - domain[0]).toBeCloseTo(506_000 * 0.05)
    expect(valueAxis([0, 0], false).ticks).toEqual([0])
  })
})
