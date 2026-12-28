import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Catalog, IndicatorMeta, Layer } from '../src/state/data'

/** Historial de mentira: entradas, posición y `popstate` como en el navegador. */
function fakeBrowser(start: string, languages = ['es-ES']) {
  const entries = [start]
  const states: unknown[] = [null]
  let index = 0
  const listeners = new Set<() => void>()
  const location = { pathname: '/orbe/', search: '', hash: '' }
  const go = () => {
    const url = new URL(entries[index], 'https://x.test')
    Object.assign(location, { pathname: url.pathname, search: url.search, hash: url.hash })
  }
  go()
  const history = {
    get state() {
      return states[index]
    },
    pushState: (state: unknown, __: string, url: string) => {
      entries.splice(index + 1, Infinity, url)
      states.splice(index + 1, Infinity, structuredClone(state))
      index++
      go()
    },
    replaceState: (state: unknown, __: string, url: string) => {
      states[index] = structuredClone(state)
      entries[index] = url
      go()
    },
  }
  const move = (by: number) => {
    index += by
    go()
    listeners.forEach((l) => l())
  }
  const back = () => move(-1)
  const forward = () => move(1)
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
  return { entries, back, forward, push, current: () => entries[index] }
}

const meta = (id: string) => ({ id, years: [1960, 2023], latestYear: 2023 }) as IndicatorMeta
const catalog = { generated: '', indicators: [meta('poblacion'), meta('densidad')] } as Catalog

async function load() {
  vi.resetModules()
  const { useAppStore } = await import('../src/state/store')
  const sync = await import('../src/state/urlSync')
  const stop = sync.startUrlSync()
  return { store: useAppStore, openLink: sync.openLink, commitYear: sync.commitYear, withoutHistory: sync.withoutHistory, stop }
}

let stop = () => {}
beforeEach(() => {
  vi.stubEnv('BASE_URL', '/orbe/')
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

  it('openLink: una sola entrada con todo el estado, aunque el mapa publique la cámara al colocarse; conserva idioma y cámara', async () => {
    const b = fakeBrowser('/orbe/?idioma=en')
    const app = await load()
    const { initIndicator } = await import('../src/state/store')
    await initIndicator()
    const camera = { lon: 1, lat: 2, zoom: 3, bearing: 0, pitch: 0 }
    app.store.getState().setCamera(camera)
    // El mapa se conecta antes que la URL y publica la cámara dentro del mismo aviso del store.
    app.stop()
    const offMap = app.store.subscribe((s, prev) => {
      if (s.camera?.lon === 75 && s.camera !== prev.camera) s.setCamera({ ...s.camera, lon: 75.001 })
    })
    const { startUrlSync } = await import('../src/state/urlSync')
    const stopSync = startUrlSync()
    stop = () => {
      offMap()
      stopSync()
    }
    app.openLink('?indicador=densidad')
    expect(b.entries).toEqual(['/orbe/?cam=1,2,3,0,0&idioma=en', '/orbe/?indicador=densidad&cam=1,2,3,0,0&idioma=en'])
    app.openLink('?indicador=poblacion&cam=75,30,1.7,0,0')
    expect(b.entries).toHaveLength(3)
    expect(b.current()).toBe('/orbe/?indicador=poblacion&cam=75.001,30,1.7,0,0&idioma=en')
    b.back()
    expect(app.store.getState().indicatorId).toBe('densidad')
    b.back()
    expect(app.store.getState().indicatorId).toBeNull()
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

  it('idioma en la raíz: siempre en la URL, y al cambiarlo pasa a la ruta; la URL manda sobre el navegador; una entrada sin idioma mantiene el actual', async () => {
    const b = fakeBrowser('/orbe/?idioma=es&indicador=poblacion', ['en-US'])
    const app = await load()
    stop = app.stop
    expect(app.store.getState().language).toBe('es')
    const { initIndicator } = await import('../src/state/store')
    await initIndicator()
    app.store.getState().setLanguage('en')
    expect(b.current()).toBe('/orbe/en/?indicador=poblacion')
    // Enlace antiguo sin idioma, abierto por historial: no cambia el idioma.
    b.push('/orbe/?indicador=densidad')
    expect([app.store.getState().indicatorId, app.store.getState().language]).toEqual(['densidad', 'en'])
  })

  it('idioma en la ruta: cambiarlo es una entrada que conserva el estado; «atrás» restaura los dos', async () => {
    const b = fakeBrowser('/orbe/es/?indicador=poblacion&anio=2000&fps=1', ['en-US'])
    const app = await load()
    stop = app.stop
    const { initIndicator } = await import('../src/state/store')
    await initIndicator()
    app.store.getState().setLanguage('en')
    app.store.getState().setSelectedCountry('ESP')
    expect(b.entries).toEqual([
      '/orbe/es/?indicador=poblacion&anio=2000&fps=1',
      '/orbe/en/?indicador=poblacion&anio=2000&fps=1',
      '/orbe/en/?indicador=poblacion&anio=2000&pais=ESP&fps=1',
    ])
    b.back()
    expect(app.store.getState().language).toBe('en')
    b.back()
    expect([app.store.getState().language, app.store.getState().year]).toEqual(['es', 2000])
  })

  it('`idioma` manda sobre la ruta, que se corrige sin crear una entrada', async () => {
    const b = fakeBrowser('/orbe/es/?idioma=en')
    const app = await load()
    stop = app.stop
    const { initIndicator } = await import('../src/state/store')
    await initIndicator()
    expect(b.entries).toEqual(['/orbe/en/'])
  })
})

describe('capas y extrusión', () => {
  const live = {
    type: 'live',
    refreshSeconds: 300,
    defaultVariant: 'dia',
    variants: [{ id: 'dia' }, { id: 'semana' }],
  }
  const layers = [{ id: 'terremotos', data: live }, { id: 'rios', data: { type: 'pmtiles' } }] as Layer[]
  const bubbles = { ...meta('poblacion'), layer: 'bubbles' } as IndicatorMeta
  const choropleth = { ...meta('densidad'), layer: 'choropleth' } as IndicatorMeta
  let layersOk = true

  beforeEach(() => {
    layersOk = true
    vi.stubGlobal('fetch', async (url: string) =>
      url.endsWith('layers.json')
        ? { ok: layersOk, status: 500, json: async () => ({ generated: '', layers }) }
        : { ok: true, json: async () => ({ generated: '', indicators: [bubbles, choropleth] }) },
    )
  })

  async function start(url: string) {
    const b = fakeBrowser(url)
    const app = await load()
    stop = app.stop
    const { initIndicator, initLayers } = await import('../src/state/store')
    await initIndicator()
    return { b, initLayers, get: app.store.getState }
  }

  it('un enlace reproduce la vista sin crear entradas', async () => {
    const url = '/orbe/?indicador=densidad&idioma=es&capas=terremotos:semana,poblacion&extrusion=1'
    const { b, get, initLayers } = await start(url)
    await initLayers()
    expect([get().overlays, get().overlayVariants, get().extrusion]).toEqual([
      ['terremotos', 'poblacion'],
      { terremotos: 'semana' },
      true,
    ])
    expect(b.entries).toEqual([url])
  })

  it('ids y variantes desconocidos, coropletas y el principal se quitan sin tocar el resto ni el historial', async () => {
    const { b, get, initLayers } = await start(
      '/orbe/?indicador=poblacion&capas=nada:x,terremotos:siglo,densidad,poblacion,rios:dia',
    )
    // Sin capas todavía: solo cae lo que el catálogo ya descarta.
    expect(get().overlays).toEqual(['nada', 'terremotos', 'rios'])
    await initLayers()
    expect([get().overlays, get().overlayVariants]).toEqual([['terremotos', 'rios'], {}])
    expect(b.entries).toEqual(['/orbe/?indicador=poblacion&idioma=es&capas=terremotos,rios'])
    get().toggleOverlay('nada')
    get().toggleOverlay('densidad')
    get().toggleOverlay('poblacion')
    get().setOverlayVariant('terremotos', 'siglo')
    get().setOverlayVariant('rios', 'dia')
    expect([get().overlays, get().overlayVariants]).toEqual([['terremotos', 'rios'], {}])
    expect(b.entries).toHaveLength(1)
  })

  it('cada cambio crea una entrada y «atrás» lo deshace', async () => {
    const { b, get, initLayers } = await start('/orbe/?indicador=densidad')
    await initLayers()
    get().toggleOverlay('poblacion')
    get().toggleOverlay('terremotos')
    get().setOverlayVariant('terremotos', 'semana')
    get().setExtrusion(true)
    get().setIndicator('poblacion')
    expect(b.entries).toEqual([
      '/orbe/?indicador=densidad&idioma=es',
      '/orbe/?indicador=densidad&idioma=es&capas=poblacion',
      '/orbe/?indicador=densidad&idioma=es&capas=poblacion,terremotos',
      '/orbe/?indicador=densidad&idioma=es&capas=poblacion,terremotos:semana',
      '/orbe/?indicador=densidad&idioma=es&capas=poblacion,terremotos:semana&extrusion=1',
      '/orbe/?indicador=poblacion&idioma=es&capas=terremotos:semana&extrusion=1',
    ])
    b.back()
    expect([get().indicatorId, get().overlays]).toEqual(['densidad', ['poblacion', 'terremotos']])
    b.back()
    expect(get().extrusion).toBe(false)
    b.back()
    expect(get().overlayVariants).toEqual({})
    b.back()
    b.back()
    expect(get().overlays).toEqual([])
    expect(b.entries).toHaveLength(6)
  })

  it('la ficha de un elemento va en el historial como la de país, sin salir en la URL', async () => {
    const { b, get, initLayers } = await start('/orbe/?capas=terremotos')
    await initLayers()
    const { useOverlayStore } = await import('../src/map/overlays')
    const feature = (m: number) => ({ layer: 'terremotos', properties: { m } })
    const selected = () => useOverlayStore.getState().selected
    // Lo que hace App: una sola ficha a la vez.
    const elegir = (m: number) => {
      useOverlayStore.setState({ selected: feature(m) })
      if (get().selectedCountry) get().setSelectedCountry(null)
    }
    const url = '/orbe/?idioma=es&capas=terremotos'
    elegir(1)
    expect(b.entries).toEqual([url, url])
    b.back()
    expect(selected()).toBeNull()
    b.forward()
    expect(selected()).toEqual(feature(1))

    // País, punto y país: una entrada cada uno, y «atrás» los deshace.
    get().setSelectedCountry('ESP')
    useOverlayStore.setState({ selected: null })
    elegir(2)
    expect(b.entries).toEqual([url, url, '/orbe/?pais=ESP&idioma=es&capas=terremotos', url])
    // La cámara reescribe la entrada sin perderla; otro cambio la conserva.
    get().setCamera({ lon: 1, lat: 2, zoom: 3, bearing: 0, pitch: 0 })
    get().setExtrusion(true)
    b.back()
    expect(selected()).toEqual(feature(2))
    b.back()
    expect([selected(), get().selectedCountry]).toEqual([null, 'ESP'])
    b.back()
    expect([selected(), get().selectedCountry]).toEqual([feature(1), null])

    // Recargar en esa entrada la vuelve a abrir.
    stop()
    useOverlayStore.setState({ selected: null })
    stop = (await import('../src/state/urlSync')).startUrlSync()
    expect(selected()).toEqual(feature(1))

    // Cerrarla crea su entrada, como la de país; si se cierra porque falla su capa, no.
    useOverlayStore.setState({ selected: null })
    expect(b.entries).toHaveLength(3)
    elegir(3)
    expect(b.entries).toHaveLength(4)
    useOverlayStore.setState({ failed: ['terremotos'] })
    useOverlayStore.setState({ selected: null })
    expect(b.entries).toHaveLength(4)
    // Con la capa oculta por un fallo no se abre la ficha de algo que no se ve.
    b.back()
    b.back()
    expect(selected()).toBeNull()
  })

  it('la ficha de un flujo convive con el país elegido; elegir otro la cierra, en una sola entrada', async () => {
    const { b, get, initLayers } = await start('/orbe/?capas=terremotos&pais=ESP')
    await initLayers()
    const { useOverlayStore } = await import('../src/map/overlays')
    const flow = { layer: 'terremotos', properties: { value: 1 }, flow: true as const }
    const state = () => [useOverlayStore.getState().selected, get().selectedCountry]
    const n = b.entries.length
    useOverlayStore.setState({ selected: flow })
    expect(b.entries).toHaveLength(n + 1)
    expect(b.current()).toContain('pais=ESP')
    b.back()
    expect(state()).toEqual([null, 'ESP'])
    b.forward()
    expect(state()).toEqual([flow, 'ESP'])

    // Desde el buscador: primero cambia el país y después App cierra la ficha.
    get().setSelectedCountry('FRA')
    useOverlayStore.setState({ selected: null })
    expect(b.entries).toHaveLength(n + 2)
    b.back()
    expect(state()).toEqual([flow, 'ESP'])
    b.forward()
    expect(state()).toEqual([null, 'FRA'])
  })

  it('volver a la variante por defecto o quitar la capa limpia la URL', async () => {
    const { b, get, initLayers } = await start('/orbe/?capas=terremotos:semana,rios')
    await initLayers()
    get().setOverlayVariant('terremotos', 'dia')
    expect(b.current()).toBe('/orbe/?idioma=es&capas=terremotos,rios')
    get().setOverlayVariant('terremotos', 'semana')
    get().toggleOverlay('terremotos')
    expect([get().overlays, get().overlayVariants]).toEqual([['rios'], {}])
    expect(b.current()).toBe('/orbe/?idioma=es&capas=rios')
  })

  it('si layers.json falla: avisa, conserva `capas=` y al reintentar se recupera', async () => {
    layersOk = false
    const { b, get, initLayers } = await start('/orbe/?capas=terremotos:semana')
    await initLayers()
    expect([get().layers, get().loadErrors]).toEqual([null, ['layers']])
    get().setIndicator('densidad')
    expect(b.current()).toBe('/orbe/?indicador=densidad&idioma=es&capas=terremotos:semana')
    b.back()
    expect(b.current()).toBe('/orbe/?idioma=es&capas=terremotos:semana')
    layersOk = true
    await initLayers()
    expect([get().loadErrors, get().overlays, get().overlayVariants]).toEqual([[], ['terremotos'], { terremotos: 'semana' }])
  })

  it('si layers.json falla y nadie pedía capas no hay aviso, salvo al abrirlas', async () => {
    layersOk = false
    const { get, initLayers } = await start('/orbe/?capas=poblacion')
    await initLayers()
    expect([get().loadErrors, get().overlays]).toEqual([[], ['poblacion']])
    await initLayers(true)
    expect(get().loadErrors).toEqual(['layers'])
  })
})
