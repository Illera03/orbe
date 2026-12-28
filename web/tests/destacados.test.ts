import { existsSync, readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import featured from '../src/config/featured.json'
import type { Catalog, LayersFile } from '../src/state/data'
import { DEFAULTS, parseUrl, serializeUrl } from '../src/state/url'
// @ts-expect-error -- script de Node sin tipos
import { afectadas, ficherosDe } from './miniaturas.mjs'

const raiz = new URL('../../', import.meta.url)
const leer = <T>(ruta: string): T => JSON.parse(readFileSync(new URL(`data/${ruta}`, raiz), 'utf8'))
const { indicators } = leer<Catalog>('catalog.json')
const { layers } = leer<LayersFile>('layers.json')

describe('tarjetas destacadas', () => {
  it('entre cuatro y seis, con ids distintos', () => {
    expect(featured.length).toBeGreaterThanOrEqual(4)
    expect(featured.length).toBeLessThanOrEqual(6)
    expect(new Set(featured.map((f) => f.id)).size).toBe(featured.length)
  })

  it.each(featured)('$id: el enlace apunta a ids publicados y se entiende entero', ({ url, question }) => {
    const state = parseUrl(url)
    expect(state.indicator || state.overlays.length).toBeTruthy()
    if (state.indicator) expect(indicators.map((i) => i.id)).toContain(state.indicator)
    const superponibles = [...layers.map((l) => l.id), ...indicators.filter((i) => i.layer === 'bubbles').map((i) => i.id)]
    for (const id of state.overlays) expect(superponibles).toContain(id)
    // Nada mal escrito ni con el valor por defecto, y sin idioma: lo pone quien lo abre.
    expect(serializeUrl({ ...DEFAULTS, ...state })).toBe(url)
    expect(state.language).toBeNull()
    expect(question.es && question.en).toBeTruthy()
  })

  it.each(featured.flatMap(({ id }) => [`${id}-dark`, `${id}-light`]))('%s: tiene miniatura de 25 KB como mucho', (nombre) => {
    const ruta = new URL(`web/public/destacados/${nombre}.webp`, raiz)
    expect(existsSync(ruta), 'falta: npm run miniaturas').toBe(true)
    expect(statSync(ruta).size).toBeLessThanOrEqual(25 * 1024)
  })
})

describe('qué miniaturas se regeneran con los datos', () => {
  const tarjeta = (id: string, url: string) => ({ id, url })
  const metas = [
    { id: 'vida', file: 'indicators/vida.json' },
    { id: 'poblacion', file: 'indicators/poblacion.json' },
  ]
  const capas = [
    { id: 'sismos', data: { type: 'live' } },
    { id: 'rios', data: { type: 'pmtiles', file: 'layers/rios.pmtiles' } },
  ]

  it('dependen del indicador y de las capas del enlace', () => {
    expect(ficherosDe(tarjeta('a', '?indicador=vida&cam=1,2,3,0,0&capas=poblacion,rios'), metas, capas)).toEqual([
      'data/indicators/vida.json',
      'data/indicators/poblacion.json',
      'data/layers/rios.pmtiles',
    ])
  })

  it('con una capa en vivo, nunca', () => {
    expect(ficherosDe(tarjeta('a', '?capas=sismos'), metas, capas)).toEqual([])
    expect(ficherosDe(tarjeta('a', '?indicador=vida&capas=sismos:semana'), metas, capas)).toEqual([])
  })

  it('solo las que usan algo de lo cambiado; el catálogo, que cambia cada mes, no cuenta', () => {
    const tarjetas = [tarjeta('a', '?indicador=vida'), tarjeta('b', '?capas=rios'), tarjeta('c', '?capas=sismos')]
    expect(afectadas(tarjetas, metas, capas, ['data/catalog.json', 'data/layers.json', 'data/indicators/vida.json'])).toEqual(['a'])
    expect(afectadas(tarjetas, metas, capas, ['data/catalog.json', ''])).toEqual([])
  })

  it('las publicadas: cada una con sus ficheros, que existen, salvo la de terremotos', () => {
    for (const f of featured) {
      const ficheros: string[] = ficherosDe(f, indicators, layers)
      expect(ficheros.length > 0, f.id).toBe(f.id !== 'terremotos')
      for (const ruta of ficheros) expect(existsSync(new URL(ruta, raiz)), ruta).toBe(true)
    }
  })
})
