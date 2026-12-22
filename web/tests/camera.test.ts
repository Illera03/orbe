import { describe, expect, it, vi } from 'vitest'
import type * as maplibregl from 'maplibre-gl'
import { attachCamera, cameraOf } from '../src/map/camera'
import { useAppStore } from '../src/state/store'

const flyToBounds = vi.hoisted(() => vi.fn())
vi.mock('../src/map/globe', () => ({ flyToBounds }))
vi.mock('../src/ui/countryIndex', () => ({
  loadCountries: () => Promise.resolve([{ a3: 'FJI', a2: 'FJ', bbox: [177.28, -18.29, -179.79, -16.02] }]),
}))

function fakeMap(lng = 0) {
  const handlers: Record<string, (() => void)[]> = {}
  const map = {
    getCenter: () => ({ wrap: () => ({ lng: lng > 180 ? lng - 360 : lng, lat: 12.345678 }) }),
    getZoom: () => 3.14159,
    getBearing: () => 10.06,
    getPitch: () => 0,
    jumpTo: vi.fn(),
    on: (ev: string, fn: () => void) => (handlers[ev] ??= []).push(fn),
    off: vi.fn(),
  }
  const fire = (ev: string) => handlers[ev]?.forEach((fn) => fn())
  return { map, fire }
}
const flush = () => new Promise((r) => setTimeout(r, 0))

describe('cameraOf', () => {
  it('redondea como la URL y da la vuelta a la longitud', () => {
    const { map } = fakeMap(190.1234)
    expect(cameraOf(map as unknown as maplibregl.Map)).toEqual({ lon: -169.877, lat: 12.346, zoom: 3.14, bearing: 10.1, pitch: 0 })
  })
})

describe('attachCamera', () => {
  it('publica al soltar salvo girando, aplica la cámara de atrás/adelante y vuela al país seleccionado', async () => {
    useAppStore.setState({ camera: null, selectedCountry: null })
    const { map, fire } = fakeMap()
    let spinning = true
    const stopSpin = vi.fn()
    const detach = attachCamera(map as unknown as maplibregl.Map, () => spinning, stopSpin)

    fire('moveend')
    expect(useAppStore.getState().camera).toBeNull()
    spinning = false
    fire('moveend')
    expect(useAppStore.getState().camera).toMatchObject({ lon: 0, lat: 12.346 })
    // La cámara que publica él mismo no se vuelve a aplicar.
    expect(map.jumpTo).not.toHaveBeenCalled()

    useAppStore.getState().setSelectedCountry('FJI')
    await flush()
    expect(stopSpin).toHaveBeenCalled()
    expect(flyToBounds).toHaveBeenCalledWith([177.28, -18.29, -179.79, -16.02])

    // Atrás en el historial: llegan país y cámara a la vez; se aplica la cámara y no hay vuelo.
    flyToBounds.mockClear()
    useAppStore.setState({ selectedCountry: null, camera: { lon: 5, lat: 6, zoom: 2, bearing: 0, pitch: 0 } })
    await flush()
    expect(map.jumpTo).toHaveBeenCalledWith({ center: [5, 6], zoom: 2, bearing: 0, pitch: 0 })
    expect(flyToBounds).not.toHaveBeenCalled()
    detach()
  })
})
