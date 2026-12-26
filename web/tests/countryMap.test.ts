import i18n from 'i18next'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { initReactI18next } from 'react-i18next'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import en from '../src/i18n/en.json'
import es from '../src/i18n/es.json'
import type { CountryMapData } from '../src/state/data'
import { useAppStore } from '../src/state/store'
import { CountryMap } from '../src/ui/CountryMap'
import { placeLabels, type Label, type LabelCity } from '../src/ui/mapLabels'

const frame = { width: 300, height: 200 }

describe('placeLabels', () => {
  const rects = (cities: LabelCity[], labels: (Label | null)[]) =>
    labels.flatMap((l, i) => (l ? [{ left: l.x, right: l.x + cities[i].width, top: l.y - 7, bottom: l.y + 7 }] : []))

  it('pone el nombre a la derecha y, junto al borde, a la izquierda', () => {
    const [center, edge] = placeLabels([{ x: 100, y: 50, width: 60 }, { x: 290, y: 120, width: 60 }], frame)
    expect(center!.x).toBeGreaterThan(100)
    expect(edge!.x + 60).toBeLessThan(290)
  })

  it('ninguna etiqueta se sale ni pisa a otra, y sobran las últimas', () => {
    const cities = Array.from({ length: 40 }, (_, i) => ({ x: 20 + ((i * 37) % 260), y: 20 + ((i * 53) % 160), width: 70 }))
    const labels = placeLabels(cities, frame)
    const boxes = rects(cities, labels)
    expect(labels[0]).not.toBeNull()
    expect(labels).toContain(null)
    for (const [i, a] of boxes.entries()) {
      expect(a.left >= 0 && a.right <= 300 && a.top >= 0 && a.bottom <= 200).toBe(true)
      for (const b of boxes.slice(i + 1)) expect(a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).toBe(false)
    }
  })

  it('evita tapar el punto de otra ciudad si hay otro lado', () => {
    const labels = placeLabels([{ x: 100, y: 100, width: 60 }, { x: 130, y: 100, width: 60 }], frame)
    expect(labels[0]!.x).toBeLessThan(100)
    expect(labels[1]).not.toBeNull()
  })

  it('en EE. UU. caben Nueva York, junto a Washington y al borde, y todas las demás', () => {
    // Posiciones y anchos del mapa a 350 px, de más a menos importante.
    const usa: [name: string, x: number, y: number, width: number][] = [
      ['Washington', 327, 145, 67],
      ['Nueva York', 331, 132, 62],
      ['Los Ángeles', 186, 208, 68],
      ['Chicago', 288, 150, 43],
      ['Houston', 278, 214, 43],
      ['Jacksonville', 329, 191, 74],
      ['Seattle', 172, 145, 43],
      ['Denver', 233, 177, 37],
      ['El Paso', 233, 215, 43],
      ['Honolulu', 16, 229, 50],
    ]
    const labels = placeLabels(usa.map(([name, x, y, width]) => ({ x, y, width, capital: name === 'Washington' })), { width: 350, height: 264 })
    expect(usa.filter((_, i) => !labels[i]).map(([name]) => name)).toEqual([])
  })

  it('la capital sale siempre, dentro del marco si cabe', () => {
    const narrow = { width: 80, height: 60 }
    const [capital, other] = placeLabels([{ x: 30, y: 30, width: 78, capital: true }, { x: 32, y: 32, width: 78 }], narrow)
    expect(capital!.x).toBeGreaterThanOrEqual(0)
    expect(capital!.x + 78).toBeLessThanOrEqual(80)
    expect(other).toBeNull()
  })
})

describe('descarga del mapa interior', () => {
  const sources = { sources: [{ id: 'geonames' }] }
  const file = (name: string) => ({
    cities: [{ name, population: 1 }, { name: 'mayor', population: 9 }, { name: 'capital', capital: true }],
  })
  let requestCountryMap: typeof import('../src/ui/CountryMap').requestCountryMap
  let answers: Record<string, (status: number, body?: unknown) => void>

  beforeEach(async () => {
    vi.resetModules() // `loadData` guarda lo descargado.
    answers = {}
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
    vi.stubGlobal('fetch', (url: string) =>
      url.endsWith('countries/map.json')
        ? Promise.resolve(Response.json(sources))
        : new Promise((resolve) => {
            answers[url.match(/(\w+)\.json$/)![1]] = (status, body = null) => resolve(Response.json(body, { status }))
          }),
    )
    ;({ requestCountryMap } = await import('../src/ui/CountryMap'))
  })
  afterEach(() => vi.unstubAllGlobals())
  const settle = () => new Promise((r) => setTimeout(r))

  it('al cambiar deprisa de país, la respuesta tardía del anterior se ignora', async () => {
    const done = vi.fn()
    requestCountryMap('ESP', done)()
    requestCountryMap('FRA', done)
    answers.FRA(200, file('Lyon'))
    await settle()
    answers.ESP(200, file('Vigo'))
    await settle()
    expect(done).toHaveBeenCalledTimes(1)
    const { map, sources: used } = done.mock.calls[0][0]
    // Capitales primero y luego por población.
    expect(map.cities.map((c: { name: string }) => c.name)).toEqual(['capital', 'mayor', 'Lyon'])
    expect(used).toEqual(sources.sources)
  })

  it('un fallo avisa y el siguiente intento lo vuelve a pedir', async () => {
    const done = vi.fn()
    requestCountryMap('ESP', done)
    answers.ESP(500)
    await settle()
    expect(done).toHaveBeenLastCalledWith('failed')
    requestCountryMap('ESP', done)
    answers.ESP(200, file('Vigo'))
    await settle()
    expect(done.mock.lastCall![0].map.cities).toHaveLength(3)
  })

  it('sin fichero (404) no es un fallo', async () => {
    const done = vi.fn()
    requestCountryMap('XXX', done)
    answers.XXX(404)
    await settle()
    expect(done).toHaveBeenCalledExactlyOnceWith('none')
  })
})

describe('nota de provincias que no se dibujan', () => {
  // Al dibujar en el servidor manda el idioma inicial, que depende del equipo.
  const language = useAppStore.getInitialState().language
  const texts = { es, en }[language].country.map
  const note = texts.omitted.replace('{{names}}.', '')
  beforeAll(async () => {
    await i18n.use(initReactI18next).init({ lng: language, resources: { es: { translation: es }, en: { translation: en } }, interpolation: { escapeValue: false } })
  })
  const name = (n: string) => ({ es: n, en: n })
  const render = (provinces: string[], omitted?: string[]) => {
    const data: CountryMapData = {
      sources: [],
      map: {
        rotate: [0, 0],
        provinces: {
          type: 'FeatureCollection',
          features: provinces.map((p) => ({ type: 'Feature', properties: { name: name(p) }, geometry: { type: 'MultiPolygon', coordinates: [] } })),
        },
        outline: { type: 'MultiLineString', coordinates: [] },
        cities: [],
        omitted: omitted?.map(name),
      },
    }
    return renderToStaticMarkup(createElement(CountryMap, { name: 'País', data, sectionRef: { current: null } }))
  }

  it('va dentro de la lista plegada, ordenada', () => {
    const names = new Intl.ListFormat(language).format(['Guadalupe', 'Mayotte', 'Reunión'])
    const [, list] = render(['Ain', 'Aisne'], ['Reunión', 'Mayotte', 'Guadalupe']).split('<details data-empty="false">')
    expect(list).toContain(texts.provinces.replace('{{total}}', '2'))
    expect(list.split('</details>')[0]).toContain(`${note}${names}.`)
  })

  it('con una sola provincia dibujada también sale la lista', () => {
    expect(render(['Santa Elena'], ['Ascensión'])).toContain(`${note}Ascensión.`)
  })

  it('sin omitidas no hay nota', () => {
    expect(render(['Ain', 'Aisne'])).not.toContain(note)
    expect(render(['Mónaco'])).not.toContain('data-empty="false"')
  })
})
