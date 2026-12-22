import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Catalog, IndicatorMeta } from '../src/state/data'

/** Historial de mentira: entradas, posición y `popstate` como en el navegador. */
function fakeBrowser(start: string, languages = ['es-ES']) {
  const entries = [start]
  let index = 0
  const listeners = new Set<() => void>()
  const location = { pathname: '/orbe/', search: '', hash: '' }
  const go = () => {
    const url = new URL(entries[index], 'https://x.test')
    Object.assign(location, { pathname: url.pathname, search: url.search, hash: url.hash })
  }
  go()
  const history = {
    state: null,
    pushState: (_: unknown, __: string, url: string) => {
      entries.splice(index + 1, Infinity, url)
      index++
      go()
    },
    replaceState: (_: unknown, __: string, url: string) => {
      entries[index] = url
      go()
    },
  }
  const back = () => {
    index--
    go()
    listeners.forEach((l) => l())
  }
  vi.stubGlobal('location', location)
  vi.stubGlobal('history', history)
  vi.stubGlobal('addEventListener', (_: string, l: () => void) => listeners.add(l))
  vi.stubGlobal('removeEventListener', (_: string, l: () => void) => listeners.delete(l))
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  vi.stubGlobal('navigator', { languages })
  const push = (url: string) => {
    history.pushState(null, '', url)
    listeners.forEach((l) => l())
  }
  return { entries, back, push, current: () => entries[index] }
}

const meta = (id: string) => ({ id, years: [1960, 2023], latestYear: 2023 }) as IndicatorMeta
const catalog = { generated: '', indicators: [meta('poblacion'), meta('densidad')] } as Catalog

async function load() {
  vi.resetModules()
  const { useAppStore } = await import('../src/state/store')
  const sync = await import('../src/state/urlSync')
  const stop = sync.startUrlSync()
  return { store: useAppStore, commitYear: sync.commitYear, withoutHistory: sync.withoutHistory, stop }
}

let stop = () => {}
beforeEach(() => {
  vi.stubGlobal('fetch', () => Promise.resolve({ ok: true, json: () => Promise.resolve(catalog) }))
})
afterEach(() => {
  stop()
  vi.unstubAllGlobals()
})

describe('urlSync', () => {
  it('lee la URL al cargar y la normaliza sin crear entradas', async () => {
    const b = fakeBrowser('/orbe/?fps=1&idioma=en&proyeccion=plano&pais=fra&indicador=densidad&anio=1999&modo=x')
    const app = await load()
    stop = app.stop
    const s = app.store.getState()
    expect([s.language, s.projection, s.selectedCountry, s.mode]).toEqual(['en', 'mercator', 'FRA', 'explorar'])
    const { initIndicator } = await import('../src/state/store')
    await initIndicator()
    expect([app.store.getState().indicatorId, app.store.getState().year]).toEqual(['densidad', 1999])
    expect(b.entries).toEqual(['/orbe/?indicador=densidad&anio=1999&pais=FRA&idioma=en&proyeccion=plano&fps=1'])
  })

  it('cambios discretos: una entrada cada uno; atrás los deshace', async () => {
    const b = fakeBrowser('/orbe/')
    const app = await load()
    stop = app.stop
    const { initIndicator } = await import('../src/state/store')
    await initIndicator()
    const s = app.store.getState()
    s.setIndicator('poblacion')
    s.setSelectedCountry('ESP')
    s.setProjection('mercator')
    expect(b.entries).toEqual([
      '/orbe/?idioma=es',
      '/orbe/?indicador=poblacion&idioma=es',
      '/orbe/?indicador=poblacion&pais=ESP&idioma=es',
      '/orbe/?indicador=poblacion&pais=ESP&idioma=es&proyeccion=plano',
    ])
    b.back()
    expect(app.store.getState().projection).toBe('globe')
    b.back()
    expect(app.store.getState().selectedCountry).toBeNull()
    expect(b.entries).toHaveLength(4)
  })

  it('withoutHistory: quitar un país inexistente reescribe la entrada y «atrás» sale de verdad', async () => {
    const b = fakeBrowser('/orbe/?idioma=es')
    const app = await load()
    stop = app.stop
    const { initIndicator } = await import('../src/state/store')
    await initIndicator()
    b.push('/orbe/?pais=XXX&idioma=es')
    expect(app.store.getState().selectedCountry).toBe('XXX')
    app.withoutHistory(() => app.store.getState().setSelectedCountry(null))
    expect(b.entries).toEqual(['/orbe/?idioma=es', '/orbe/?idioma=es'])
    // Lo siguiente vuelve a crear entradas.
    app.store.getState().setSelectedCountry('ESP')
    expect(b.entries).toHaveLength(3)
  })

  it('arrastrar el año deja una sola entrada; la cámara solo reescribe la actual', async () => {
    const b = fakeBrowser('/orbe/?indicador=poblacion&anio=1960')
    const app = await load()
    stop = app.stop
    const { initIndicator } = await import('../src/state/store')
    await initIndicator()
    const s = app.store.getState()
    for (let y = 1961; y <= 2000; y++) s.setYear(y)
    expect(b.entries).toEqual(['/orbe/?indicador=poblacion&anio=2000&idioma=es'])
    app.commitYear()
    expect(b.entries).toEqual([
      '/orbe/?indicador=poblacion&anio=1960&idioma=es',
      '/orbe/?indicador=poblacion&anio=2000&idioma=es',
    ])
    s.setCamera({ lon: 10, lat: 20, zoom: 3, bearing: 0, pitch: 0 })
    expect(b.entries).toHaveLength(2)
    expect(b.current()).toBe('/orbe/?indicador=poblacion&anio=2000&cam=10,20,3,0,0&idioma=es')
    b.back()
    expect([app.store.getState().year, app.store.getState().camera]).toEqual([1960, null])
  })

  it('idioma: siempre en la URL; la URL manda sobre el navegador; una entrada sin idioma mantiene el actual', async () => {
    const b = fakeBrowser('/orbe/?idioma=es&indicador=poblacion', ['en-US'])
    const app = await load()
    stop = app.stop
    expect(app.store.getState().language).toBe('es')
    const { initIndicator } = await import('../src/state/store')
    await initIndicator()
    app.store.getState().setLanguage('en')
    expect(b.current()).toBe('/orbe/?indicador=poblacion&idioma=en')
    // Enlace antiguo sin idioma, abierto por historial: no cambia el idioma.
    b.push('/orbe/?indicador=densidad')
    expect([app.store.getState().indicatorId, app.store.getState().language]).toEqual(['densidad', 'en'])
  })
})
