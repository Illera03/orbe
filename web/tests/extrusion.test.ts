import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import es from '../src/i18n/es.json'
import { TILT, tiltFor } from '../src/map/camera'
import { firstHit, flatRay, globeRay, toShape } from '../src/map/pick'
import type { IndicatorMeta } from '../src/state/data'
import { canExtrude, isExtruded, useAppStore, type AppState } from '../src/state/store'
import { ExtrusionButton } from '../src/ui/ExtrusionButton'

// maplibre-gl toca `window` al cargarse; aquí solo hace falta la conversión de Mercator.
vi.mock('maplibre-gl', () => ({
  MercatorCoordinate: class {
    constructor(public x: number, public y: number) {}
    toLngLat = () => ({ lng: this.x * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * this.y))) * 180) / Math.PI })
  },
}))
vi.mock('../src/map/createMap', () => ({ prefersReducedMotion: () => true }))

const meta = (id: string, kind: 'sequential' | 'diverging') => ({ id, scale: { kind, transform: 'linear' } }) as IndicatorMeta
const catalog = { generated: '', indicators: [meta('pib', 'sequential'), meta('crecimiento', 'diverging')] }

it('solo se eleva con la preferencia y un indicador que no sea divergente', () => {
  expect([canExtrude(undefined), canExtrude(catalog.indicators[0]), canExtrude(catalog.indicators[1])]).toEqual([false, true, false])
  const extruded = (indicatorId: string | null, extrusion = true) => isExtruded({ catalog, indicatorId, extrusion })
  expect([extruded('pib'), extruded('pib', false), extruded('crecimiento'), extruded(null)]).toEqual([true, false, false, false])
})

it('la cámara solo se inclina si mira de frente y solo se endereza si nadie la ha movido', () => {
  expect([tiltFor(true, 0), tiltFor(true, 20), tiltFor(false, TILT), tiltFor(false, 45), tiltFor(false, 0)]).toEqual([TILT, null, 0, null, null])
  // A mitad de una inclinación nuestra, la que toque.
  expect([tiltFor(true, 12, true), tiltFor(false, 12, true)]).toEqual([TILT, 0])
})

describe('país bajo el puntero en 3D', () => {
  const box = (id: string, w: number, s: number, e: number, n: number) =>
    toShape(id, { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] })
  // Uno alto al sur, que tapa a uno plano que tiene detrás.
  const shapes = [box('BAJ', -5, 5, 5, 15), box('ALT', -5, -5, 5, 5)]
  const heights: Record<string, number> = { ALT: 1_500_000, BAJ: 0 }
  const height = (id: string) => heights[id]

  it('en plano manda el alto que tapa; por encima de él se ve el de detrás, y en el mar no hay nadie', () => {
    const at = (lat: number, lon = 0) => {
      const y = (l: number) => 0.5 - Math.log(Math.tan(Math.PI / 4 + (l * Math.PI) / 360)) / (2 * Math.PI)
      // Cámara a 6000 km de altura y 20° al sur.
      return firstHit(shapes, height, flatRay({ x: 0.5, y: y(-20) }, 6_000_000, { x: (lon + 180) / 360, y: y(lat) }))
    }
    expect([at(0), at(8), at(14), at(30), at(0, 20)]).toEqual(['ALT', 'ALT', 'BAJ', null, null])
    // De cerca las alturas bajan, y con ellas lo que tapa el alto.
    heights.ALT *= 0.1
    expect([at(0), at(8)]).toEqual(['ALT', 'BAJ'])
    heights.ALT *= 10
  })

  it('en el globo acierta en la tapa y también en lo que asoma fuera del disco', () => {
    // Cámara sobre el ecuador a 3 radios del centro, mirando a lon 0.
    const look = (cam: [number, number, number], to: [number, number, number]) => {
      const d = to.map((v, i) => v - cam[i])
      return globeRay(cam, d.map((v) => v / Math.hypot(...d)))
    }
    const hit = (cam: [number, number, number], to: [number, number, number]) => {
      const ray = look(cam, to)
      return ray && firstHit(shapes, height, ray)
    }
    expect(hit([0, 0, 3], [0, 0, 1])).toBe('ALT')
    expect(hit([0, 0, 3], [0, Math.sin(0.17), Math.cos(0.17)])).toBe('BAJ')
    expect(hit([0, 0, 3], [0.5, 0, Math.sqrt(0.75)])).toBeNull()
    // Con el país en el limbo: 1,1 radios queda por encima del suelo y por debajo de su tapa (1,235).
    expect(hit([3, 0, 0], [0, 0, 1.1])).toBe('ALT')
    expect(hit([3, 0, 0], [0, 0, 1.3])).toBeNull()
  })
})

describe('botón', () => {
  beforeAll(async () => {
    await i18n.use(initReactI18next).init({ resources: { es: { translation: es } }, lng: 'es', interpolation: { escapeValue: false } })
  })
  const html = (state: Partial<AppState>) => {
    Object.assign(useAppStore.getInitialState(), { catalog, extrusion: false, indicatorId: null, ...state })
    return renderToStaticMarkup(createElement(ExtrusionButton))
  }

  it('dice por qué no se puede, sin perder la preferencia', () => {
    expect(html({})).toContain(es.extrusion.noIndicator)
    const divergente = html({ indicatorId: 'crecimiento', extrusion: true })
    for (const s of [es.extrusion.diverging, 'aria-pressed="true"', 'aria-disabled="true"', 'aria-describedby=']) expect(divergente).toContain(s)
    const pib = html({ indicatorId: 'pib' })
    for (const s of ['aria-pressed="false"', 'aria-disabled="false"']) expect(pib).toContain(s)
    expect(pib).not.toContain('topbar__hint')
  })
})
