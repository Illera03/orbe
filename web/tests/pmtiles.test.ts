import type { AddProtocolAction } from 'maplibre-gl'
import { describe, expect, it, vi } from 'vitest'
import type * as maplibregl from 'maplibre-gl'
import { lazyPmtilesTiles, preloadPmtiles, RangeOrWholeSource, recoverSources, RETRY_MS } from '../src/map/pmtiles'

let load: AddProtocolAction
vi.mock('maplibre-gl', () => ({ addProtocol: (_name: string, action: AddProtocolAction) => (load = action) }))
vi.stubGlobal('location', { origin: 'https://orbe.test' })

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('preloadPmtiles', () => {
  it('reutiliza la instancia si se llama dos veces (StrictMode)', async () => {
    const fetch = vi.fn(() => new Promise<Response>(() => {}))
    vi.stubGlobal('fetch', fetch)
    preloadPmtiles('a.pmtiles')
    preloadPmtiles('a.pmtiles')
    await flush()
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('si la precarga falla, la siguiente vuelve a pedir la cabecera', async () => {
    const fetch = vi.fn(() => Promise.reject(new TypeError('red caída')))
    vi.stubGlobal('fetch', fetch)
    preloadPmtiles('b.pmtiles')
    await flush()
    preloadPmtiles('b.pmtiles')
    await flush()
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

describe('lazyPmtilesTiles', () => {
  it('no pide nada hasta la primera tesela y, si falla, la siguiente lo vuelve a intentar', async () => {
    const fetch = vi.fn(() => Promise.reject(new TypeError('red caída')))
    vi.stubGlobal('fetch', fetch)
    const tiles = lazyPmtilesTiles('l.pmtiles')
    expect(tiles).toMatch(/^pmtiles:\/\/.*l\.pmtiles\/\{z\}\/\{x\}\/\{y\}$/)
    await flush()
    expect(fetch).not.toHaveBeenCalled()
    vi.useFakeTimers()
    const tile = (abort = new AbortController()) => load({ url: tiles.replace('{z}/{x}/{y}', '4/8/5'), type: 'arrayBuffer' }, abort)
    // Cada petición se repite una vez, y las dos piden de nuevo la cabecera.
    for (const times of [2, 4]) {
      const failed = expect(tile()).rejects.toThrow('red caída')
      await vi.advanceTimersByTimeAsync(RETRY_MS - 1)
      expect(fetch).toHaveBeenCalledTimes(times - 1)
      await vi.advanceTimersByTimeAsync(1)
      await failed
      expect(fetch).toHaveBeenCalledTimes(times)
    }
    // Una tesela que ya no hace falta no se repite.
    const abort = new AbortController()
    const gone = expect(tile(abort)).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(1)
    abort.abort()
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    await gone
    expect(fetch).toHaveBeenCalledTimes(5)
    vi.useRealTimers()
  })
})

describe('recoverSources', () => {
  it('al volver la red o al mover el mapa repite lo que falló, una vez, y una fuente sin describir entera', () => {
    const network = new EventTarget()
    vi.stubGlobal('addEventListener', network.addEventListener.bind(network))
    vi.stubGlobal('removeEventListener', network.removeEventListener.bind(network))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const on: Record<string, (e?: unknown) => void> = {}
    const setUrl = vi.fn()
    const refreshTiles = vi.fn()
    const map = {
      style: {}, refreshTiles,
      getSource: (id: string) => (id === 'quitada' ? undefined : { url: `pmtiles://${id}`, setUrl }),
      on: (type: string, fn: () => void) => (on[type] = fn),
      off: (type: string) => delete on[type],
    } as unknown as maplibregl.Map
    const stop = recoverSources(map)
    const error = new Error('red caída')
    const tile = (x: number) => ({ tileID: { canonical: { z: 5, x, y: 1 } } })
    on.error({ error, sourceId: 'provinces', tile: tile(1) })
    on.error({ error, sourceId: 'provinces', tile: tile(2) })
    on.error({ error, sourceId: 'quitada', tile: tile(3) })
    on.error({ error, sourceId: 'countries' })
    on.error({ error })
    network.dispatchEvent(new Event('online'))
    expect(refreshTiles.mock.calls).toEqual([['provinces', [{ z: 5, x: 1, y: 1 }, { z: 5, x: 2, y: 1 }]]])
    expect(setUrl.mock.calls).toEqual([['pmtiles://countries']])
    on.moveend()
    expect(refreshTiles).toHaveBeenCalledOnce()
    on.error({ error, sourceId: 'provinces', tile: tile(1) })
    on.moveend()
    expect(refreshTiles).toHaveBeenCalledTimes(2)
    stop()
    expect(on).toEqual({})
  })
})

describe('RangeOrWholeSource', () => {
  const bytes = Uint8Array.from({ length: 64 }, (_, i) => i)

  it('con rangos que cuadran no descarga el archivo entero', async () => {
    const fetch = vi.fn(async () => new Response(bytes.slice(8, 16), { status: 206 }))
    vi.stubGlobal('fetch', fetch)
    const r = await new RangeOrWholeSource('https://orbe.test/c.pmtiles').getBytes(8, 8)
    expect([...new Uint8Array(r.data)]).toEqual([8, 9, 10, 11, 12, 13, 14, 15])
    expect(fetch).toHaveBeenCalledOnce()
  })

  // Lo que ve el navegador con gzip de GitHub Pages: un 200 entero o un 206 ya descomprimido y mayor.
  it.each([200, 206])('si el rango no cuadra (%i) pasa al archivo entero una sola vez', async (status) => {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.headers
        ? new Response(bytes, { status, headers: { 'content-length': '64' } })
        : new Response(bytes),
    )
    vi.stubGlobal('fetch', fetch)
    const source = new RangeOrWholeSource(`https://orbe.test/d${status}.pmtiles`)
    const a = await source.getBytes(8, 8)
    const b = await source.getBytes(40, 4)
    expect([...new Uint8Array(a.data)]).toEqual([8, 9, 10, 11, 12, 13, 14, 15])
    expect([...new Uint8Array(b.data)]).toEqual([40, 41, 42, 43])
    expect(fetch).toHaveBeenCalledTimes(2) // un rango fallido y la descarga completa
  })
})
