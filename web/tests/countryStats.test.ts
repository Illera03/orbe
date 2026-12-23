import { describe, expect, it } from 'vitest'
import type { IndicatorData } from '../src/state/data'
import { buildIndex } from '../src/ui/countryIndex'
import { displayNames } from '../src/ui/countryName'
import { countrySeries, dataSpan, groupStats, isolated, median, medianSeries, valueAxis } from '../src/ui/countryStats'

const group = buildIndex(
  [
    ['ESP', 'ES'],
    ['FRA', 'FR'],
    ['ITA', 'IT'],
    ['PRT', 'PT'],
    ['ATF', 'TF'],
  ].map(([a3, a2]) => ({ a3, a2, bbox: [0, 0, 1, 1] as [number, number, number, number] })),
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

  it('país sin dato: sin puesto, con la mediana de los demás', () => {
    expect(groupStats(values, group, 'ATF', 'desc', 'es')).toEqual({ rank: null, count: 4, median: 80 })
  })

  it('región de un solo país y región sin ningún dato', () => {
    expect(groupStats(values, group.slice(0, 1), 'ESP', 'desc', 'es')).toEqual({ rank: 1, count: 1, median: 80 })
    expect(groupStats(new Map(), group, 'ESP', 'desc', 'es')).toEqual({ rank: null, count: 0, median: null })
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

it('displayNames omite los idiomas que el navegador no sabe nombrar, salvo que sea el único', () => {
  expect(displayNames('language', ['ar', 'zdj', 'fr'], 'es')).toEqual(['árabe', 'francés'])
  expect(displayNames('language', ['zh-Hant', 'zdj-Latn'], 'es')).toEqual(['chino tradicional'])
  expect(displayNames('language', ['zdj'], 'es')).toEqual(['zdj'])
  expect(displayNames('currency', ['EUR'], 'en')).toEqual(['Euro'])
})
