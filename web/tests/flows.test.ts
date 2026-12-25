import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FLOW_LIMIT, flowFeatures, visibleFlows, type Flow } from '../src/map/flows'
import type { Country } from '../src/ui/countryIndex'

const countries: Country[] = JSON.parse(readFileSync(new URL('../../data/geo/countries.json', import.meta.url), 'utf8'))
const line = (flows: Flow[], i = 0) => flowFeatures(flows, countries).features[i].geometry.coordinates
/** Punto medio, donde más se apartan los arcos. */
const middle = (coordinates: GeoJSON.Position[]) => coordinates[Math.floor(coordinates.length / 2)]

describe('visibleFlows', () => {
  // De mayor a menor: 60 hacia AAA, 60 desde AAA y uno ajeno, el menor.
  const many = Array.from({ length: 60 }, (_, i): Flow[] => [[`O${i}`, 'AAA', 1000 - 2 * i], ['AAA', `D${i}`, 999 - 2 * i]]).flat()
  const flows: Flow[] = [...many, ['BBB', 'CCC', 1]]

  it('sin país, los mayores del mundo; con país, los mayores de cada sentido, de mayor a menor', () => {
    expect(visibleFlows(flows, null)).toEqual(flows.slice(0, FLOW_LIMIT.world))
    const own = visibleFlows(flows, 'AAA')
    expect(own.filter((f) => f[1] === 'AAA')).toEqual(flows.filter((f) => f[1] === 'AAA').slice(0, FLOW_LIMIT.country))
    expect(own.filter((f) => f[0] === 'AAA')).toHaveLength(FLOW_LIMIT.country)
    expect(own.map((f) => f[2])).toEqual(own.map((f) => f[2]).sort((a, b) => b - a))
    expect(visibleFlows(flows, 'CCC')).toEqual([['BBB', 'CCC', 1]])
    expect(visibleFlows(flows, 'ZZZ')).toEqual([])
  })
})

describe('flowFeatures', () => {
  it('va del origen al destino, con sus alfa-2 y el valor, y se salta un país desconocido', () => {
    const { features } = flowFeatures([['MAR', 'ESP', 5], ['XXX', 'ESP', 4]], countries)
    expect(features).toHaveLength(1)
    expect(features[0].properties).toEqual({ origin: 'MA', destination: 'ES', value: 5, share: 1 })
    const [from, to] = ['MAR', 'ESP'].map((a3) => countries.find((c) => c.a3 === a3)!.point)
    const { coordinates } = features[0].geometry
    for (const k of [0, 1]) {
      expect(coordinates[0][k]).toBeCloseTo(from[k])
      expect(coordinates.at(-1)![k]).toBeCloseTo(to[k])
    }
  })

  it('el grosor es la fracción del mayor a la vista', () => {
    const { features } = flowFeatures([['MAR', 'ESP', 8], ['FRA', 'ESP', 2]], countries)
    expect(features.map((f) => f.properties.share)).toEqual([1, 0.25])
    expect(flowFeatures([], countries).features).toEqual([])
  })

  it('cada arco lleva puntos de sobra para verse curvo', () => {
    expect(line([['BRA', 'JPN', 1]])).toHaveLength(65)
  })

  it('cruza el antimeridiano por el lado corto y sin saltos', () => {
    const arc = line([['CHN', 'USA', 1]])
    for (let i = 1; i < arc.length; i++) expect(Math.abs(arc[i][0] - arc[i - 1][0])).toBeLessThan(10)
    expect(arc.at(-1)![0]).toBeGreaterThan(180)
  })

  it('rodea el polo en vez de quebrarse en el borde del mapa', () => {
    expect(Math.max(...line([['IND', 'USA', 1]]).map(([, lat]) => lat))).toBeLessThanOrEqual(80)
  })

  it('con los dos sentidos a la vista, cada uno va por su lado; uno solo, recto', () => {
    const pair: Flow[] = [['RUS', 'UKR', 2], ['UKR', 'RUS', 1]]
    const [there, back, alone] = [middle(line(pair)), middle(line(pair, 1)), middle(line([pair[0]]))]
    expect(Math.hypot(there[0] - back[0], there[1] - back[1])).toBeGreaterThan(1)
    expect(alone[0]).toBeCloseTo((there[0] + back[0]) / 2, 0)
    expect(alone[1]).toBeCloseTo((there[1] + back[1]) / 2, 0)
  })
})
