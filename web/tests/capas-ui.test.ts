import { createElement, type FunctionComponent } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flowFeatures, visibleFlows, type Flow } from '../src/map/flows'
import type { Country } from '../src/ui/countryIndex'
import { bubbleDiameter } from '../src/map/bubbles'
import es from '../src/i18n/es.json'
import en from '../src/i18n/en.json'
import type { IndicatorMeta, Layer, LayerField } from '../src/state/data'
import { useOverlayStore } from '../src/map/overlays'
import { useAppStore, type AppState } from '../src/state/store'
import { layerColor } from '../src/theme/tokens'
import { activeOverlays } from '../src/ui/activeOverlays'
import { FeatureCard } from '../src/ui/FeatureCard'
import { describeFeature, fieldFormatter, yearFormat } from '../src/ui/fields'
import { LayerLegend, LiveLayerStatus } from '../src/ui/LayerLegend'
import { LayerOptions, LayersPanel } from '../src/ui/LayersPanel'
import { bubbleRefs, layerRefs } from '../src/ui/sizeRefs'
import { SourceCard } from '../src/ui/SourceCard'
import { featureRows, layerFields, nameFlows, tableViews, type FeatureSort } from '../src/ui/table'

process.env.TZ = 'Europe/Madrid'

const license = { id: 'US-PD', url: 'https://ejemplo.test/licencia', attribution: 'Servicio de Faros', commercial: true }
// Capa que no existe: si algo de la interfaz dependiera de una capa concreta, no saldría.
const faros: Layer = {
  id: 'faros',
  name: { es: 'Faros', en: 'Lighthouses' },
  description: { es: 'Faros en servicio.', en: 'Lighthouses in service.' },
  kind: 'points',
  year: 2024,
  data: { type: 'geojson', file: 'layers/faros.json' },
  style: { color: 'heritage', icon: 'M2 22L12 2L22 22Z', size: { property: 'alto', domain: [10, 90], range: [8, 24] } },
  fields: [
    { property: 'alto', label: { es: 'Altura', en: 'Height' }, format: 'number', decimals: 1, unit: { es: 'm', en: 'm' } },
    { property: { es: 'nombre', en: 'name' }, label: { es: 'Nombre', en: 'Name' }, format: 'text', title: true },
    { property: 'obra', label: { es: 'Construcción', en: 'Built' }, format: 'year' },
    { property: 'visto', label: { es: 'Última luz', en: 'Last lit' }, format: 'datetime' },
    { property: 'nota', label: { es: 'Nota', en: 'Note' }, format: 'text', lang: 'en' },
  ],
  source: { name: 'Registro de faros', url: 'https://ejemplo.test/faros', accessed: '2026-12-01' },
  license,
}
const vivos = {
  ...faros,
  id: 'vivos',
  name: { es: 'Vivos', en: 'Live' },
  year: undefined,
  data: {
    type: 'live',
    refreshSeconds: 60,
    defaultVariant: 'a',
    variants: ['a', 'b'].map((id) => ({ id, name: { es: `Opción ${id}`, en: `Option ${id}` }, url: `https://ejemplo.test/${id}` })),
  },
} as Layer
const meta = (id: string, layer: IndicatorMeta['layer']) =>
  ({
    id, layer, name: { es: `N ${id}`, en: `N ${id}` }, description: { es: `D ${id}`, en: `D ${id}` }, unit: { es: 'habitantes', en: 'people' },
    decimals: 0, years: [1960, 2020], latestYear: 2020, source: { name: `F ${id}`, url: 'https://ejemplo.test/f' }, license: { ...license, id: 'CC-BY-4.0' },
  }) as IndicatorMeta
const catalog = { generated: '', indicators: [meta('gente', 'bubbles'), meta('vida', 'choropleth')] }

const torre = { nombre: 'Torre de Hércules', name: 'Tower of Hercules', alto: 55, obra: -20, visto: Date.UTC(2026, 11, 24, 9, 5), nota: 'Still in use' }

beforeAll(async () => {
  await i18n.use(initReactI18next).init({
    resources: { es: { translation: es }, en: { translation: en } },
    lng: 'es',
    interpolation: { escapeValue: false },
  })
})

describe('formato de los campos', () => {
  const field = (extra: Partial<LayerField>): LayerField => ({ property: 'v', label: { es: 'V', en: 'V' }, format: 'text', ...extra })
  const text = (extra: Partial<LayerField>, v: unknown, language: 'es' | 'en' = 'es') =>
    fieldFormatter(field(extra), language, i18n.t)({ v })?.text ?? null

  it('número con sus decimales, el idioma y la unidad', () => {
    expect(text({ format: 'number', decimals: 1 }, 5)).toBe('5,0')
    expect(text({ format: 'number', decimals: 1, unit: { es: 'km', en: 'km' } }, 12345.67, 'en')).toBe('12,345.7 km')
    expect(text({ format: 'number' }, 0)).toBe('0')
  })

  it('año sin separador de millares y, si es negativo, con la era', () => {
    expect(text({ format: 'year' }, 1999)).toBe('1999')
    expect(yearFormat('es')(-753)).toMatch(/^753\s?a\.\s?C\.$/)
    expect(yearFormat('en')(-1)).toBe('1 BC')
    expect(yearFormat('en')(-9650)).toBe('9650 BC')
  })

  it('fecha y hora en la zona del usuario, que se dice', () => {
    const v = Date.UTC(2026, 11, 24, 9, 5)
    expect(text({ format: 'datetime' }, v)).toMatch(/24 dic 2026, 10:05.*(CET|GMT\+1)/)
    expect(text({ format: 'datetime' }, v, 'en')).toMatch(/Dec 24, 2026, 10:05\sAM.*(CET|GMT\+1)/)
  })

  it('sin valor o con uno que no es de su tipo, nada', () => {
    for (const v of [null, undefined, '']) expect(text({}, v)).toBeNull()
    expect(text({ format: 'number' }, 'alto')).toBeNull()
    expect(text({ format: 'datetime' }, 1e20)).toBeNull()
  })

  it('título aparte, propiedad por idioma, `lang` y sin las filas vacías', () => {
    expect(describeFeature(faros, { ...torre, visto: null }, 'en', i18n.t)).toEqual({
      title: { text: 'Tower of Hercules' },
      rows: [
        { label: 'Height', value: { text: '55.0 m' } },
        { label: 'Built', value: { text: '20 BC' } },
        { label: 'Note', value: { text: 'Still in use', lang: 'en' } },
      ],
    })
  })
})

describe('campo de países', () => {
  const field = { property: 'pais', label: { es: 'P', en: 'P' }, format: 'text', countries: { ITA: 'IT', CHL: 'CL', BOL: 'BO', JPN: 'JP', RUS: 'RU', FRA: 'FR', VUT: 'VU', ATA: 'AQ' } } as LayerField
  const names = (language: 'es' | 'en') =>
    ['ITA', 'CHL-BOL', 'JPN-RUS:administered', 'FRA-VUT:claimed', ':undersea', 'ATA', undefined].map(
      (pais) => fieldFormatter(field, language, i18n.getFixedT(language))({ pais })?.text ?? null,
    )

  it('en el idioma activo, con los compartidos y las notas de la fuente', () => {
    expect(names('es')).toEqual(['Italia', 'Chile y Bolivia', 'Japón (administrado por Rusia)', 'Francia (reclamado por Vanuatu)', 'Ninguno (submarino)', 'Antártida', null])
    expect(names('en')).toEqual(['Italy', 'Chile and Bolivia', 'Japan (administered by Russia)', 'France (claimed by Vanuatu)', 'None (undersea)', 'Antarctica', null])
  })

  it('la tabla ordena por el nombre, no por el código, y deja al final los que no son de ningún país', () => {
    const rows = [':undersea', 'JPN', 'ITA', 'CHL-BOL', 'ATA'].map((pais) => ({ properties: { pais } }))
    expect(featureRows(rows, [field], 'es', i18n.t, { field, dir: 'asc' }).map(({ cells: [c] }) => c!.text)).toEqual(['Antártida', 'Chile y Bolivia', 'Italia', 'Japón', 'Ninguno (submarino)'])
  })
})

describe('tamaños de referencia', () => {
  it('burbujas: valores redondos, de menor a mayor, con el diámetro del mapa', () => {
    const max = 1.45e9
    const refs = bubbleRefs(max, 'es', 0)
    expect(refs.map((r) => r.label)).toEqual(['20\u00a0M', '100\u00a0M', '500\u00a0M'])
    expect(refs.map((r) => r.size)).toEqual([20e6, 100e6, 500e6].map((v) => bubbleDiameter(v, max)))
    for (const m of [3, 47, 999, 2.3e13]) {
      const sizes = bubbleRefs(m, 'en', 0).map((r) => r.size)
      expect(sizes.length).toBeGreaterThan(0)
      expect(Math.max(...sizes)).toBeLessThanOrEqual(40)
    }
    expect(bubbleRefs(0, 'es', 0)).toEqual([])
  })

  it('capas: extremos y centro del dominio', () => {
    expect(layerRefs(faros, 'es')).toEqual([
      { size: 8, label: '≤ 10' },
      { size: 16, label: '50' },
      { size: 24, label: '≥ 90' },
    ])
    expect(layerRefs({ ...faros, style: { color: 'heritage' } }, 'es')).toEqual([])
    // El centro, redondeado y con el tamaño que le toca.
    const cities = { ...faros, style: { color: 'city', size: { property: 'alto', domain: [15000, 1e7], range: [5, 16] } } } as Layer
    const middle = layerRefs(cities, 'es')[1]
    expect(middle.label).toBe('5\u00a0M')
    expect(middle.size).toBeCloseTo(5 + (11 * (5e6 - 15000)) / (1e7 - 15000))
    // Si con una cifra se iría lejos del centro, dos.
    expect(layerRefs({ ...cities, style: { color: 'city', size: { property: 'alto', domain: [10, 20], range: [1, 2] } } }, 'es')[1].label).toBe('15')
  })

  it('flujos: valores redondos hasta el mayor a la vista, con su grosor', () => {
    const flows = { ...faros, kind: 'flows', data: { type: 'flows', file: 'x' }, fields: [{ property: 'value', label: { es: 'P', en: 'P' }, format: 'number' }], style: { color: 'migration', size: { property: 'value', range: [1.5, 8] } } } as Layer
    const labels = (max: number) => layerRefs(flows, 'es', max).map((r) => r.label)
    expect(labels(11279561)).toEqual(['1\u00a0M', '5\u00a0M', '10\u00a0M'])
    expect(labels(1088408)).toEqual(['100.000', '500.000', '1\u00a0M'])
    expect(labels(428)).toEqual(['40', '200', '400'])
    expect([labels(1), labels(3), labels(0)]).toEqual([['1'], ['1', '3'], []])
    expect(layerRefs(flows, 'es', 1000).at(-1)!.size).toBe(8)
    expect(layerRefs(flows, 'es', 1000)[1].size).toBeCloseTo(4.75)
  })
})

describe('lo superpuesto', () => {
  const state = { overlays: ['nada', 'gente', 'vivos'], overlayVariants: { vivos: 'b' }, catalog, layers: [faros, vivos], year: 1950 }

  it('se resuelve en orden, con su variante y el año que enseña el mapa', () => {
    const [gente, enVivo, ...resto] = activeOverlays(state)
    expect(resto).toEqual([])
    expect([gente.id, gente.year]).toEqual(['gente', 1960])
    expect(activeOverlays({ ...state, year: null })[0].year).toBe(2020)
    expect([enVivo.id, enVivo.variant?.id, enVivo.year]).toEqual(['vivos', 'b', undefined])
  })

  it('en la tabla entran el principal y todo lo superpuesto', () => {
    const flujos = { ...faros, id: 'flujos', kind: 'flows', data: { type: 'flows', file: 'x' } } as Layer
    const all = activeOverlays({ ...state, overlays: ['flujos', 'faros', 'gente'], layers: [faros, flujos] })
    expect(tableViews(catalog.indicators[1], all).map((v) => v.id)).toEqual(['vida', 'flujos', 'faros', 'gente'])
    expect(tableViews(undefined, [])).toEqual([])
  })

  it('la tabla de flujos tiene los del país elegido, con origen y destino en su columna', () => {
    const flows: Flow[] = [['FRA', 'DEU', 9], ['MAR', 'ESP', 5], ['ESP', 'FRA', 3]]
    const countries = [['FRA', 'FR'], ['DEU', 'DE'], ['MAR', 'MA'], ['ESP', 'ES']].map(([a3, a2], i) => ({ a3, a2, point: [i, i] })) as Country[]
    const fields = layerFields({ kind: 'flows', fields: [{ property: 'value', label: { es: 'Personas', en: 'People' }, format: 'number' }] }, i18n.t)
    expect(fields.map((f) => f.label.es)).toEqual([es.layers.origin, es.layers.destination, 'Personas'])
    const rows = (country: string | null, sort: FeatureSort | null = null) =>
      featureRows(nameFlows(flowFeatures(visibleFlows(flows, country), countries).features, 'es'), fields, 'es', i18n.t, sort).map((r) => r.cells.map((c) => c!.text))
    expect(rows('ESP')).toEqual([['Marruecos', 'España', '5'], ['España', 'Francia', '3']])
    expect(rows(null)).toHaveLength(3)
    // Por nombre, no por código.
    expect(rows(null, { field: fields[0], dir: 'asc' }).map(([origin]) => origin)).toEqual(['España', 'Francia', 'Marruecos'])
  })

  it('la tabla ordena por el valor, no por el texto, y deja al final lo que no lo tiene', () => {
    const features = [{ properties: { alto: 9 } }, { properties: { alto: null } }, { properties: { alto: 100 } }, { properties: null }]
    const alto = faros.fields[0]
    const texts = (dir: 'asc' | 'desc' | null) =>
      featureRows(features, [alto], 'es', i18n.t, dir && { field: alto, dir }).map(({ cells: [c] }) => c?.text ?? null)
    expect(texts(null)).toEqual(['9,0 m', null, '100,0 m', null])
    expect(texts('asc')).toEqual(['9,0 m', '100,0 m', null, null])
    expect(texts('desc')).toEqual(['100,0 m', '9,0 m', null, null])
  })
})

describe('contrato: una capa nueva sale en la interfaz solo con sus datos', () => {
  // En el servidor Zustand pinta el estado inicial.
  const html = <P extends object>(component: FunctionComponent<P>, props: P, state: Partial<AppState> = {}) => {
    Object.assign(useAppStore.getInitialState(), { catalog, layers: [faros, vivos], overlays: ['faros'], indicatorId: 'vida', year: 2000, language: 'es', theme: 'dark', ...state })
    return renderToStaticMarkup(createElement(component, props))
  }
  const legend = (state: Partial<AppState> = {}) => {
    const all = { catalog, layers: [faros, vivos], overlays: ['faros'], overlayVariants: {}, year: 2000, ...state }
    return html(LayerLegend, { overlays: activeOverlays(all) }, state)
  }
  beforeEach(() => i18n.changeLanguage('es'))

  it('panel: casilla de cada capa y de cada indicador en burbujas, y la variante de las activas', () => {
    const panel = html(LayerOptions, {}, { overlays: ['faros', 'vivos'] })
    expect(panel.match(/type="checkbox"/g)).toHaveLength(3)
    expect(panel.match(/checked=""/g)).toHaveLength(2)
    for (const s of ['Faros en servicio.', 'N gente', 'Opción a', 'Opción b', faros.style.icon!]) expect(panel).toContain(s)
    expect(panel).not.toContain('N vida')
    expect(html(LayerOptions, {})).not.toContain('<select')
  })

  it('panel: el principal no se puede superponer', () => {
    const panel = html(LayerOptions, {}, { indicatorId: 'gente' })
    expect(panel.match(/disabled=""/g)).toHaveLength(1)
    expect(panel).toContain(es.layers.isMain)
  })

  it('leyenda: símbolo con el color del token, nombre, año fijo y tamaños', async () => {
    const legendHtml = legend()
    for (const s of ['Faros', 'datos de 2024', 'Altura', '≤ 10', '≥ 90', faros.style.icon!, layerColor('dark', 'heritage')]) expect(legendHtml).toContain(s)
    expect(legend({ overlays: ['vivos'], overlayVariants: { vivos: 'b' } })).toContain('Opción b')
    await i18n.changeLanguage('en')
    expect(legend({ language: 'en' })).toContain('2024 data')
  })

  it('leyenda: las burbujas dicen su año solo si no es el del deslizador', () => {
    expect(legend({ overlays: ['gente'] })).not.toContain('datos de')
    expect(legend({ overlays: ['gente'], year: 1950 })).toContain('datos de 1960')
  })

  it('en vivo: hora de los datos y, si no se ve, el aviso en su lugar en leyenda, panel y lector de pantalla', () => {
    const map = useOverlayStore.getInitialState()
    const active = { overlays: ['vivos', 'faros'] }
    try {
      Object.assign(map, { live: {} })
      expect(legend(active)).toContain(es.values.pending)
      Object.assign(map, { live: { vivos: { features: [], updated: Date.UTC(2026, 11, 24, 9, 5) } } })
      vi.useFakeTimers({ now: Date.UTC(2026, 11, 24, 20) })
      expect(legend(active)).toContain('actualizado: 10:05')
      vi.setSystemTime(Date.UTC(2026, 11, 25, 8))
      expect(legend(active)).toMatch(/actualizado: 24 dic,? 10:05/)
      expect(html(LiveLayerStatus, {}, active)).toMatch(/role="status"><\/p>/)

      Object.assign(map, { live: {}, failed: ['vivos', 'faros'] })
      const legendHtml = legend(active)
      for (const s of ['Vivos (no disponible)', es.layers.unavailable, es.values.failed]) expect(legendHtml).toContain(s)
      for (const s of ['≤ 10', 'actualizado', es.values.pending]) expect(legendHtml).not.toContain(s)
      expect(html(LayerOptions, {}, active)).toContain(`<p id="layer-notice-vivos" class="layers__notice">${es.layers.unavailable}`)
      expect(html(LayersPanel, {}, active)).not.toContain('activa')
      // De las que no son en vivo ya avisa LoadError.
      expect(html(LiveLayerStatus, {}, active)).toContain('no responde: Vivos.')
    } finally {
      vi.useRealTimers()
      Object.assign(map, { live: null, failed: [] })
    }
  })

  it('fuentes: enlace, licencia legible y atribución, con y sin indicador', () => {
    for (const indicatorId of ['vida', null]) {
      const card = html(SourceCard, {}, { indicatorId })
      for (const s of ['href="https://ejemplo.test/faros"', 'Registro de faros', 'Dominio público (EE. UU.)', 'Servicio de Faros', 'datos de 2024'])
        expect(card).toContain(s)
      expect(card).not.toContain('US-PD')
    }
  })

  it('fuentes: sin año fijo, la fecha de consulta en el idioma; con él o en vivo, no', async () => {
    const card = (layer: Layer, language: 'es' | 'en' = 'es') => html(SourceCard, {}, { layers: [layer], overlays: [layer.id], language })
    const sinAnio = { ...faros, year: undefined }
    expect(card(sinAnio)).toContain('consultado el 1 de diciembre de 2026')
    expect(card(faros)).not.toContain('consultado')
    expect(card({ ...vivos, source: { name: 'x', url: 'https://ejemplo.test' } })).not.toContain('consultado')
    await i18n.changeLanguage('en')
    expect(card(sinAnio, 'en')).toContain('accessed December 1, 2026')
  })

  it('dominio público fuera de EE. UU.: también legible', () => {
    const card = html(SourceCard, {}, { layers: [{ ...faros, license: { ...license, id: 'PD' } }] })
    expect(card).toContain(`>${es.source.publicDomain}<`)
  })

  it('flujos: título con los países en su idioma, y la leyenda dice cuáles se ven y qué es la flecha', async () => {
    const flujos = { ...faros, id: 'flujos', kind: 'flows', data: { type: 'flows', file: 'x' }, fields: [{ property: 'value', label: { es: 'Personas', en: 'People' }, format: 'number' }] } as Layer
    const properties = { origin: 'MA', destination: 'ES', value: 1088408 }
    expect(describeFeature(flujos, properties, 'es', i18n.t)).toEqual({
      title: { text: 'Marruecos → España' },
      rows: [{ label: 'Personas', value: { text: '1.088.408' } }],
    })
    const state = { layers: [flujos], overlays: ['flujos'] }
    for (const s of ['datos de 2024', 'Los 50 mayores del mundo', es.layers.flowsArrow]) expect(legend(state)).toContain(s)
    expect(legend({ ...state, selectedCountry: 'ESP' })).toContain('Hasta 15 con destino en el país elegido')
    const map = useOverlayStore.getInitialState()
    Object.assign(map, { flowMax: { flujos: 0 } })
    const none = legend({ ...state, selectedCountry: 'XKX' })
    Object.assign(map, { flowMax: {} })
    expect(none).toContain(es.layers.flowsNone)
    for (const s of ['Hasta 15', es.layers.flowsArrow]) expect(none).not.toContain(s)
    Object.assign(useAppStore.getInitialState(), { selectedCountry: null })
    await i18n.changeLanguage('en')
    expect(describeFeature(flujos, properties, 'en', i18n.t).title).toEqual({ text: 'Morocco → Spain' })
  })

  it('ficha del elemento: título, filas, `lang` y fuente', () => {
    const card = html(FeatureCard, { feature: { layer: 'faros', properties: torre } })
    for (const s of ['Torre de Hércules', 'Altura', '55,0 m', '<dd lang="en">Still in use</dd>', 'Registro de faros']) expect(card).toContain(s)
  })
})
