import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as maplibregl from 'maplibre-gl'
import type { LayerSpecification, LineLayerSpecification, StyleSpecification } from 'maplibre-gl'
import { expression, latest, validateStyleMin, type StylePropertySpecification } from '@maplibre/maplibre-gl-style-spec'
import {
  animateProjection,
  bboxOutline,
  boundsFor,
  type Bbox,
  countryPadding,
  fitGlobeZoom,
  heightFactor,
  FLATTEN_ZOOM,
  flyToBounds,
  globeFit,
  globeness,
  horizonSlack,
  MAX_FIT_ZOOM,
  globeStyle,
  LANGUAGE_STATE,
  PROJECTION_STATE,
  projectOnGlobe,
  projectionSpec,
  setActiveMap,
} from '../src/map/globe'
import { mapLayers, shared } from '../src/theme/tokens'
import { mapColors } from '../src/theme/map'
import { EXTRUDED_STATE, EXTRUSION_LAYER, IS_EXTRUDED } from '../src/map/choropleth'

const reduce = { value: false }
vi.mock('../src/map/createMap', () => ({ prefersReducedMotion: () => reduce.value }))

const base: StyleSpecification = {
  version: 8,
  center: [10, 10],
  zoom: 3,
  sources: { openmaptiles: { type: 'vector', url: 'https://tiles.test/planet', attribution: 'Data from OSM' } },
  layers: [
    { id: 'bg', type: 'background' },
    {
      id: 'place',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      layout: { 'text-field': ['case', ['has', 'name:nonlatin'], ['get', 'name:latin'], ['coalesce', ['get', 'name_en'], ['get', 'name']]] },
    },
    { id: 'shield', type: 'symbol', source: 'openmaptiles', 'source-layer': 'transportation_name', layout: { 'text-field': ['to-string', ['get', 'ref']] } },
  ],
}

// De abajo arriba.
const PROPIAS = [
  'countries-nodata', 'countries-fill', 'provinces-line', 'countries-line', 'borders-line', 'borders-disputed',
  'countries-selected-halo', 'countries-selected', 'countries-extrusion'
]

describe('globeStyle', () => {
  const style = globeStyle(base, 'dark', 'pmtiles://x', 'pmtiles://p/{z}/{x}/{y}', 'globe', 'es')

  it('añade los países bajo las etiquetas, con el borde del tema', () => {
    expect(style.layers.map((l) => l.id)).toEqual(['bg', ...PROPIAS, 'place', 'shield'])
    const layer = (id: string) => style.layers.find((l) => l.id === id)
    expect(layer('countries-line')).toMatchObject({ paint: { 'line-color': mapColors('dark').countryBorder } })
    expect(layer('countries-selected-halo')).toMatchObject({ layout: { 'line-join': 'round' }, paint: { 'line-color': mapColors('dark').countrySelectedHalo } })
    expect(layer('countries-selected')).toMatchObject({ layout: { 'line-join': 'round' }, paint: { 'line-color': mapColors('dark').countrySelected } })
    expect(style.sources.countries).toMatchObject({ type: 'vector', url: 'pmtiles://x', promoteId: 'ISO_A3' })
  })

  it('con límites en el mapa base, la coropleta va sobre las carreteras y bajo los límites (dark)', () => {
    const line = (id: string, src: string) => ({ id, type: 'line', source: 'openmaptiles', 'source-layer': src }) as const
    const dark = { ...base, layers: [base.layers[0], base.layers[2], line('road', 'transportation'), line('border', 'boundary'), base.layers[1]] }
    const ids = globeStyle(dark, 'dark', 'pmtiles://x', 'pmtiles://p/{z}/{x}/{y}', 'globe', 'es').layers.map((l) => l.id)
    expect(ids).toEqual(['bg', 'shield', 'road', ...PROPIAS, 'border', 'place'])
  })

  it('globo, atribución completa de OSM y sin cámara que mueva el mapa al cambiar de tema', () => {
    expect(style.projection).toEqual(projectionSpec('globe'))
    expect(style.sources.openmaptiles).toMatchObject({ attribution: expect.stringContaining('© OpenStreetMap contributors') })
    expect(style).not.toHaveProperty('center')
    expect(style).not.toHaveProperty('zoom')
  })
})

describe('etiquetas', () => {
  const style = globeStyle(base, 'dark', 'pmtiles://x', 'pmtiles://p/{z}/{x}/{y}', 'globe', 'en')

  it('los nombres van en el idioma del estado global, con la transliteración latina y el local de respaldo', () => {
    expect(style.state?.[LANGUAGE_STATE]).toEqual({ default: 'en' })
    expect(style.state?.[PROJECTION_STATE]).toEqual({ default: 'globe' })
    expect(style.layers.find((l) => l.id === 'place')).toMatchObject({
      layout: {
        'text-field': [
          'coalesce',
          ['get', ['concat', 'name:', ['global-state', LANGUAGE_STATE]]],
          ['get', 'name:latin'],
          ['get', 'name'],
        ],
        // Pegadas a la esfera solo en globo y por debajo del zoom en que ya es plano.
        'text-pitch-alignment': [
          'step',
          ['zoom'],
          ['case', ['==', ['global-state', PROJECTION_STATE], 'globe'], 'map', 'viewport'],
          FLATTEN_ZOOM[1],
          'viewport',
        ],
      },
    })
  })

  it('las referencias de carretera no cambian', () => {
    expect(style.layers.find((l) => l.id === 'shield')!.layout).toMatchObject(base.layers[2].layout!)
  })
})

describe('fitGlobeZoom', () => {
  it('en escritorio el globo llena el alto libre y en móvil el ancho', () => {
    // Radio en pantalla con el zoom calculado, con la misma fórmula de MapLibre (ver fitGlobeZoom).
    const screenRadius = (w: number, h: number) => {
      const z = fitGlobeZoom(w, h, 20, 36.87)
      const R = (512 * 2 ** z) / (2 * Math.PI * Math.cos((20 * Math.PI) / 180))
      const d = h / 2 / Math.tan((36.87 * Math.PI) / 360)
      return (d * R) / Math.sqrt(d * d + 2 * d * R)
    }
    expect(screenRadius(1280, 800)).toBeCloseTo(400 - 88)
    expect(screenRadius(375, 812)).toBeCloseTo(187.5 - 16)
  })
})

describe('fronteras', () => {
  const boundary = (id: string, filter: unknown) =>
    ({ id, type: 'line', source: 'openmaptiles', 'source-layer': 'boundary', filter, paint: { 'line-opacity': 1 } }) as unknown as LayerSpecification
  const withLimits = {
    ...base,
    layers: [...base.layers, boundary('state', ['==', ['get', 'admin_level'], 4]), boundary('country', ['==', ['get', 'admin_level'], 2])],
  }
  const { layers, sources } = globeStyle(withLimits, 'light', 'pmtiles://x', 'pmtiles://p/{z}/{x}/{y}', 'globe', 'es')
  /** Opacidad de cada línea a un zoom; 0 fuera de los suyos. */
  const opacity = (id: string, zoom: number) => {
    const l = layers.find((x) => x.id === id)! as LineLayerSpecification
    if (zoom < (l.minzoom ?? 0) || zoom >= (l.maxzoom ?? 24)) return 0
    const exp = expression.createPropertyExpression(l.paint!['line-opacity'], 'line-opacity', latest.paint_line['line-opacity'] as StylePropertySpecification)
    if (exp.result !== 'success') throw new Error(JSON.stringify(exp.value))
    return exp.value.evaluate({ zoom })
  }

  it('cada límite lo dibuja una sola fuente: 1:50m hasta z4, 1:10m de z5 a z8 y el mapa base desde z9', () => {
    const seen = (zoom: number) => ['countries-line', 'provinces-line', 'borders-line', 'borders-disputed', 'state', 'country'].map((id) => opacity(id, zoom))
    for (const z of [0, 3.9, 4]) expect(seen(z)).toEqual([1, 0, 0, 0, 0, 0])
    for (const z of [5, 6.5, 8]) expect(seen(z)).toEqual([0, 1, 1, 1, 0, 0])
    for (const z of [9, 14]) expect(seen(z)).toEqual([0, 0, 0, 0, 1, 1])
  })

  it('las 1:10m no se piden hasta z4 (sin TileJSON) y las no reconocidas van a trazos', () => {
    expect(sources.provinces).toEqual({ type: 'vector', tiles: ['pmtiles://p/{z}/{x}/{y}'], minzoom: 4, maxzoom: 7, attribution: 'Natural Earth' })
    const byId = (id: string) => layers.find((l) => l.id === id)
    expect(byId('borders-disputed')).toMatchObject({ filter: ['has', 'disputed'], paint: { 'line-dasharray': mapLayers.disputedDash } })
    expect(byId('borders-line')).toMatchObject({ filter: ['!', ['has', 'disputed']] })
    expect(byId('borders-line')!.paint).not.toHaveProperty('line-dasharray')
  })
})

describe('proyección', () => {
  it('el globo se aplana entre z5 y z6; el plano es Mercator a cualquier zoom', () => {
    expect(projectionSpec('globe')).toEqual({
      type: ['interpolate', ['linear'], ['zoom'], 5, 'vertical-perspective', 6, 'mercator'],
    })
    expect(projectionSpec('mercator')).toEqual({ type: 'mercator' })
    expect(globeStyle(base, 'light', 'pmtiles://x', 'pmtiles://p/{z}/{x}/{y}', 'mercator', 'es').projection).toEqual({ type: 'mercator' })
    expect([1.5, 5.5, 8].map((z) => globeness('globe', z))).toEqual([1, 0.5, 0])
    expect(globeness('mercator', 1.5)).toBe(0)
  })
})

describe('animateProjection', () => {
  // Como MapLibre: la expresión por zoom recién puesta se evalúa a z0 (globo) y la del estado global sigue su valor.
  function fakeMap(state: number, zoom = 1.5) {
    const projection = { transitionState: state }
    let globeness = 1
    let morphing = false
    // Teselas de la cara visible, como las pide MapLibre: con plano de corte y sin zoom mínimo.
    const tiles = {
      allowVariableZoom: () => false,
      getTileBoundingVolume: () => ({ intersectsFrustum: () => 0, intersectsPlane: () => 0 }),
    }
    const proto = {
      center: { lng: 0 },
      width: 1000,
      height: 0,
      zoom,
      getClippingPlane: () => [0, 0, 1, 0],
      getCoveringTilesDetailsProvider: () => tiles,
    }
    // Como MapLibre: cada cambio de proyección recarga las teselas.
    const reload = vi.fn()
    class TileManager {
      reload() {
        reload()
      }
      update() {}
    }
    const base = new TileManager()
    return {
      reload,
      style: { projection, tileManagers: { base } },
      _camera: { transform: Object.create(proto) as typeof proto },
      getZoom: () => zoom,
      getCenter: () => ({ distanceTo: () => 0 }),
      areTilesLoaded: vi.fn(() => true),
      redraw: vi.fn(),
      jumpTo: vi.fn(),
      easeTo: vi.fn(),
      setProjection: vi.fn(({ type }: { type: unknown }) => {
        base.reload()
        morphing = JSON.stringify(type).includes('global-state')
        projection.transitionState = morphing ? globeness : type === 'mercator' ? 0 : 1
      }),
      setGlobalStateProperty: vi.fn((_key: string, value: number) => {
        globeness = value
        if (morphing) projection.transitionState = value
      }),
    }
  }
  const asMap = (m: ReturnType<typeof fakeMap>) => m as unknown as maplibregl.Map
  beforeEach(() => {
    // Sin DOM no hay requestAnimationFrame: fotogramas de 16 ms sobre temporizadores falsos.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 16))
    vi.stubGlobal('cancelAnimationFrame', clearTimeout)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('anima el estado global del globo al plano y deja Mercator', () => {
    const map = fakeMap(1)
    const onEnd = vi.fn()
    animateProjection(asMap(map), 'mercator', 1000, onEnd)
    expect(map.setGlobalStateProperty).toHaveBeenLastCalledWith('orbe-globeness', 1)
    vi.advanceTimersByTime(500)
    const mid = map.setGlobalStateProperty.mock.lastCall![1]
    expect(mid).toBeGreaterThan(0)
    expect(mid).toBeLessThan(1)
    expect(onEnd).not.toHaveBeenCalled()
    vi.advanceTimersByTime(600)
    expect(map.setGlobalStateProperty).toHaveBeenCalledWith('orbe-globeness', 0)
    expect(map.setProjection).toHaveBeenLastCalledWith({ type: 'mercator' })
    // En reposo el estado vuelve a 1 para el halo de atmósfera.
    expect(map.setGlobalStateProperty).toHaveBeenLastCalledWith('orbe-globeness', 1)
    expect(onEnd).toHaveBeenCalledOnce()
  })

  it('mientras dura pide también la cara de atrás, y al acabar lo deshace', () => {
    const map = fakeMap(1)
    const { transform } = map._camera
    const before = transform.getCoveringTilesDetailsProvider()
    const stop = animateProjection(asMap(map), 'mercator', 1000, () => {})
    expect(transform.getClippingPlane()).toBeNull()
    const during = transform.getCoveringTilesDetailsProvider() as unknown as ReturnType<maplibregl.Map['_camera']['transform']['getCoveringTilesDetailsProvider']>
    const options = {} as Parameters<typeof during.allowVariableZoom>[1]
    expect(during.allowVariableZoom({} as never, options)).toBe(true)
    expect([0, 3].map((z) => options.calculateTileZoom!(z, 0, 0, 0, 0))).toEqual([2, 3])
    // Teselas de z2 de la fila 0 que se piden en cada copia del mundo.
    const asked = () =>
      [-1, 0, 1].map((wrap) =>
        [0, 1, 2, 3].filter((x) => during.getTileBoundingVolume({ x, y: 0, z: 2 }, wrap, 0, options).intersectsFrustum({} as never)),
      )
    // Mientras espera, ya todo: sobre el globo entero las copias caen encima del mundo.
    transform.center = { lng: 100 }
    expect(asked()).toEqual([[], [1, 2, 3], [0, 1]])
    vi.advanceTimersByTime(20)
    transform.center = { lng: 0 }
    // Curvo: el mundo una sola vez, repartido alrededor del centro (a 100° E, más hacia el este).
    expect(asked()).toEqual([[], [0, 1, 2, 3], []])
    transform.center = { lng: 100 }
    expect(asked()).toEqual([[], [1, 2, 3], [0]])
    // Casi plano: también lo que sigue por cada lado, que antes aparecía de golpe al acabar.
    map.style.projection.transitionState = 0.1
    expect(asked()).toEqual([[], [1, 2, 3], [0, 1]])
    stop()
    expect(transform.getClippingPlane()).not.toBeNull()
    expect(transform.getCoveringTilesDetailsProvider()).toBe(before)
  })

  it('solo recarga las teselas al empezar desde el plano: las de globo valen para todo lo demás', () => {
    const flatten = fakeMap(1)
    animateProjection(asMap(flatten), 'mercator', 1000, () => {})
    vi.advanceTimersByTime(1100)
    expect(flatten.setProjection).toHaveBeenLastCalledWith({ type: 'mercator' })
    expect(flatten.reload).not.toHaveBeenCalled()
    flatten.setProjection({ type: 'mercator' })
    expect(flatten.reload).toHaveBeenCalledTimes(1)
    const curve = fakeMap(0)
    animateProjection(asMap(curve), 'globe', 1000, () => {})
    vi.advanceTimersByTime(1100)
    expect(curve.reload).toHaveBeenCalledTimes(1)
  })

  it('no empieza hasta tener las teselas, con un tope', () => {
    const map = fakeMap(1)
    map.areTilesLoaded.mockReturnValue(false)
    animateProjection(asMap(map), 'mercator', 1000, () => {})
    vi.advanceTimersByTime(480)
    expect(map.style.projection.transitionState).toBe(1)
    vi.advanceTimersByTime(500)
    expect(map.style.projection.transitionState).toBeLessThan(1)
  })

  it('cortarla deja ya la proyección final; sin nada que animar, cambia al momento', () => {
    const map = fakeMap(0)
    const onEnd = vi.fn()
    const stop = animateProjection(asMap(map), 'globe', 1000, onEnd)
    stop()
    stop()
    expect(map.setProjection).toHaveBeenLastCalledWith(projectionSpec('globe'))
    expect(onEnd).toHaveBeenCalledOnce()
    // A z8 el globo ya se ve plano: pasar a Mercator no tiene animación.
    const lejos = fakeMap(0, 8)
    animateProjection(asMap(lejos), 'mercator', 1000, onEnd)
    expect(lejos.setGlobalStateProperty.mock.calls).toEqual([['orbe-globeness', 1]])
    expect(lejos.setProjection).toHaveBeenCalledWith({ type: 'mercator' })
  })

  it('doble clic: la segunda parte de donde iba la primera, leído antes de cortarla (como GlobeMap)', () => {
    const map = fakeMap(1)
    const stop = animateProjection(asMap(map), 'mercator', 1000, () => {})
    vi.advanceTimersByTime(500)
    const from = map.style.projection.transitionState
    expect(from).toBeGreaterThan(0)
    expect(from).toBeLessThan(1)
    stop()
    // Cortar deja Mercator: leído ahora daría 0 y el mapa saltaría.
    expect(map.style.projection.transitionState).toBe(0)
    map.setGlobalStateProperty.mockClear()
    animateProjection(asMap(map), 'globe', 1000, () => {}, from)
    expect(map.setGlobalStateProperty.mock.calls[0]).toEqual(['orbe-globeness', from])
  })
})

describe('boundsFor', () => {
  it('deja igual un encuadre normal', () => {
    expect(boundsFor([-18.17, 27.64, 4.33, 43.77])).toEqual([
      [-18.17, 27.64],
      [4.33, 43.77],
    ])
  })

  it('suma 360 al este si cruza el antimeridiano (Fiyi)', () => {
    expect(boundsFor([177.28, -18.29, -179.79, -16.02])).toEqual([
      [177.28, -18.29],
      [180.21, -16.02],
    ])
  })
})

describe('flyToBounds', () => {
  const fitBounds = vi.fn()
  const flyTo = vi.fn()
  const easing = { value: false }
  const projection = { value: 'mercator' as unknown }
  setActiveMap({
    fitBounds,
    flyTo,
    isMoving: () => easing.value,
    getContainer: () => ({ clientWidth: 1280, clientHeight: 800 }),
    getProjection: () => ({ type: projection.value }),
    getVerticalFieldOfView: () => 36.87,
  } as unknown as maplibregl.Map)

  it('limita el zoom a z6, usa la duración de cámara del tema y deja libres los paneles', () => {
    flyToBounds([179.08, -9.0, 179.24, -8.47])
    expect(fitBounds.mock.lastCall![1]).toMatchObject({
      maxZoom: 6,
      duration: parseInt(shared.motion.camera),
      padding: { top: 88, bottom: 32, left: 416, right: 416 },
    })
  })

  it('no repite el vuelo al mismo encuadre mientras dura; a otro sí', () => {
    fitBounds.mockClear()
    easing.value = true
    flyToBounds([1, 2, 3, 4])
    flyToBounds([1, 2, 3, 4])
    flyToBounds([5, 6, 7, 8])
    easing.value = false
    flyToBounds([5, 6, 7, 8])
    expect(fitBounds).toHaveBeenCalledTimes(3)
  })

  it('con prefers-reduced-motion, sin animación', () => {
    reduce.value = true
    flyToBounds([72.68, -0.7, 73.76, 7.11])
    expect(fitBounds.mock.lastCall![1]).toMatchObject({ duration: 0 })
  })

  it('en globo, un país grande vuela al encuadre de globeFit; uno pequeño (ya casi plano) sigue con fitBounds', () => {
    projection.value = projectionSpec('globe').type
    fitBounds.mockClear()
    flyToBounds([19.6, 41.19, -169.72, 81.86])
    expect(flyTo.mock.lastCall![0]).toMatchObject(
      globeFit([19.6, 41.19, -169.72, 81.86], 1280, 800, countryPadding(1280, 800, false), 36.87),
    )
    expect(fitBounds).not.toHaveBeenCalled()
    flyToBounds([179.08, -9.0, 179.24, -8.47])
    expect(fitBounds).toHaveBeenCalledOnce()
    projection.value = 'mercator'
  })
})

describe('globeFit', () => {
  const FOV = 36.87
  const fit = (bbox: [number, number, number, number], w: number, h: number, mobile: boolean) =>
    globeFit(bbox, w, h, countryPadding(w, h, mobile), FOV)
  const RUS: [number, number, number, number] = [19.6, 41.19, -169.72, 81.86]
  const FJI: [number, number, number, number] = [174.58, -21.71, -178.25, -12.47]
  const NZL: [number, number, number, number] = [165.88, -52.58, -176.12, -34.42]

  it('cerca del ecuador y sin relleno coincide con el centro del encuadre y casi con el zoom Mercator', () => {
    const { center, zoom } = globeFit([-5, -5, 5, 5], 448, 448, { top: 0, bottom: 0, left: 0, right: 0 }, FOV)
    expect(center[0]).toBeCloseTo(0)
    expect(center[1]).toBeCloseTo(0)
    expect(zoom).toBeCloseTo(Math.log2((448 * 36) / 512), 1)
  })

  it('Rusia en escritorio: centro sobre el país (no recortado hacia el ecuador) y zoom de país', () => {
    const { center, zoom } = fit(RUS, 1280, 800, false)
    expect(center[0]).toBeCloseTo(104.94)
    expect(center[1]).toBeGreaterThan(61)
    expect(center[1]).toBeLessThan(80)
    expect(zoom).toBeGreaterThan(0)
    expect(zoom).toBeLessThan(2)
  })

  it('Rusia en móvil: el centro baja para que el país quede sobre la hoja, y más cerca que el zoom recortado de antes', () => {
    const { center, zoom } = fit(RUS, 390, 844, true)
    expect(center[1]).toBeLessThan(41.19)
    expect(zoom).toBeGreaterThan(1)
  })

  it('EE. UU. en móvil: Alaska no queda tras el horizonte aunque el país no se centre del todo en el hueco', () => {
    const USA: Bbox = [-172.0, 24.54, -66.98, 71.41]
    for (const [w, h] of [[390, 844], [375, 812]]) {
      const { center, zoom } = fit(USA, w, h, true)
      const d = h / 2 / Math.tan((FOV * Math.PI) / 360)
      const radius = (512 * 2 ** zoom) / (2 * Math.PI * Math.cos((center[1] * Math.PI) / 180))
      // Utqiagvik, el punto más al norte, y Nome, al oeste.
      for (const city of [[-156.79, 71.29], [-165.41, 64.5]]) {
        expect(horizonSlack(projectOnGlobe(city, center, radius, d).z, radius, d)).toBeGreaterThanOrEqual(-1e-6)
      }
      expect(center[1]).toBeGreaterThan(0)
    }
  })

  it.each([
    ['FJI', FJI, 1280, 800, false],
    ['FJI', FJI, 390, 844, true],
    ['NZL', NZL, 1280, 800, false],
    ['NZL', NZL, 390, 844, true],
  ] as const)('%s (cruza el antimeridiano) en %i px: centro junto a 180° y zoom de país', (_, bbox, w, h, mobile) => {
    const { center, zoom } = fit([...bbox], w, h, mobile)
    expect(Math.abs(center[0])).toBeGreaterThan(170)
    expect(Math.abs(center[0])).toBeLessThanOrEqual(180)
    expect(center[1]).toBeLessThan(bbox[3])
    expect(zoom).toBeGreaterThan(2.5)
    expect(zoom).toBeLessThanOrEqual(MAX_FIT_ZOOM)
  })
})

describe('globeFit con todos los países de countries.json', () => {
  const countries: { a3: string; bbox: Bbox }[] = JSON.parse(
    readFileSync(new URL('../../data/geo/countries.json', import.meta.url), 'utf8'),
  )
  // Imposibles de meter en el hueco: ATA rodea el polo y su encuadre abarca todas las longitudes; con el tope de ±80°
  // del centro, en móvil la mitad sur queda bajo la hoja (se ve entera en el lienzo, que también se comprueba).
  const FUERA_DEL_HUECO = new Set(['ATA'])
  const TOLERANCIA = 8

  it.each([
    [1280, 800, false],
    [390, 844, true],
    [375, 812, true],
  ])('a %i×%i ningún contorno queda tras el horizonte ni fuera de la ventana', (w, h, mobile) => {
    const pad = countryPadding(w, h, mobile)
    const d = h / 2 / Math.tan((36.87 * Math.PI) / 360)
    const fallos: string[] = []
    for (const { a3, bbox } of countries) {
      const { center, zoom } = globeFit(bbox, w, h, pad, 36.87)
      expect(Number.isFinite(zoom), a3).toBe(true)
      // Por encima de FLATTEN_ZOOM[0] vuela fitBounds y no este encuadre.
      if (zoom >= FLATTEN_ZOOM[0]) continue
      const radius = (512 * 2 ** zoom) / (2 * Math.PI * Math.cos((center[1] * Math.PI) / 180))
      const pts = bboxOutline(bbox).map((p) => projectOnGlobe(p, center, radius, d))
      const out = (l: number, r: number, t: number, b: number) => Math.max(0, ...pts.map((p) => Math.max(l - p.x, p.x - r, t - p.y, p.y - b)))
      if (Math.min(...pts.map((p) => horizonSlack(p.z, radius, d))) < -1e-6) fallos.push(`${a3} tras el horizonte`)
      if (out(-w / 2, w / 2, -h / 2, h / 2) > TOLERANCIA) fallos.push(`${a3} fuera del lienzo`)
      if (!FUERA_DEL_HUECO.has(a3) && out(-w / 2 + pad.left, w / 2 - pad.right, -h / 2 + pad.top, h / 2 - pad.bottom) > TOLERANCIA) {
        fallos.push(`${a3} fuera del hueco`)
      }
    }
    expect(fallos).toEqual([])
  })
})

describe('countryPadding', () => {
  it('en móvil deja libre media altura para la hoja', () => {
    expect(countryPadding(390, 844, true)).toEqual({ top: 88, bottom: 438, left: 16, right: 16 })
  })

  it('en un lienzo pequeño reduce el relleno para que quepa el país', () => {
    const { left, right } = countryPadding(600, 800, false)
    expect(left! + right!).toBeCloseTo(400)
  })
})

it('en 3D se ocultan etiquetas y límites, se apaga el halo y se ven las alturas; el estado sale del store', () => {
  const style = globeStyle(base, 'dark', 'pmtiles://x', 'pmtiles://p/{z}/{x}/{y}', 'globe', 'es', true)
  expect(style.state![EXTRUDED_STATE]).toEqual({ default: true })
  expect(style.light).toEqual({ intensity: mapLayers.extrusionLight })
  const visibility = (id: string) => style.layers.find((l) => l.id === id)!.layout?.visibility
  for (const id of ['place', 'shield', 'countries-line', 'provinces-line', 'borders-line'])
    expect(visibility(id), id).toEqual(['case', IS_EXTRUDED, 'none', 'visible'])
  expect(visibility(EXTRUSION_LAYER)).toEqual(['case', IS_EXTRUDED, 'visible', 'none'])
  expect(validateStyleMin(style)).toEqual([])
})

describe('heightFactor', () => {
  const FOV = 36.87
  it.each([[1280, 800], [375, 812], [2560, 1440]])('en %i × %i no toca la vista inicial, a ninguna latitud', (w, h) => {
    for (const lat of [0, 20, 60]) expect(heightFactor(fitGlobeZoom(w, h, lat, FOV), lat, w, h, FOV)).toBeCloseTo(1, 9)
    expect(heightFactor(0, 0, w, h, FOV)).toBe(1)
  })

  it('de cerca baja sin saltos a la mitad por cada nivel, y no cambia al moverse en latitud por el globo', () => {
    const at = (zoom: number, lat = 0) => heightFactor(zoom, lat, 1280, 800, FOV)
    expect(at(5) / at(4)).toBeCloseTo(0.5)
    for (let z = 0; z < 8; z += 0.01) expect(at(z) - at(z + 0.01)).toBeLessThan(0.01)
    // En el globo MapLibre cambia el zoom con la latitud para conservar el radio.
    expect(at(4 + Math.log2(Math.cos(Math.PI / 3)), 60)).toBeCloseTo(at(4))
    // España, como la encuadra el buscador en escritorio.
    expect(at(3.97, 37)).toBeCloseTo(0.25, 1)
  })
})
