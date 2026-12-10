import { describe, expect, it, vi } from 'vitest'
import type * as maplibregl from 'maplibre-gl'
import { attachChoropleth, NODATA_LAYER } from '../src/map/choropleth'
import { useAppStore } from '../src/state/store'
import type { IndicatorMeta } from '../src/state/data'

vi.mock('../src/state/data', () => ({
  loadIndicator: () => Promise.resolve({ id: 'x', years: [2000, 2001], values: { AAA: [1, 2], BBB: [3, null] } }),
}))
const updates = vi.hoisted(() => ({ n: 0 }))
vi.mock('../src/map/fps', () => ({ countFeatureStateUpdate: () => updates.n++ }))

// Mapa mínimo: guarda feature-state, visibilidad y manejadores.
function fakeMap() {
  const states = new Map<string, { color?: string }>()
  const handlers: Record<string, ((...a: unknown[]) => void)[]> = {}
  let visibility = 'none'
  // Imágenes registradas y visibilidad del rayado en el momento de registrarlas.
  const images = new Map<string, string>()
  const map = {
    hasImage: (id: string) => images.has(id),
    addImage: (id: string) => images.set(id, visibility),
    getPaintProperty: () => 'orbe-nodata-dark',
    style: { _loaded: true },
    getLayer: () => ({}),
    removeFeatureState: ({ id }: { id?: string }) => (id ? states.delete(id) : states.clear()),
    setFeatureState: ({ id }: { id: string }, s: { color: string }) => states.set(id, s),
    getFeatureState: ({ id }: { id: string }) => states.get(id) ?? {},
    setLayoutProperty: (_l: string, _p: string, v: string) => (visibility = v),
    getLayoutProperty: () => visibility,
    on: (ev: string, ...rest: unknown[]) => (handlers[ev] ??= []).push(rest.at(-1) as () => void),
    off: vi.fn(),
    once: (ev: string, fn: () => void) => (handlers[ev] ??= []).push(fn),
  }
  const fire = (ev: string, arg?: unknown) => handlers[ev]?.splice(0).forEach((fn) => fn(arg))
  return { map: map as unknown as maplibregl.Map, states, fire, images, visibility: () => visibility }
}

const meta = { id: 'x', years: [2000, 2001], latestYear: 2001, file: 'x.json', scale: { kind: 'sequential', transform: 'linear', palette: 'viridis' } }
const flush = () => new Promise((r) => setTimeout(r, 0))

describe('attachChoropleth', () => {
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
    const run = (now: number) => frames.splice(0).forEach((fn) => fn(now))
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
  })
})
