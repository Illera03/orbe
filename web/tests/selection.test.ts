import { describe, expect, it, vi } from 'vitest'
import type * as maplibregl from 'maplibre-gl'
import { attachSelection } from '../src/map/selection'
import { FILL_LAYER } from '../src/map/choropleth'
import { useAppStore } from '../src/state/store'

// Mapa mínimo: feature-state con fusión de claves, como MapLibre, y manejadores por evento y capa.
function fakeMap() {
  const states = new Map<string, Record<string, unknown>>()
  const handlers: Record<string, ((e?: unknown) => void)[]> = {}
  const canvas = { style: { cursor: '' } }
  const map = {
    style: { _loaded: true },
    getSource: () => ({}),
    getCanvas: () => canvas,
    getFeatureState: ({ id }: { id: string }) => states.get(id) ?? {},
    setFeatureState: ({ id }: { id: string }, s: Record<string, unknown>) => states.set(id, { ...states.get(id), ...s }),
    removeFeatureState: ({ id }: { id: string }, key: string) => delete states.get(id)?.[key],
    on: (ev: string, ...rest: unknown[]) => (handlers[rest.length > 1 ? `${ev}:${rest[0]}` : ev] ??= []).push(rest.at(-1) as () => void),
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

    fire(`click:${FILL_LAYER}`, { features: [{ id: 'JPN' }] })
    expect(useAppStore.getState().selectedCountry).toBe('JPN')
    expect(el.dataset.selected).toBe('JPN')
    expect(states.get('JPN')).toEqual({ selected: true })

    // MapLibre no emite el clic de capa en el océano; aun así, sin país no se toca la selección.
    fire(`click:${FILL_LAYER}`, { features: [] })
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

    fire(`mouseenter:${FILL_LAYER}`)
    expect(canvas.style.cursor).toBe('pointer')
    fire(`mouseleave:${FILL_LAYER}`)
    expect(canvas.style.cursor).toBe('')
    detach()
  })
})
