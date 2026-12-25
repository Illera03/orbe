import { describe, expect, it, vi } from 'vitest'
import type * as maplibregl from 'maplibre-gl'
import { attachChoropleth, MAX_HEIGHT, NODATA_LAYER, shownYear } from '../src/map/choropleth'
import { useAppStore } from '../src/state/store'
import type { IndicatorMeta } from '../src/state/data'

vi.mock('../src/state/data', () => ({
  loadIndicator: vi.fn(() => Promise.resolve({ id: 'x', years: [2000, 2001], values: { AAA: [1, 2], BBB: [3, null] } } as unknown)),
}))
const updates = vi.hoisted(() => ({ n: 0 }))
vi.mock('../src/map/fps', () => ({ countFeatureStateUpdate: () => updates.n++ }))

// Mapa mínimo: guarda feature-state, visibilidad y manejadores.
function fakeMap() {
  const states = new Map<string, { color?: string; height?: number; selected?: boolean }>()
  const handlers: Record<string, ((...a: unknown[]) => void)[]> = {}
  let visibility = 'none'
  // Imágenes registradas y visibilidad del rayado en el momento de registrarlas.
  const images = new Map<string, string>()
  const view = { zoom: 0 }
  const map = {
    hasImage: (id: string) => images.has(id),
    addImage: (id: string) => images.set(id, visibility),
    getPaintProperty: () => 'orbe-nodata-dark',
    style: { _loaded: true },
    getLayer: () => ({}),
    // Como MapLibre: con `key` solo se borra esa clave (y el país, si se queda vacío); `setFeatureState` fusiona claves.
    removeFeatureState: ({ id }: { id?: string }, key?: string) => {
      if (!id) return states.clear()
      if (!key) return states.delete(id)
      delete (states.get(id) as Record<string, unknown> | undefined)?.[key]
      if (states.has(id) && !Object.keys(states.get(id)!).length) states.delete(id)
    },
    setFeatureState: ({ id }: { id: string }, s: { color: string }) => states.set(id, { ...states.get(id), ...s }),
    getFeatureState: ({ id }: { id: string }) => states.get(id) ?? {},
    setLayoutProperty: (_l: string, _p: string, v: string) => (visibility = v),
    getLayoutProperty: () => visibility,
    on: (ev: string, ...rest: unknown[]) => (handlers[ev] ??= []).push(rest.at(-1) as () => void),
    getContainer: () => ({ clientWidth: 1280, clientHeight: 800 }),
    getVerticalFieldOfView: () => 36.87,
    getCenter: () => ({ lat: 0 }),
    getZoom: () => view.zoom,
    off: vi.fn(),
    triggerRepaint: vi.fn(),
    once: (ev: string, fn: () => void) => (handlers[ev] ??= []).push(fn),
  }
  const fire = (ev: string, arg?: unknown) => handlers[ev]?.splice(0).forEach((fn) => fn(arg))
  return { map: map as unknown as maplibregl.Map, view, states, fire, images, visibility: () => visibility }
}

const meta = { id: 'x', years: [2000, 2001], latestYear: 2001, file: 'x.json', scale: { kind: 'sequential', transform: 'linear', palette: 'viridis' } }
const flush = () => new Promise((r) => setTimeout(r, 0))

describe('attachChoropleth', () => {
  it('con un indicador en burbujas deja la tierra lisa donde hay dato y publica el año que se ve', async () => {
    const { map, states } = fakeMap()
    useAppStore.setState({ catalog: { generated: '', indicators: [{ ...meta, layer: 'bubbles' } as unknown as IndicatorMeta] }, indicatorId: null, year: null })
    const detach = attachChoropleth(map, { dataset: {} } as HTMLElement)
    useAppStore.getState().setIndicator('x')
    await vi.waitFor(() => expect(Object.fromEntries(states)).toEqual({ AAA: { color: 'land' } }))
    expect(shownYear.getState().year).toBe(2001)
    useAppStore.getState().setYear(2000)
    await flush()
    expect([[...states.keys()], shownYear.getState().year]).toEqual([['AAA', 'BBB'], 2000])
    detach()
    expect(shownYear.getState().year).toBeNull()
  })

  it('en 3D eleva desde cero y en proporción al mayor de todos los años, también las burbujas, y al volver lo quita', async () => {
    const { map, states, fire, view } = fakeMap()
    const el = { dataset: {} } as HTMLElement
    const bubbles = { ...meta, layer: 'bubbles' } as unknown as IndicatorMeta
    useAppStore.setState({ catalog: { generated: '', indicators: [bubbles] }, indicatorId: 'x', year: 2001, selectedCountry: 'AAA', extrusion: true })
    const detach = attachChoropleth(map, el)
    // El máximo, 3, es de 2000: en 2001 AAA vale 2 y BBB no tiene dato.
    await vi.waitFor(() => expect(states.get('AAA')).toEqual({ selected: true, color: expect.stringMatching(/^#|rgb/), height: MAX_HEIGHT * (2 / 3) }))
    expect(states.has('BBB')).toBe(false)
    fire('idle')
    expect([el.dataset.choropleth, el.dataset.extruded]).toEqual(['x:2001', '1'])
    useAppStore.getState().setYear(2000)
    await flush()
    expect(states.get('BBB')!.height).toBe(MAX_HEIGHT)
    // De cerca bajan todas por igual: siguen en proporción.
    view.zoom = 5
    fire('moveend', { type: 'moveend' })
    const { height } = states.get('BBB')!
    expect(height).toBeLessThan(MAX_HEIGHT / 4)
    expect(states.get('AAA')!.height).toBeCloseTo(height! / 3)
    useAppStore.getState().setExtrusion(false)
    expect(Object.fromEntries(states)).toEqual({ AAA: { selected: true, color: 'land' }, BBB: { color: 'land' } })
    fire('idle')
    expect(el.dataset.extruded).toBeUndefined()
    detach()
    useAppStore.setState({ selectedCountry: null })
  })

  it('pinta el año activo, muestra el rayado y lo quita sin indicador', async () => {
    const { map, states, fire, images, visibility } = fakeMap()
    const el = { dataset: {} } as HTMLElement
    useAppStore.setState({ catalog: { generated: '', indicators: [meta as unknown as IndicatorMeta] }, indicatorId: null, year: null })
    const detach = attachChoropleth(map, el)
    expect(visibility()).toBe('none')

    useAppStore.getState().setIndicator('x')
    // 2001: BBB no tiene dato, así que solo AAA lleva color (la escala llega con import() dinámico).
    await vi.waitFor(() => expect([...states.keys()]).toEqual(['AAA']))
    expect(visibility()).toBe('visible')
    // El rayado se registra antes de mostrar su capa, no a la espera de `styleimagemissing`.
    expect([...images]).toEqual([['orbe-nodata-dark', 'none']])
    fire('idle')
    expect(el.dataset.choropleth).toBe('x:2001')

    useAppStore.getState().setYear(2000)
    await flush()
    expect([...states.keys()]).toEqual(['AAA', 'BBB'])

    // Un setStyle que borra el feature-state se repinta en el siguiente styledata.
    states.clear()
    map.setLayoutProperty(NODATA_LAYER, 'visibility', 'none')
    fire('styledata')
    expect(states.size).toBe(2)
    expect(visibility()).toBe('visible')

    useAppStore.setState({ indicatorId: null, year: null })
    await flush()
    expect(states.size).toBe(0)
    expect(visibility()).toBe('none')
    expect(el.dataset.choropleth).toBeUndefined()
    detach()
  })

  it('la transición de año quita el color de un país sin dato pero no su selección', async () => {
    const { map, states, fire } = fakeMap()
    const el = { dataset: {} } as HTMLElement
    useAppStore.setState({
      catalog: { generated: '', indicators: [meta as unknown as IndicatorMeta] },
      indicatorId: null,
      year: null,
      selectedCountry: 'BBB',
    })
    const detach = attachChoropleth(map, el)
    useAppStore.setState({ indicatorId: 'x', year: 2000 })
    await vi.waitFor(() => expect(states.get('BBB')).toMatchObject({ selected: true, color: expect.any(String) }))
    fire('idle')

    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => frames.push(fn))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    // BBB no tiene dato en 2001: a mitad de la transición pierde el color.
    useAppStore.getState().setYear(2001)
    await flush()
    for (let f = 0; f <= 40; f++) frames.splice(0).forEach((fn) => fn(performance.now() + f * 1000))
    expect(states.get('BBB')).toEqual({ selected: true })
    detach()
    useAppStore.setState({ selectedCountry: null })
    vi.unstubAllGlobals()
  })

  it('al cambiar solo el año interpola a ≤ 30 tandas por segundo y marca el año entero al terminar', async () => {
    const { map, states, fire } = fakeMap()
    const el = { dataset: {} } as HTMLElement
    useAppStore.setState({ catalog: { generated: '', indicators: [meta as unknown as IndicatorMeta] }, indicatorId: null, year: null })
    const detach = attachChoropleth(map, el)
    useAppStore.getState().setIndicator('x')
    await vi.waitFor(() => expect([...states.keys()]).toEqual(['AAA']))
    fire('idle')

    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => frames.push(fn))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => clock)
    const run = (now: number) => {
      clock = now
      frames.splice(0).forEach((fn) => fn(now))
    }
    const before = updates.n
    useAppStore.getState().setYear(2000)
    await flush()
    expect(el.dataset.choropleth).toBeUndefined()
    // 60 Hz: 2001 → 2000 en 500 ms. BBB no tiene dato en 2001: salta a mitad de camino en vez de interpolar.
    for (let f = 0; f <= 12; f++) run(f * (1000 / 60))
    expect(states.has('BBB')).toBe(false)
    for (let f = 13; f <= 40; f++) run(f * (1000 / 60))
    expect(states.has('BBB')).toBe(true)
    expect(frames).toHaveLength(0)
    expect(updates.n - before).toBeLessThanOrEqual(16)
    fire('idle')
    expect(el.dataset.choropleth).toBe('x:2000')

    // Con prefers-reduced-motion, salto directo al año entero.
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    useAppStore.getState().setYear(2001)
    await flush()
    expect(frames).toHaveLength(0)
    expect([...states.keys()]).toEqual(['AAA'])
    detach()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('con el año cambiando cada 10 ms el color avanza y no pasa de ≈ 30 tandas por segundo', async () => {
    const years = Array.from({ length: 101 }, (_, i) => 2000 + i)
    const values = { AAA: years.map((_, i) => i), BBB: years.map(() => 0), CCC: years.map(() => 100) }
    const { loadIndicator } = await import('../src/state/data')
    vi.mocked(loadIndicator).mockResolvedValueOnce({ id: 'y', years, values })
    const ymeta = { ...meta, id: 'y', years, latestYear: 2100, scale: { ...meta.scale, domain: [0, 100] } }
    const { map, states, fire } = fakeMap()
    const el = { dataset: {} } as HTMLElement
    useAppStore.setState({ catalog: { generated: '', indicators: [ymeta as unknown as IndicatorMeta] }, indicatorId: null, year: null })
    const detach = attachChoropleth(map, el)
    useAppStore.getState().setIndicator('y')
    await vi.waitFor(() => expect(states.size).toBe(3))
    fire('idle')
    useAppStore.getState().setYear(2000)
    await flush()
    const start = states.get('AAA')!.color

    const frames: FrameRequestCallback[] = []
    let clock = 0
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => frames.push(fn))
    // Solo hay un bucle de rAF pendiente a la vez: cancelar es vaciar la cola.
    vi.stubGlobal('cancelAnimationFrame', () => (frames.length = 0))
    vi.spyOn(performance, 'now').mockImplementation(() => clock)
    const before = updates.n
    // 1 s a 120 Hz con un año más cada 10 ms (como arrastrar el deslizador).
    for (let ms = 0; ms <= 1000; ms++) {
      clock = ms
      if (ms % 10 === 0) useAppStore.setState({ year: 2001 + ms / 10 })
      if (ms % 8 === 0) frames.splice(0).forEach((fn) => fn(ms))
    }
    expect(updates.n - before).toBeLessThanOrEqual(31)
    expect(updates.n - before).toBeGreaterThanOrEqual(25)
    expect(states.get('AAA')!.color).not.toBe(start)
    detach()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
})
