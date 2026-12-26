import { describe, expect, it, vi } from 'vitest'
import type * as maplibregl from 'maplibre-gl'
import { attachSelection } from '../src/map/selection'
import { useAppStore } from '../src/state/store'

// Mapa mínimo: feature-state con fusión de claves, como MapLibre, y manejadores por evento.
function fakeMap() {
  const states = new Map<string, Record<string, unknown>>()
  const handlers: Record<string, ((e?: unknown) => void)[]> = {}
  const canvas = { style: { cursor: '' } }
  const map = {
    style: { _loaded: true },
    getLayer: () => ({}),
    // País de cada píxel según su `y`; el 0 es mar.
    queryRenderedFeatures: ({ y }: { y: number }) => (y ? [{ id: ['JPN', 'IDN'][y - 1] }] : []),
    getSource: () => ({}),
    getCanvas: () => canvas,
    // El fake trata x < 0 como fuera del disco del globo.
    unproject: ([x, y]: number[]) => ({ x: Math.max(0, x), y }),
    project: (p: { x: number; y: number }) => p,
    getFeatureState: ({ id }: { id: string }) => states.get(id) ?? {},
    setFeatureState: ({ id }: { id: string }, s: Record<string, unknown>) => states.set(id, { ...states.get(id), ...s }),
    removeFeatureState: ({ id }: { id: string }, key: string) => delete states.get(id)?.[key],
    on: (ev: string, fn: () => void) => (handlers[ev] ??= []).push(fn),
    off: vi.fn(),
  }
  const fire = (ev: string, arg?: unknown) => handlers[ev]?.forEach((fn) => fn(arg))
  return { map: map as unknown as maplibregl.Map, states, fire, canvas }
}

describe('attachSelection', () => {
  it('un clic en un país lo selecciona, lo marca y lo resalta; sin país no cambia nada', () => {
    useAppStore.setState({ selectedCountry: null })
    const { map, states, fire, canvas } = fakeMap()
    const el = { dataset: {} } as HTMLElement
    const detach = attachSelection(map, el)

    fire('click', { point: { x: 1, y: 1 } })
    expect(useAppStore.getState().selectedCountry).toBe('JPN')
    expect(el.dataset.selected).toBe('JPN')
    expect(states.get('JPN')).toEqual({ selected: true })

    // El océano no toca la selección, ni un clic que ya se ha quedado un elemento de otra capa.
    fire('click', { point: { x: 1, y: 0 } })
    fire('click', { point: { x: 1, y: 2 }, defaultPrevented: true })
    expect(useAppStore.getState().selectedCountry).toBe('JPN')

    // Fuera del disco, el país del horizonte que devuelve MapLibre no se selecciona.
    fire('click', { point: { x: -1, y: 2 } })
    expect(useAppStore.getState().selectedCountry).toBe('JPN')

    useAppStore.getState().setSelectedCountry('FRA')
    expect(states.get('JPN')).toEqual({})
    expect(states.get('FRA')).toEqual({ selected: true })

    // Un cambio de tema borra el feature-state: se repone con `styledata`.
    states.clear()
    fire('styledata')
    expect(states.get('FRA')).toEqual({ selected: true })

    useAppStore.getState().setSelectedCountry(null)
    expect(el.dataset.selected).toBeUndefined()
    expect(states.get('FRA')).toEqual({})

    // El país señalado lo publica la coropleta.
    useAppStore.getState().setHoveredCountry('JPN')
    fire('mousemove')
    expect(canvas.style.cursor).toBe('pointer')
    useAppStore.getState().setHoveredCountry(null)
    fire('mouseout')
    expect(canvas.style.cursor).toBe('')
    detach()
  })
})
