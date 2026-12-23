import { describe, expect, it } from 'vitest'
import { DEFAULTS, LANGUAGES, MODES, PARAMS, PROJECTIONS, parseUrl, serializeUrl, type UrlState } from '../src/state/url'

const full: UrlState = {
  indicator: 'esperanza-vida',
  year: 1990,
  mode: 'tiempo',
  camera: { lon: -3.704, lat: 40.417, zoom: 4.5, bearing: -12.5, pitch: 30 },
  country: 'ESP',
  language: 'en',
  projection: 'mercator',
  overlays: ['terremotos', 'poblacion'],
  overlayVariants: { terremotos: 'semana' },
  extrusion: true,
}

describe('url', () => {
  it('ida y vuelta con todos los parámetros', () => {
    const query = serializeUrl(full)
    expect(query).toBe('?indicador=esperanza-vida&anio=1990&modo=tiempo&cam=-3.704,40.417,4.5,-12.5,30&pais=ESP&idioma=en&proyeccion=plano&capas=terremotos:semana,poblacion&extrusion=1')
    expect(parseUrl(query)).toEqual(full)
  })

  it('omite los valores por defecto', () => {
    expect(serializeUrl(DEFAULTS)).toBe('')
    expect(parseUrl('')).toEqual(DEFAULTS)
    expect(serializeUrl({ ...DEFAULTS, year: 2000 })).toBe('') // sin indicador no hay año
  })

  it('redondea la cámara', () => {
    const camera = { lon: 1.23456, lat: -2.98765, zoom: 3.14159, bearing: 0.06, pitch: 0 }
    expect(serializeUrl({ ...DEFAULTS, camera })).toBe('?cam=1.235,-2.988,3.14,0.1,0')
  })

  it('ignora los valores inválidos', () => {
    const bad = '?indicador=Esperanza%20vida&anio=19x0&modo=play&cam=1,2,3&pais=ES&idioma=fr&proyeccion=globe'
    expect(parseUrl(bad)).toEqual(DEFAULTS)
    expect(parseUrl('?cam=200,0,1,0,0').camera).toBeNull()
    expect(parseUrl('?cam=1,2,,0,0').camera).toBeNull()
    expect(parseUrl('?cam=a,0,1,0,0').camera).toBeNull()
    expect(parseUrl('?pais=esp').country).toBe('ESP')
  })

  it('capas: descarta lo mal escrito y lo repetido sin perder el resto, también escapado', () => {
    const { overlays, overlayVariants } = parseUrl('?capas=terremotos%3Asemana%2CÁ,,rios:X,terremotos:hora,constructor')
    expect(overlays).toEqual(['terremotos', 'rios', 'constructor'])
    expect(overlayVariants).toEqual({ terremotos: 'semana' })
    expect(serializeUrl({ ...DEFAULTS, overlays, overlayVariants })).toBe('?capas=terremotos:semana,rios,constructor')
    expect(parseUrl('?capas=&extrusion=si')).toEqual(DEFAULTS)
  })

  it('conserva fps y los parámetros desconocidos', () => {
    expect(serializeUrl({ ...DEFAULTS, country: 'FRA' }, '?fps=1&pais=ESP&otro=x')).toBe('?pais=FRA&fps=1&otro=x')
    expect(serializeUrl(DEFAULTS, '?fps=1&idioma=en')).toBe('?fps=1')
  })

  it('nombres y valores fijos solo en ASCII', () => {
    const fixed = [...Object.values(PARAMS), ...MODES, ...LANGUAGES, ...Object.values(PROJECTIONS)]
    for (const text of fixed) expect(text).toMatch(/^[a-z]+$/)
    expect(serializeUrl(full)).toMatch(/^[\x20-\x7e]*$/)
  })
})
