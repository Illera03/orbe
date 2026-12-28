import { createInstance, type TFunction } from 'i18next'
import { beforeAll, describe, expect, it } from 'vitest'
import en from '../src/i18n/en.json'
import es from '../src/i18n/es.json'
import type { IndicatorMeta } from '../src/state/data'
import { csvField, indicatorCsv } from '../src/ui/export/csv'
import { attributionLines, wrapText } from '../src/ui/export/text'

let t: Record<'es' | 'en', TFunction>
beforeAll(async () => {
  const i18n = createInstance()
  await i18n.init({ resources: { es: { translation: es }, en: { translation: en } }, lng: 'es', interpolation: { escapeValue: false } })
  t = { es: i18n.getFixedT('es'), en: i18n.getFixedT('en') }
})

const meta = {
  id: 'prueba',
  name: { es: 'Prueba', en: 'Test' },
  description: { es: 'Una línea,\ncon salto y "comillas".', en: 'A line.' },
  unit: { es: 'años', en: 'years' },
  source: { name: 'Banco, S. A.', url: 'https://example.org/d', accessed: '2026-11-23' },
  license: { id: 'CC-BY-4.0', url: 'https://example.org/l', attribution: 'Banco (X.Y), CC BY 4.0', commercial: true },
} as IndicatorMeta
const countries = [
  { a3: 'ESP', a2: 'ES' },
  { a3: 'HKG', a2: 'HK' },
  { a3: 'DEU', a2: 'DE' },
]
const data = { years: [2000, 2001], values: { ESP: [79.25, null], DEU: [null, 1234567.5], HKG: [0, -1], XXX: [null, null] } }

describe('csvField', () => {
  it('solo entrecomilla comas, comillas y saltos de línea, con las comillas dobladas', () => {
    expect(csvField('España')).toBe('España')
    expect(csvField(-1.5)).toBe('-1.5')
    expect(csvField('Congo, Rep. "del"')).toBe('"Congo, Rep. ""del"""')
    expect(csvField('a\nb')).toBe('"a\nb"')
  })
})

describe('indicatorCsv', () => {
  it('lleva la fuente y la licencia en la cabecera y solo las filas con dato', () => {
    expect(indicatorCsv(meta, data, countries, 'es', t.es).split('\r\n')).toEqual([
      '# Indicador: Prueba (años)',
      '# Descripción: Una línea, con salto y "comillas".',
      '# Fuente: Banco, S. A.',
      '# URL: https://example.org/d',
      '# Fecha de consulta: 2026-11-23',
      '# Licencia: CC-BY-4.0',
      '# URL de la licencia: https://example.org/l',
      '# Atribución: Banco (X.Y), CC BY 4.0',
      'iso3,país,año,valor',
      'DEU,Alemania,2001,1234567.5',
      'ESP,España,2000,79.25',
      expect.stringMatching(/^HKG,.+,2000,0$/),
      expect.stringMatching(/^HKG,.+,2001,-1$/),
      '',
    ])
  })

  it('en inglés cambia los textos y no las cifras, y marca lo no comercial', () => {
    const lines = indicatorCsv({ ...meta, license: { ...meta.license, commercial: false } }, data, countries, 'en', t.en).split('\r\n')
    expect(lines).toContain(`# ${en.source.nonCommercial}`)
    expect(lines).toContain('# Licence URL: https://example.org/l')
    expect(lines).toContain('iso3,country,year,value')
    expect(lines).toContain('DEU,Germany,2001,1234567.5')
  })
})

describe('atribución de la imagen', () => {
  const volcanes = {
    name: { es: 'Volcanes', en: 'Volcanoes' },
    license: { id: 'GVP-terms', url: '', attribution: 'Global Volcanism Program, 2026.', commercial: false },
  }

  it('lleva siempre el mapa base completo, sin HTML, y la literal de cada dato, con lo no comercial marcado', () => {
    const base = 'OpenFreeMap © OpenMapTiles © OpenStreetMap contributors (openstreetmap.org/copyright) · Natural Earth'
    expect(attributionLines([], 'es', t.es)).toEqual([base])
    expect(attributionLines([meta, volcanes], 'es', t.es)).toEqual([
      base,
      'Prueba: Banco (X.Y), CC BY 4.0',
      'Volcanes: Global Volcanism Program, 2026. (Uso no comercial)',
    ])
  })

  it('el texto largo salta de línea sin perder nada, aunque una palabra no quepa', () => {
    const text = 'Compiled by Venzke, E. https://doi.org/10.5479/si.GVP.VOTW5-2026.5.4 fin'
    const lines = wrapText(text, 20, (s) => s.length)
    expect(lines.every((l) => l.length > 0 && l.length <= 20)).toBe(true)
    expect(lines.join('').replaceAll(' ', '')).toBe(text.replaceAll(' ', ''))
    expect(wrapText('uno dos tres', 7, (s) => s.length)).toEqual(['uno dos', 'tres'])
  })
})
