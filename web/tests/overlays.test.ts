import { expression, featureFilter, latest, validateStyleMin, type LayerSpecification, type StyleSpecification } from '@maplibre/maplibre-gl-style-spec'
import * as maplibregl from 'maplibre-gl'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BUBBLE_DIAMETER, bubbleDiameter, bubbleMax } from '../src/map/bubbles'
import { shownYear } from '../src/map/choropleth'
import type { Flow } from '../src/map/flows'
import { keepOneCard } from '../src/ui/oneCard'
import { attachOverlays, iconMetrics, imageStyle, minzoomFilter, LIVE, overlayLayers, sizeExpression, useOverlayStore } from '../src/map/overlays'
import type { IndicatorMeta, Layer } from '../src/state/data'
import { useAppStore } from '../src/state/store'
import { layerColor, mapLayers, themes } from '../src/theme/tokens'

vi.mock('../src/map/pmtiles', () => ({ preloadPmtiles: (path: string) => `pmtiles://${path}` }))

const layer = (id: string, kind: Layer['kind'], data: Layer['data'], style: Partial<Layer['style']> = {}) =>
  ({ id, kind, data, style: { color: 'volcano', ...style }, fields: [] }) as unknown as Layer

const size = { property: 'm', domain: [2, 8], range: [6, 40] } as NonNullable<Layer['style']['size']>
const minzoom = { property: 'pob', steps: [[0, 5], [1000, 3], [5000, 1]] } as NonNullable<Layer['style']['minzoom']>
const live = layer('vivos', 'points', {
  type: 'live',
  refreshSeconds: 60,
  defaultVariant: 'a',
  variants: ['a', 'b'].map((id) => ({ id, name: { es: id, en: id }, url: `https://ejemplo.test/${id}` })),
})
const icons = layer('iconos', 'points', { type: 'geojson', file: 'layers/iconos.json' }, { icon: 'M2 22L12 2L22 22Z', size })
const lines = layer('lineas', 'lines', { type: 'pmtiles', file: 'layers/lineas.pmtiles', sourceLayer: 'r' }, { size, minzoom })
const bubbles = { id: 'pob', layer: 'bubbles', years: [2000, 2002], latestYear: 2002, file: 'indicators/pob.json' } as IndicatorMeta
const flows = layer('flujos', 'flows', { type: 'flows', file: 'layers/flujos.json' }, { size: { property: 'value', range: [1.5, 8] } })

describe('estilo de las capas', () => {
  const evaluate = (value: unknown, properties: Record<string, unknown>) => {
    const e = expression.createExpression(value, 'radius', latest.paint_circle['circle-radius'] as never)
    if (e.result === 'error') throw new Error(JSON.stringify(e.value))
    return e.value.evaluate({ zoom: 0 }, { type: 1, properties })
  }

  it('el tamaño es lineal, se queda en sus extremos y sin valor usa el mínimo', () => {
    const at = (m: unknown) => evaluate(sizeExpression(size), { m })
    expect([at(5), at(-1), at(9), at(null), at(undefined)]).toEqual([23, 6, 40, 6, 6])
  })

  it('cada elemento entra en el zoom del último escalón que no supera su valor', () => {
    const { filter } = featureFilter(minzoomFilter(minzoom), 'filter')
    const shown = (pob: number | null, zoom: number) => filter({ zoom }, { type: 1, properties: { pob } } as never)
    expect([shown(5000, 1), shown(4999, 2), shown(1000, 3), shown(10, 4), shown(10, 5), shown(-1, 4), shown(null, 5)]).toEqual([
      true, false, true, false, true, false, true,
    ])
    // Con un solo escalón también es una expresión válida.
    const one = featureFilter(minzoomFilter({ property: 'pob', steps: [[0, 4]] }), 'filter').filter
    expect([3, 4].map((zoom) => one({ zoom }, { type: 1, properties: { pob: 7 } } as never))).toEqual([false, true])
  })

  it.each(['dark', 'light'] as const)('da capas válidas con los colores del tema %s y los grandes debajo', (theme) => {
    const specs = [live, icons, lines, bubbles, flows].flatMap((l) => overlayLayers(l, theme, l.id))
    const style = {
      version: 8,
      sources: {
        vivos: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
        iconos: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
        lineas: { type: 'vector', url: 'pmtiles://x' },
        pob: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
        flujos: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      },
      layers: specs as LayerSpecification[],
    } as StyleSpecification
    expect(validateStyleMin(style)).toEqual([])
    expect(specs.map((s) => s.type)).toEqual(['circle', 'symbol', 'line', 'line', 'circle', 'line', 'line', 'symbol'])
    const [circle, icon, halo, line, bubble, , , arrow] = specs
    const { bubbleFill, bubbleOpacity, layerHalo } = themes[theme].map
    expect(bubble.paint).toMatchObject({ 'circle-color': bubbleFill, 'circle-opacity': bubbleOpacity, 'circle-stroke-color': layerHalo, 'circle-stroke-width': mapLayers.bubbleStrokeWidth })
    expect(circle.paint).toMatchObject({ 'circle-color': layerColor(theme, 'volcano'), 'circle-stroke-color': themes[theme].map.layerHalo })
    expect(icon.layout).toMatchObject({ 'icon-image': 'iconos', 'icon-pitch-alignment': 'map', 'icon-rotation-alignment': 'map' })
    expect(halo.paint).toMatchObject({ 'line-color': themes[theme].map.layerHalo })
    expect(line).toMatchObject({ 'source-layer': 'r', filter: minzoomFilter(minzoom) })
    // La flecha dice el sentido y siempre es más ancha que su línea.
    expect(arrow.layout).toMatchObject({ 'symbol-placement': 'line', 'icon-image': 'flujos' })
    const { size: drawn } = iconMetrics(imageStyle(flows)!)
    expect([0, 0.5, 1].map((share) => evaluate(sizeExpression(flows.style.size!), { share }))).toEqual([1.5, 4.75, 8])
    for (const share of [0, 1]) {
      const width = evaluate(sizeExpression(flows.style.size!), { share })
      expect(evaluate((arrow.layout as Record<string, unknown>)['icon-size'], { share }) * drawn).toBeGreaterThan(width + 5)
    }
    const key = (icon.layout as Record<string, unknown>)['symbol-sort-key']
    expect(evaluate(key, { m: 8 })).toBeLessThan(evaluate(key, { m: 2 }))
  })

  it('el icono más pequeño conserva el halo del tema', () => {
    const { size: drawn, halo } = iconMetrics(icons.style)
    expect(drawn).toBe(40)
    expect((halo * 6) / drawn).toBeCloseTo(mapLayers.haloWidth)
  })
})

describe('tamaño de las burbujas', () => {
  const { min, max } = BUBBLE_DIAMETER

  it('el área es proporcional al valor desde cero, con un mínimo visible', () => {
    expect(bubbleDiameter(100, 100)).toBe(max)
    expect(bubbleDiameter(25, 100)).toBe(max / 2)
    expect([0, -5, 1e-9].map((v) => bubbleDiameter(v, 100))).toEqual([min, min, min])
    expect(bubbleDiameter(0, 0)).toBe(min)
  })

  it('el máximo es el de todos los años', () => {
    expect(bubbleMax({ values: { AAA: [1, 9, null], BBB: [null, 2, 4] } })).toBe(9)
  })
})

// Mapa mínimo con fuentes, capas ordenadas e imágenes.
function fakeMap() {
  const sources = new Map<string, { data?: unknown; setData: (d: unknown) => void }>()
  const images = new Set<string>()
  const base = [{ id: 'countries-selected', type: 'line' }, { id: 'border', type: 'line' }, { id: 'place', type: 'symbol' }]
  let layers = [...base]
  const handlers: Record<string, Set<(e?: unknown) => void>> = {}
  const classes = new Set<string>()
  let rendered: unknown[] = []
  // Diámetros por país (feature-state de las burbujas).
  const sizes = new Map<string, number>()
  const insert = (l: { id: string; type: string }, before?: string) => {
    layers = layers.filter((x) => x.id !== l.id)
    const at = layers.findIndex((x) => x.id === before)
    if (at < 0) throw new Error(`sin capa ${before}`)
    layers.splice(at, 0, l)
  }
  const map = {
    style: { _loaded: true },
    getCanvas: () => ({ classList: { add: (c: string) => classes.add(c), toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)), remove: (c: string) => classes.delete(c) } }),
    getLayersOrder: () => layers.map((l) => l.id),
    getLayer: (id: string) => (id === 'countries-fill' ? { id } : layers.find((l) => l.id === id)),
    addLayer: (l: { id: string; type: string }, before?: string) => {
      if (layers.some((x) => x.id === l.id)) throw new Error(`capa repetida ${l.id}`)
      insert(l, before)
    },
    moveLayer: (id: string, before?: string) => insert(layers.find((l) => l.id === id)!, before),
    removeLayer: (id: string) => (layers = layers.filter((l) => l.id !== id)),
    getSource: (id: string) => sources.get(id),
    addSource: (id: string, spec: { data?: unknown }) => {
      if (sources.has(id)) throw new Error(`fuente repetida ${id}`)
      const source = { ...spec, setData: (d: unknown) => void (source.data = d) }
      sources.set(id, source)
    },
    removeSource: (id: string) => sources.delete(id),
    hasImage: (id: string) => images.has(id),
    // Como MapLibre: avisa en el acto, a medio montar.
    addImage: (id: string) => {
      images.add(id)
      handlers.styledata?.forEach((fn) => fn())
    },
    removeImage: (id: string) => images.delete(id),
    // Un píxel por grado; la longitud 170 está en la cara oculta y cae donde se ve la 100.
    project: (at: [number, number] | maplibregl.LngLat) => {
      const [x, y] = Array.isArray(at) ? at : at.toArray()
      return { x: x === 170 ? 100 : x, y }
    },
    unproject: (at: [number, number] | { x: number; y: number }) => {
      const [x, y] = Array.isArray(at) ? at : [at.x, at.y]
      return x > 500 ? new maplibregl.LngLat(0, 0) : new maplibregl.LngLat(x, y)
    },
    setFeatureState: ({ id }: { id: string }, s: { diameter: number }) => sizes.set(id, s.diameter),
    removeFeatureState: ({ id }: { id: string }) => sizes.delete(id),
    // Con capas pedidas, solo las suyas (las de las burbujas y las del resto se consultan por separado).
    queryRenderedFeatures: (_at?: unknown, options?: { layers: string[] }) =>
      options ? rendered.filter((f) => options.layers.includes((f as { layer: { id: string } }).layer.id)) : rendered,
    on: (ev: string, fn: () => void) => (handlers[ev] ??= new Set()).add(fn),
    off: (ev: string, fn: () => void) => handlers[ev]?.delete(fn),
  }
  return {
    map: map as unknown as maplibregl.Map,
    own: () => layers.filter((l) => !base.includes(l)).map((l) => l.id),
    order: () => layers.map((l) => l.id),
    sources,
    images,
    classes,
    sizes,
    render: (features: unknown[]) => (rendered = features),
    listeners: () => Object.values(handlers).reduce((n, s) => n + s.size, 0),
    fire: (ev: string, e?: unknown) => handlers[ev]?.forEach((fn) => fn(e)),
    // Lo que hace setStyle con un estilo que no trae las capas: se lleva fuentes y capas, no las imágenes.
    restyle: () => {
      layers = [...base]
      sources.clear()
    },
  }
}

const collection = (id: string) => ({ type: 'FeatureCollection', features: [], id })
const store = useAppStore.getState
const flush = () => new Promise((r) => setTimeout(r, 0))

describe('attachOverlays', () => {
  // Peticiones pendientes por dirección, para decidir en qué orden llegan.
  let pending: { url: string; signal?: AbortSignal; ok: (id?: string) => void; json: (body: unknown) => void; fail: () => void; abort: () => void }[]
  let detach = () => {}
  const el = { dataset: {} } as HTMLElement
  const request = (url: string) => pending.filter((p) => p.url.endsWith(url)).at(-1)!

  beforeEach(() => {
    pending = []
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      new Promise((resolve, reject) => {
        pending.push({
          url,
          signal: init?.signal ?? undefined,
          // Aunque se aborte, llega: así se prueba que la respuesta tardía no pinta nada.
          ok: (id = url) => resolve({ ok: true, json: () => Promise.resolve(collection(id)) }),
          json: (body) => resolve({ ok: true, json: () => Promise.resolve(body) }),
          fail: () => resolve({ ok: false, status: 503 }),
          // Lo que hace `fetch` al cortarlo.
          abort: () => reject(new DOMException('', 'AbortError')),
        })
      }))
    const ctx = { translate() {}, scale() {}, stroke() {}, fill() {}, getImageData: () => ({}) }
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }), addEventListener() {}, removeEventListener() {} })
    vi.stubGlobal('addEventListener', () => {})
    vi.stubGlobal('removeEventListener', () => {})
    vi.stubGlobal('Path2D', class {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    useAppStore.setState({ layers: [live, icons, lines, flows] as Layer[], catalog: { generated: '', indicators: [] }, overlays: [], overlayVariants: {}, loadErrors: [] })
  })
  afterEach(() => {
    detach()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('monta cada tipo de datos en orden de activación, bajo las etiquetas, y lo retira todo', async () => {
    const m = fakeMap()
    detach = attachOverlays(m.map, el)
    for (const id of ['vivos', 'iconos', 'lineas']) store().toggleOverlay(id)
    // Las teselas no esperan a nadie; las descargas llegan al revés.
    expect(m.own()).toEqual(['overlay-lineas-halo', 'overlay-lineas'])
    request('layers/iconos.json').ok()
    await flush()
    request('/a').ok()
    await flush()
    expect(m.order()).toEqual(['countries-selected', 'border', 'overlay-vivos', 'overlay-iconos', 'overlay-lineas-halo', 'overlay-lineas', 'place'])
    expect([...m.images]).toEqual(['overlay-iconos'])

    // Otro orden (al navegar por el historial) recoloca sin volver a descargar.
    useAppStore.setState({ overlays: ['lineas', 'vivos', 'iconos'] })
    expect(m.own()).toEqual(['overlay-lineas-halo', 'overlay-lineas', 'overlay-vivos', 'overlay-iconos'])
    expect(pending).toHaveLength(2)

    store().toggleOverlay('iconos')
    expect(m.own()).toEqual(['overlay-lineas-halo', 'overlay-lineas', 'overlay-vivos'])
    expect(m.images.size).toBe(0)
    detach()
    expect([m.own(), m.sources.size, m.listeners()]).toEqual([[], 0, 0])
  })

  it('vuelve a montar sin descargar cuando un cambio de tema se lleva las capas', async () => {
    const m = fakeMap()
    // Otro fichero: `loadData` recuerda el del test anterior.
    useAppStore.setState({ layers: [{ ...icons, data: { type: 'geojson', file: 'layers/tema.json' } }] as Layer[] })
    detach = attachOverlays(m.map, el)
    store().toggleOverlay('iconos')
    request('layers/tema.json').ok()
    await flush()
    const added = vi.spyOn(m.map, 'addImage')
    m.restyle()
    m.fire('styledata')
    m.fire('styledata')
    expect(m.own()).toEqual(['overlay-iconos'])
    expect(added).toHaveBeenCalledOnce()
    expect(pending).toHaveLength(1)
  })

  it('una capa quitada antes de que llegue su descarga no se monta, ni duplica al volver a ponerla', async () => {
    const m = fakeMap()
    detach = attachOverlays(m.map, el)
    store().toggleOverlay('vivos')
    const first = request('/a')
    store().toggleOverlay('vivos')
    expect(first.signal!.aborted).toBe(true)
    store().toggleOverlay('vivos')
    first.ok('vieja')
    await flush()
    expect(m.own()).toEqual([])
    request('/a').ok('nueva')
    await flush()
    expect(m.sources.get('overlay-vivos')!.data).toMatchObject({ id: 'nueva' })
    expect(useOverlayStore.getState().failed).toEqual([])
  })

  it('cambia de variante y descarta la anterior aunque llegue después', async () => {
    const m = fakeMap()
    detach = attachOverlays(m.map, el)
    store().toggleOverlay('vivos')
    store().setOverlayVariant('vivos', 'b')
    request('/b').ok('b')
    await flush()
    request('/a').ok('a')
    await flush()
    expect(m.sources.get('overlay-vivos')!.data).toMatchObject({ id: 'b' })
  })

  it('una capa `geojson` que falla avisa y «Reintentar» la trae; al quitarla se va su aviso', async () => {
    const m = fakeMap()
    useAppStore.setState({ layers: [{ ...icons, data: { type: 'geojson', file: 'layers/falla.json' } }, lines] as Layer[] })
    detach = attachOverlays(m.map, el)
    store().toggleOverlay('iconos')
    store().toggleOverlay('lineas')
    request('falla.json').fail()
    await flush()
    expect([useOverlayStore.getState().failed, store().loadErrors]).toEqual([['iconos'], ['overlay:iconos']])
    expect(m.own()).toEqual(['overlay-lineas-halo', 'overlay-lineas'])

    store().retryLoad()
    request('falla.json').fail()
    await flush()
    expect(store().loadErrors).toEqual(['overlay:iconos'])
    store().toggleOverlay('iconos')
    expect([useOverlayStore.getState().failed, store().loadErrors]).toEqual([[], []])

    store().toggleOverlay('iconos')
    request('falla.json').fail()
    await flush()
    store().retryLoad()
    request('falla.json').ok()
    await flush()
    expect([useOverlayStore.getState().failed, store().loadErrors]).toEqual([[], []])
    expect(m.own()).toContain('overlay-iconos')
  })

  describe('capas en vivo', () => {
    const REFRESH = 60_000
    let page: { hidden: boolean }
    let events: EventTarget
    let m: ReturnType<typeof fakeMap>
    const shown = () => (m.sources.get('overlay-vivos')?.data as { id: string } | undefined)?.id
    const failed = () => useOverlayStore.getState().failed
    const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)
    const answer = async (id: string | null) => {
      if (id) pending.at(-1)!.ok(id)
      else pending.at(-1)!.fail()
      await wait(0)
    }
    const setHidden = async (hidden: boolean) => {
      page.hidden = hidden
      events.dispatchEvent(new Event('visibilitychange'))
      await wait(0)
    }

    beforeEach(() => {
      vi.useFakeTimers()
      events = new EventTarget()
      const listen = { addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events) }
      page = Object.assign(document, { hidden: false, ...listen })
      vi.stubGlobal('addEventListener', listen.addEventListener)
      vi.stubGlobal('removeEventListener', listen.removeEventListener)
      m = fakeMap()
      detach = attachOverlays(m.map, el)
      store().toggleOverlay('vivos')
    })
    afterEach(() => vi.useRealTimers())

    it('se refresca a su ritmo, con un solo temporizador, sin desmontarla ni cerrar la ficha', async () => {
      await answer('uno')
      const { updated } = useOverlayStore.getState().live!.vivos!
      const selected = { layer: 'vivos', properties: { m: 5 } }
      useOverlayStore.setState({ selected })
      const removed = vi.spyOn(m.map, 'removeLayer')
      await wait(REFRESH - 1)
      expect(pending).toHaveLength(1)
      await wait(1)
      expect(pending).toHaveLength(2)
      expect(shown()).toBe('uno')
      await answer('dos')
      expect(shown()).toBe('dos')
      expect(useOverlayStore.getState().selected).toBe(selected)
      expect(useOverlayStore.getState().live!.vivos!.updated).toBe(updated + REFRESH)
      expect(removed).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(1)
    })

    it('se para con la pestaña oculta y al volver solo pide si ya tocaba', async () => {
      await answer('uno')
      await wait(REFRESH / 2)
      await setHidden(true)
      expect(vi.getTimerCount()).toBe(0)
      await setHidden(false)
      expect(pending).toHaveLength(1)
      await wait(REFRESH / 2)
      expect(pending).toHaveLength(2)
      // Si llega ya oculta, tampoco se programa la siguiente.
      await setHidden(true)
      await answer('dos')
      await wait(REFRESH * 5)
      expect(pending).toHaveLength(2)
      await setHidden(false)
      expect(pending).toHaveLength(3)
      // Con una descarga en curso, ir y volver no pide otra.
      await setHidden(true)
      await setHidden(false)
      expect(pending).toHaveLength(3)
    })

    it('al quitarla o desmontar no quedan temporizadores', async () => {
      await answer('uno')
      store().toggleOverlay('vivos')
      expect(vi.getTimerCount()).toBe(0)
      await setHidden(false)
      events.dispatchEvent(new Event('online'))
      await wait(REFRESH)
      expect(pending).toHaveLength(1)

      store().toggleOverlay('vivos')
      const last = pending.at(-1)!
      detach()
      expect(last.signal!.aborted).toBe(true)
      await answer('tarde')
      expect([vi.getTimerCount(), m.own(), useOverlayStore.getState().live]).toEqual([0, [], null])
      events.dispatchEvent(new Event('visibilitychange'))
      expect(vi.getTimerCount()).toBe(0)
    })

    it('cambiar de variante a mitad de descarga deja solo la nueva, con su propio temporizador', async () => {
      await answer('uno')
      await wait(REFRESH)
      const old = pending.at(-1)!
      store().setOverlayVariant('vivos', 'b')
      expect([old.signal!.aborted, shown(), useOverlayStore.getState().live!.vivos]).toEqual([true, undefined, undefined])
      old.ok('vieja')
      await wait(0)
      expect(shown()).toBeUndefined()
      await answer('b')
      expect(shown()).toBe('b')
      expect(vi.getTimerCount()).toBe(1)
      await wait(REFRESH)
      expect(pending.map((p) => p.url.at(-1))).toEqual(['a', 'a', 'b', 'b'])
    })

    it('una descarga cortada al quitarla o cambiar de variante no cuenta como fallo', async () => {
      const first = pending.at(-1)!
      store().setOverlayVariant('vivos', 'b')
      const second = pending.at(-1)!
      first.abort()
      await wait(0)
      expect([failed(), vi.getTimerCount()]).toEqual([[], 1])
      store().toggleOverlay('vivos')
      second.abort()
      await wait(0)
      expect([failed(), vi.getTimerCount()]).toEqual([[], 0])
    })

    it('un corte breve no la oculta; uno largo sí, y vuelve sola con esperas crecientes', async () => {
      await answer('uno')
      await wait(REFRESH)
      await answer(null)
      expect([shown(), failed()]).toEqual(['uno', []])
      await wait(LIVE.quickRetry)
      await answer('dos')
      expect([shown(), failed()]).toEqual(['dos', []])

      const changes = vi.fn()
      const off = useOverlayStore.subscribe((s, prev) => s.failed !== prev.failed && changes())
      useOverlayStore.setState({ selected: { layer: 'vivos', properties: {} } })
      await wait(REFRESH)
      await answer(null)
      await wait(LIVE.quickRetry)
      await answer(null)
      expect([m.own(), failed(), store().loadErrors]).toEqual([[], ['vivos'], []])
      expect(useOverlayStore.getState()).toMatchObject({ selected: null, live: { vivos: undefined } })
      for (const ms of [LIVE.backoff, LIVE.backoff * 2, REFRESH, REFRESH]) {
        const n = pending.length
        await wait(ms - 1)
        expect(pending).toHaveLength(n)
        await wait(1)
        expect(pending).toHaveLength(n + 1)
        await answer(null)
      }
      // El aviso no se ha movido con los reintentos.
      expect(changes).toHaveBeenCalledTimes(1)
      await wait(REFRESH)
      await answer('tres')
      off()
      expect([m.own(), shown(), failed()]).toEqual([['overlay-vivos'], 'tres', []])
      await wait(REFRESH - 1)
      await answer('tres')
      const n = pending.length
      await wait(1)
      expect(pending).toHaveLength(n + 1)
    })

    it('sin datos que enseñar avisa al primer fallo, también con una respuesta no válida, y reintenta al volver la red', async () => {
      pending.at(-1)!.json({ error: 'mantenimiento' })
      await wait(0)
      expect(failed()).toEqual(['vivos'])
      await wait(LIVE.quickRetry)
      await answer(null)
      await setHidden(true)
      events.dispatchEvent(new Event('online'))
      await wait(REFRESH)
      expect(pending).toHaveLength(2)
      await setHidden(false)
      expect(pending).toHaveLength(3)
      await answer(null)
      events.dispatchEvent(new Event('online'))
      await wait(0)
      expect(pending).toHaveLength(4)
      await answer('uno')
      expect([shown(), failed()]).toEqual(['uno', []])
      events.dispatchEvent(new Event('online'))
      await wait(0)
      expect(pending).toHaveLength(4)
    })

    it('una respuesta que no llega se corta y cuenta como fallo', async () => {
      await wait(LIVE.timeout - 1)
      expect([pending.at(-1)!.signal!.aborted, failed()]).toEqual([false, []])
      await wait(1)
      expect(pending.at(-1)!.signal!.aborted).toBe(true)
      pending.at(-1)!.abort()
      await wait(0)
      expect(failed()).toEqual(['vivos'])
      await wait(LIVE.quickRetry)
      await answer('uno')
      expect([shown(), failed(), vi.getTimerCount()]).toEqual(['uno', [], 1])
    })
  })

  it('publica el elemento señalado y el elegido, y se queda con el evento', async () => {
    const m = fakeMap()
    detach = attachOverlays(m.map, el)
    store().toggleOverlay('vivos')
    request('/a').ok()
    await flush()
    const at = (x: number, lng = 0) => {
      const lngLat = { lng, lat: 0, toArray: () => [lng, 0] }
      return { point: { x, y: 10 }, lngLat, preventDefault: vi.fn() }
    }
    m.render([{ layer: { id: 'overlay-vivos' }, properties: { m: 5 }, geometry: { type: 'Point', coordinates: [-179, 3] } }])
    const over = at(20, 180)
    m.fire('mousemove', over)
    const { hovered } = useOverlayStore.getState()
    expect(hovered).toEqual({ layer: 'vivos', properties: { m: 5 } })
    // Moverse por el mismo elemento no publica nada.
    m.render([{ layer: { id: 'overlay-vivos' }, properties: { m: 5 }, geometry: { type: 'Point', coordinates: [-179, 3] } }])
    m.fire('mousemove', at(21, 180))
    expect(useOverlayStore.getState().hovered).toBe(hovered)
    expect(over.preventDefault).toHaveBeenCalled()
    expect(m.classes.size).toBe(1)
    m.fire('click', at(20))
    expect(useOverlayStore.getState().selected?.layer).toBe('vivos')

    // Un punto de la cara oculta que MapLibre devuelve bajo el cursor no cuenta: manda el visible que haya debajo.
    const [visible] = m.map.queryRenderedFeatures()
    const hidden = { layer: { id: 'overlay-vivos' }, properties: { m: 9 }, geometry: { type: 'Point', coordinates: [170, 10] } }
    m.render([hidden, visible])
    m.fire('mousemove', at(20))
    expect(useOverlayStore.getState().hovered?.properties).toEqual({ m: 5 })
    m.render([hidden])
    m.fire('mousemove', at(20))
    expect(useOverlayStore.getState().hovered).toBeNull()
    m.render([visible])

    // Fuera del disco del globo no hay nada que señalar.
    const outside = at(600)
    m.fire('mousemove', outside)
    m.fire('click', outside)
    expect(outside.preventDefault).not.toHaveBeenCalled()
    expect(useOverlayStore.getState()).toMatchObject({ hovered: null, selected: null })

    m.fire('mousemove', at(20))
    m.fire('click', at(20))
    store().toggleOverlay('vivos')
    expect(useOverlayStore.getState()).toMatchObject({ hovered: null, selected: null })
    expect(m.classes.size).toBe(0)
  })

  describe('flujos', () => {
    const data: Flow[] = [['AAA', 'BBB', 9], ['BBB', 'CCC', 5], ['CCC', 'AAA', 1]]
    const points = ['AAA', 'BBB', 'CCC'].map((a3, i) => ({ a3, a2: a3.slice(1), point: [i * 10, 0] }))
    let m: ReturnType<typeof fakeMap>
    const shown = () => (m.sources.get('overlay-flujos')!.data as GeoJSON.FeatureCollection).features.map((f) => f.properties!.value)
    const flow = { layer: { id: 'overlay-flujos' }, properties: { value: 9 }, geometry: { type: 'LineString', coordinates: [] } }
    const land = (id: string) => ({ layer: { id: 'countries-fill' }, id })
    const click = () => ({ point: { x: 20, y: 10 }, preventDefault: vi.fn() })
    let n = 0

    beforeEach(async () => {
      const file = `layers/flujos-${n++}.json`
      const main = { id: 'vida', layer: 'choropleth', years: [1990, 2010], latestYear: 2010, file: 'x' } as IndicatorMeta
      m = fakeMap()
      useAppStore.setState({
        layers: [{ ...flows, year: 2024, data: { type: 'flows', file } }] as Layer[],
        catalog: { generated: '', indicators: [main] }, indicatorId: 'vida', year: 2010, selectedCountry: null,
      })
      detach = attachOverlays(m.map, el)
      store().toggleOverlay('flujos')
      if (pending.some((p) => p.url.endsWith('countries.json'))) request('countries.json').json(points)
      request(file).json(data)
      await vi.waitFor(() => expect(m.own()).toEqual(['overlay-flujos-halo', 'overlay-flujos', 'overlay-flujos-arrow']))
    })
    afterEach(() => {
      shownYear.setState({ year: null })
      useAppStore.setState({ indicatorId: null, year: null, selectedCountry: null })
    })

    it('siguen al país elegido', () => {
      expect(shown()).toEqual([9, 5, 1])
      store().setSelectedCountry('BBB')
      expect(shown()).toEqual([9, 5])
      store().setSelectedCountry(null)
      expect(shown()).toEqual([9, 5, 1])
    })

    it('se piden al mapa sin simplificar, y la leyenda sabe el mayor; 0 si el país no tiene', () => {
      expect(m.sources.get('overlay-flujos')).toMatchObject({ tolerance: 0 })
      const max = () => useOverlayStore.getState().flowMax.flujos
      expect(max()).toBe(9)
      store().setSelectedCountry('ZZZ')
      expect([max(), shown()]).toEqual([0, []])
      store().toggleOverlay('flujos')
      expect(max()).toBeUndefined()
    })

    it('al cambiar de país se limpia el elemento señalado', () => {
      m.render([flow])
      m.fire('mousemove', click())
      expect(useOverlayStore.getState().hovered?.flow).toBe(true)
      store().setSelectedCountry('BBB')
      expect([useOverlayStore.getState().hovered, m.classes.size]).toEqual([null, 0])
    })

    it('sobre un país solo cuenta el acierto directo, con halo y flechas; el margen, en el mar', () => {
      const query = m.map.queryRenderedFeatures.bind(m.map)
      // El arco pasa cerca: solo sale al buscar en una caja.
      vi.spyOn(m.map, 'queryRenderedFeatures').mockImplementation(((at: unknown, options: { layers: string[] }) =>
        query(at as never, options).filter((f) => f.layer.id === 'countries-fill' || Array.isArray(at))) as never)
      const hovers = () => {
        m.fire('mousemove', click())
        return !!useOverlayStore.getState().hovered
      }
      m.render([flow])
      expect(hovers()).toBe(true)
      m.render([flow, land('BBB')])
      expect(hovers()).toBe(false)
      vi.mocked(m.map.queryRenderedFeatures).mockRestore()
      m.map.queryRenderedFeatures = query
      m.render([{ ...flow, layer: { id: 'overlay-flujos-arrow' } }, land('BBB')])
      expect(hovers()).toBe(true)
    })

    it('tocar otro país deja que lo cierre la App; el mar o el mismo país cierran la ficha ya', () => {
      const card = { layer: 'flujos', properties: { value: 9 }, flow: true as const }
      const after = (features: unknown[]) => {
        useOverlayStore.setState({ selected: card })
        m.render(features)
        m.fire('click', click())
        return useOverlayStore.getState().selected
      }
      store().setSelectedCountry('BBB')
      expect(after([land('CCC')])).toBe(card)
      expect(after([land('BBB')])).toBeNull()
      expect(after([])).toBeNull()
    })

    it('no cambian con el deslizador ni al reproducir el tiempo', () => {
      const source = m.sources.get('overlay-flujos')!
      const before = source.data
      const redrawn = vi.spyOn(source, 'setData')
      const touched = (['addLayer', 'removeLayer', 'moveLayer', 'setFeatureState'] as const).map((f) => vi.spyOn(m.map, f))
      store().setYear(1990)
      for (const year of [1990, 1990.5, 1991, 2010]) shownYear.setState({ year })
      expect([redrawn, ...touched].map((f) => f.mock.calls.length)).toEqual([0, 0, 0, 0, 0])
      expect(source.data).toBe(before)
    })

    it('elegir uno lo marca como flujo y conserva el país', () => {
      const stop = keepOneCard()
      try {
        store().setSelectedCountry('BBB')
        m.render([flow])
        const event = click()
        m.fire('click', event)
        expect(event.preventDefault).toHaveBeenCalled()
        expect(useOverlayStore.getState().selected).toEqual({ layer: 'flujos', properties: { value: 9 }, flow: true })
        expect(store().selectedCountry).toBe('BBB')
        // Otro país sí cierra su ficha; y un punto, la del país.
        store().setSelectedCountry('CCC')
        expect(useOverlayStore.getState().selected).toBeNull()
        useOverlayStore.setState({ selected: { layer: 'vivos', properties: {} } })
        expect(store().selectedCountry).toBeNull()
      } finally {
        stop()
      }
    })
  })

  describe('burbujas', () => {
    const choropleth = { ...bubbles, id: 'vida', layer: 'choropleth', years: [1990, 2010], latestYear: 2010 } as IndicatorMeta
    const values = { AAA: [100, 25, 4], BBB: [25, null, 100], CCC: [null, null, null] }
    const points = ['AAA', 'BBB', 'CCC', 'DDD'].map((a3, i) => ({ a3, point: [i * 10, 0] }))
    // Cada test usa otro fichero: `loadData` recuerda los que ya llegaron.
    let n = 0
    let meta: IndicatorMeta
    const reply = async (json: unknown, url: string) => {
      request(url).json(json)
      await flush()
    }
    const arrive = async () => {
      if (pending.some((p) => p.url.endsWith('countries.json'))) await reply(points, 'countries.json')
      await reply({ id: 'pob', years: [2000, 2001, 2002], values }, meta.file)
      await vi.waitFor(() => expect(m.own()).toContain('overlay-pob'))
    }
    let m: ReturnType<typeof fakeMap>
    const order = () => (m.sources.get('overlay-pob')!.data as GeoJSON.FeatureCollection).features.map((f) => f.properties!.a3)

    beforeEach(() => {
      meta = { ...bubbles, file: `indicators/pob-${n++}.json` }
      m = fakeMap()
      useAppStore.setState({ catalog: { generated: '', indicators: [meta, choropleth] }, indicatorId: null, year: null, hoveredCountry: null, selectedCountry: null })
      detach = attachOverlays(m.map, el)
    })
    afterEach(() => {
      shownYear.setState({ year: null })
      useAppStore.setState({ catalog: null, indicatorId: null, year: null, hoveredCountry: null, selectedCountry: null })
    })

    it('superpuestas siguen el año que se ve, dentro de su rango, con las pequeñas encima; solas, el último', async () => {
      store().toggleOverlay('pob')
      await arrive()
      expect(Object.fromEntries(m.sizes)).toEqual({ AAA: 64 * 0.2, BBB: 64 })
      expect(order()).toEqual(['BBB', 'AAA', 'CCC'])

      store().setIndicator('vida')
      store().setYear(1990)
      // Antes del primer año propio se queda en él.
      shownYear.setState({ year: 1990 })
      expect(Object.fromEntries(m.sizes)).toEqual({ AAA: 64, BBB: 32 })
      expect(order()).toEqual(['AAA', 'BBB', 'CCC'])
      // A mitad de paso interpola el área; sin dato en uno de los dos años, salta.
      shownYear.setState({ year: 2000.5 })
      expect(m.sizes.get('AAA')).toBeCloseTo(64 * Math.sqrt(0.625))
      expect(m.sizes.has('BBB')).toBe(false)
      shownYear.setState({ year: 2010 })
      expect(m.sizes.get('BBB')).toBe(64)
      expect(order()).toEqual(['BBB', 'AAA', 'CCC'])

      detach()
      const left = m.sizes.size
      shownYear.setState({ year: 2000 })
      expect([m.own(), m.sources.size, m.listeners(), m.sizes.size]).toEqual([[], 0, 0, left])
    })

    it('las del principal van debajo de las capas activadas antes y las superpuestas, en su orden', async () => {
      store().toggleOverlay('lineas')
      store().toggleOverlay('pob')
      await arrive()
      expect(m.own()).toEqual(['overlay-lineas-halo', 'overlay-lineas', 'overlay-pob'])
      // Pasa a ser el principal: se recoloca sin volver a descargar.
      const requests = pending.length
      store().setIndicator('pob')
      expect(m.own()).toEqual(['overlay-pob', 'overlay-lineas-halo', 'overlay-lineas'])
      expect(pending).toHaveLength(requests)
      store().setIndicator('vida')
      expect(m.own()).toEqual(['overlay-lineas-halo', 'overlay-lineas'])
      expect(m.sources.has('overlay-pob')).toBe(false)
    })

    it('quitadas antes de llegar no se montan, y un cambio de tema las repone con sus tamaños', async () => {
      store().toggleOverlay('pob')
      store().toggleOverlay('pob')
      if (pending.some((p) => p.url.endsWith('countries.json'))) await reply(points, 'countries.json')
      await reply({ id: 'pob', years: [2000, 2001, 2002], values }, meta.file)
      await flush()
      expect(m.own()).toEqual([])

      store().toggleOverlay('pob')
      await vi.waitFor(() => expect(m.own()).toEqual(['overlay-pob']))
      m.restyle()
      m.sizes.clear()
      m.fire('styledata')
      expect(m.own()).toEqual(['overlay-pob'])
      expect(m.sizes.size).toBe(2)
    })

    it.each(['principal', 'superpuestas'])('%s: si falla la descarga avisa y «Reintentar» la repite', async (as) => {
      if (as === 'principal') store().setIndicator('pob')
      else store().toggleOverlay('pob')
      request(meta.file).fail()
      await vi.waitFor(() => expect(useOverlayStore.getState().failed).toEqual(['pob']))
      expect(store().loadErrors).toEqual(['overlay:pob'])
      store().retryLoad()
      await arrive()
      expect([useOverlayStore.getState().failed, store().loadErrors]).toEqual([[], []])
    })

    it('fuera de sus años no se vuelven a dibujar', async () => {
      store().toggleOverlay('pob')
      await arrive()
      shownYear.setState({ year: 1999 })
      const redrawn = vi.spyOn(m.sources.get('overlay-pob')!, 'setData')
      const resized = vi.spyOn(m.map, 'setFeatureState')
      for (const year of [1998, 1990.5, 1980, 2000]) shownYear.setState({ year })
      expect([redrawn.mock.calls.length, resized.mock.calls.length]).toEqual([0, 0])
      shownYear.setState({ year: 2001 })
      expect(redrawn).toHaveBeenCalledOnce()
    })

    it('señalan y eligen su país, salvo la que no tiene dato, la oculta o con otro elemento en el mismo sitio', async () => {
      store().toggleOverlay('vivos')
      request('/a').ok()
      store().toggleOverlay('pob')
      await arrive()
      const at = () => ({ point: { x: 20, y: 10 }, lngLat: { lng: 0, lat: 0, toArray: () => [0, 0] }, preventDefault: vi.fn() })
      const bubble = (a3: string, lng = 0, state: object = { diameter: 9 }) => ({ layer: { id: 'overlay-pob' }, properties: { a3 }, state, geometry: { type: 'Point', coordinates: [lng, 0] } })
      m.render([bubble('CCC', 0, {}), bubble('DDD', 170), bubble('AAA')])
      const over = at()
      m.fire('mousemove', over)
      m.fire('click', at())
      expect(over.preventDefault).toHaveBeenCalled()
      expect(store()).toMatchObject({ hoveredCountry: 'AAA', selectedCountry: 'AAA' })
      expect(useOverlayStore.getState()).toMatchObject({ hovered: null, selected: null })

      // El punto manda aunque las burbujas se activaran después.
      m.render([bubble('BBB'), { layer: { id: 'overlay-vivos' }, properties: {}, geometry: { type: 'Point', coordinates: [0, 0] } }])
      m.fire('mousemove', at())
      m.fire('click', at())
      expect(store()).toMatchObject({ hoveredCountry: null, selectedCountry: 'AAA' })
      expect(useOverlayStore.getState().selected?.layer).toBe('vivos')
    })
  })
})
