// Globo de la app: estilo base con tema, capa de países de data/geo y cámara para el buscador.
import type * as maplibregl from 'maplibre-gl'
import type {
  ExpressionSpecification,
  LayerSpecification,
  LngLatBoundsLike,
  ProjectionSpecification,
  StyleSpecification,
} from 'maplibre-gl'
// Sin pasar por theme/index, que inyecta CSS y fuentes: así se puede probar sin DOM.
import { mapLayers, reducedMotion, shared, type ThemeName } from '../theme/tokens'
import { GLOBENESS_STATE as MORPH_STATE, countryLineWidth, countrySelectedHaloLineWidth, countrySelectedLineWidth, mapColors, provinceLineWidth, themeMapStyle } from '../theme/map'
import { prefersReducedMotion, type ProjectionType } from './createMap'
import type { Language } from '../state/store'
import { MOBILE } from '../ui/catalog'
import { choroplethLayers, COUNTRY_ID_PROPERTY, EXTRUDED_STATE, extrusionLayer, IS_EXTRUDED, SELECTED_STATE } from './choropleth'

/** Encuadre [oeste, sur, este, norte] de `data/geo/countries.json`. */
export type Bbox = [number, number, number, number]

/** Techo de zoom del PMTiles de países: más cerca, los microestados (TUV, MDV) se quedan sin geometría. */
export const MAX_FIT_ZOOM = 6
/** En globo, zoom en que empieza a aplanarse y zoom en que ya es Mercator. */
export const FLATTEN_ZOOM = [5, 6] as const
const BASE_SOURCE = 'openmaptiles'
/** Estado global de MapLibre con el idioma de las etiquetas: cambiarlo no recarga el estilo ni mueve la cámara. */
export const LANGUAGE_STATE = 'orbe-language'
/** Estado global con la proyección elegida (`ProjectionType`), para alinear las etiquetas. */
export const PROJECTION_STATE = 'orbe-projection'
// `name:es` o `name:en`; si falta, la transliteración latina y, en último caso, el nombre local; sin otro debajo.
const LABEL_FIELD = [
  'coalesce',
  ['get', ['concat', 'name:', ['global-state', LANGUAGE_STATE]]],
  ['get', 'name:latin'],
  ['get', 'name'],
]
// En globo, pegadas a la esfera para que no salgan del disco (MapLibre solo oculta un símbolo de pantalla si su anclaje
// queda tras el horizonte); en plano, y en globo ya aplanado por zoom, de cara a la pantalla para que se lean inclinadas.
const LABEL_PITCH = [
  'step',
  ['zoom'],
  ['case', ['==', ['global-state', PROJECTION_STATE], 'globe'], 'map', 'viewport'],
  FLATTEN_ZOOM[1],
  'viewport',
]

/** Etiquetas del mapa base en el idioma de `LANGUAGE_STATE`; las que no son nombres (refs de carretera) no cambian. */
function localizeLabels(layers: LayerSpecification[]): LayerSpecification[] {
  return layers.map((l) =>
    l.type === 'symbol' && JSON.stringify(l.layout?.['text-field'] ?? null).includes('["get","name"]')
      ? ({
          ...l,
          layout: { ...l.layout, 'text-field': LABEL_FIELD, 'text-pitch-alignment': LABEL_PITCH },
        } as LayerSpecification)
      : l,
  )
}
// Marca legal exigida por la ODbL; los nombres propios no se traducen (`lang`: WCAG 3.1.2).
const BASE_ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> ' +
  '<a href="https://www.openmaptiles.org/" target="_blank">© OpenMapTiles</a> ' +
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" lang="en">© OpenStreetMap contributors</a>'
/** La misma marca en texto, para la imagen exportada. */
export const BASE_CREDITS = BASE_ATTRIBUTION.replace(/<[^>]*>/g, '')

/**
 * Quién dibuja los límites según el zoom, cada relevo con un fundido de un nivel para que no se vean dobles: de lejos,
 * `countries-line` (1:50m, también la costa); desde `near`, las provincias y fronteras 1:10m; desde `base`, los del
 * mapa base (OpenStreetMap), porque los 1:10m ya se separan de ríos y calles.
 */
const LIMITS = { near: 4, base: 8 } as const
const fade = (...stops: number[]): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], ...stops]
const PROVINCES = { type: 'line', source: 'provinces', minzoom: LIMITS.near, maxzoom: LIMITS.base + 1, layout: { 'line-join': 'round' } } as const
const PROVINCES_OPACITY = fade(LIMITS.near, 0, LIMITS.near + 1, 1, LIMITS.base, 1, LIMITS.base + 1, 0)

const isBoundary = (l: LayerSpecification) => l.type === 'line' && l['source-layer'] === 'boundary'

/**
 * Estilo final del globo: tema de `theme/`, la proyección elegida, atribución completa de OSM y las capas propias.
 * Se usa como `transformStyle`, así que en cada `setStyle` (cambio de tema) las capas propias viajan con el estilo
 * y el diff no las borra. Sin centro ni zoom: el cambio de tema no mueve la cámara.
 */
export function globeStyle(
  base: StyleSpecification,
  theme: ThemeName,
  countriesUrl: string,
  provincesTiles: string,
  projection: ProjectionType,
  language: Language,
  extruded = false,
): StyleSpecification {
  const style = themeMapStyle(base, theme)
  delete style.center
  delete style.zoom
  delete style.bearing
  delete style.pitch
  const layers = localizeLabels(style.layers).map((l) =>
    isBoundary(l)
      ? ({ ...l, minzoom: LIMITS.base, paint: { ...l.paint, 'line-opacity': fade(LIMITS.base, 0, LIMITS.base + 1, 1) } } as LayerSpecification)
      : l,
  )
  // Sobre carreteras y vías (la coropleta las tapa) y bajo los límites y etiquetas del mapa base, que siguen legibles.
  // En dark hay símbolos (nombres de agua) antes que las carreteras: por eso manda la primera capa de límites.
  const boundary = layers.findIndex(isBoundary)
  const firstSymbol = layers.findIndex((l) => l.type === 'symbol')
  const at = boundary >= 0 ? boundary : firstSymbol >= 0 ? firstSymbol : layers.length
  layers.splice(at, 0, ...choroplethLayers(theme), {
    ...PROVINCES,
    id: 'provinces-line',
    'source-layer': 'provinces',
    paint: { 'line-color': mapColors(theme).provinceBorder, 'line-width': provinceLineWidth, 'line-opacity': PROVINCES_OPACITY },
  }, {
    id: 'countries-line',
    type: 'line',
    source: 'countries',
    'source-layer': 'countries',
    maxzoom: LIMITS.near + 1,
    paint: {
      'line-color': mapColors(theme).countryBorder,
      'line-width': countryLineWidth,
      'line-opacity': fade(LIMITS.near, 1, LIMITS.near + 1, 0),
    },
  }, ...[false, true].map((disputed): LayerSpecification => ({
    ...PROVINCES,
    id: disputed ? 'borders-disputed' : 'borders-line',
    'source-layer': 'borders',
    filter: disputed ? ['has', 'disputed'] : ['!', ['has', 'disputed']],
    paint: {
      'line-color': mapColors(theme).countryBorder,
      'line-width': countryLineWidth,
      'line-opacity': PROVINCES_OPACITY,
      ...(disputed && { 'line-dasharray': [...mapLayers.disputedDash] }),
    },
  })), {
    // Halo oscuro bajo el contorno: con él la línea da ≥ 3:1 sobre cualquier color de la coropleta (#128).
    id: 'countries-selected-halo',
    type: 'line',
    source: 'countries',
    'source-layer': 'countries',
    layout: { 'line-join': 'round' },
    paint: {
      'line-color': mapColors(theme).countrySelectedHalo,
      'line-width': countrySelectedHaloLineWidth,
      'line-opacity': ['case', ['boolean', ['feature-state', SELECTED_STATE], false], 1, 0],
    },
  }, {
    // Capa propia encima de los límites: así ninguna frontera vecina tapa el contorno del país seleccionado.
    id: 'countries-selected',
    type: 'line',
    source: 'countries',
    'source-layer': 'countries',
    layout: { 'line-join': 'round' },
    paint: {
      'line-color': mapColors(theme).countrySelected,
      'line-width': countrySelectedLineWidth,
      'line-opacity': ['case', ['boolean', ['feature-state', SELECTED_STATE], false], 1, 0],
    },
  }, extrusionLayer(theme))
  const baseSource = style.sources[BASE_SOURCE]
  // El halo se pinta sobre todo lo demás y velaría los países altos: en 3D se apaga.
  const [interpolate, curve, zoom, z0, halo, ...rest] = style.sky!['atmosphere-blend'] as unknown[]
  const sky = {
    ...style.sky,
    'atmosphere-blend': [interpolate, curve, zoom, z0, ['case', IS_EXTRUDED, 0, halo], ...rest],
  } as StyleSpecification['sky']
  return {
    ...style,
    sky,
    projection: projectionSpec(projection),
    state: { ...style.state, [LANGUAGE_STATE]: { default: language }, [PROJECTION_STATE]: { default: projection }, [EXTRUDED_STATE]: { default: extruded } },
    light: { intensity: mapLayers.extrusionLight },
    sources: {
      ...style.sources,
      ...(baseSource?.type === 'vector' && { [BASE_SOURCE]: { ...baseSource, attribution: BASE_ATTRIBUTION } }),
      countries: { type: 'vector', url: countriesUrl, attribution: 'Natural Earth', promoteId: COUNTRY_ID_PROPERTY },
      // Con `tiles` y no `url`, no se pide ni la cabecera hasta llegar a `minzoom`.
      provinces: { type: 'vector', tiles: [provincesTiles], minzoom: LIMITS.near, maxzoom: 7, attribution: 'Natural Earth' },
    },
    layers: layers.map((l) => (l.type === 'symbol' || FLAT_ONLY.includes(l.id) || isBoundary(l) ? flatOnly(l) : l)),
  }
}

/**
 * Oculta la capa con los países en 3D. Etiquetas y límites se quedan en el suelo: las etiquetas caerían sobre la tapa de
 * otro país, y los límites asomarían a trozos entre los más bajos.
 */
const flatOnly = (l: LayerSpecification): LayerSpecification =>
  l.layout?.visibility === 'none'
    ? l
    : ({ ...l, layout: { ...l.layout, visibility: ['case', IS_EXTRUDED, 'none', 'visible'] } } as LayerSpecification)
// El contorno del elegido lo sustituye su color, y sin él cada tanda de feature-state cuesta un tercio menos.
const FLAT_ONLY = ['provinces-line', 'countries-line', 'borders-line', 'borders-disputed', 'countries-selected-halo', 'countries-selected']

/** Límites para `fitBounds`: si oeste > este, el encuadre cruza el antimeridiano y el este pasa a este + 360. */
export function boundsFor([w, s, e, n]: Bbox): LngLatBoundsLike {
  return [
    [w, s],
    [w > e ? e + 360 : e, n],
  ]
}

let active: maplibregl.Map | null = null

/** Registra el mapa de la app para `flyToBounds`; `null` al desmontarlo. */
export function setActiveMap(map: maplibregl.Map | null): void {
  active = map
}

export const getActiveMap = () => active

/** Píxeles de una longitud CSS (`clamp()`, `dvh`…) medida en el documento; sin DOM (Vitest), `fallback`. */
function cssPx(value: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const probe = document.createElement('div')
  probe.style.cssText = `position:absolute;visibility:hidden;width:${value}`
  document.body.append(probe)
  const px = probe.offsetWidth
  probe.remove()
  return px
}

const GAP = 16
type Padding = Required<maplibregl.PaddingOptions>

/**
 * Relleno del encuadre de un país: libre la barra superior y, en escritorio, los paneles laterales (la ficha a la
 * derecha y el catálogo a la izquierda, del mismo ancho); en móvil, la hoja inferior a media altura. Nunca más que el
 * lienzo, o `fitBounds` no encuadra.
 */
export function countryPadding(width: number, height: number, mobile: boolean): Padding {
  const top = 88
  const pad = mobile
    ? { top, bottom: cssPx(shared.layout.sheetHalf, height / 2) + GAP, left: GAP, right: GAP }
    : { top, bottom: 32, left: cssPx(shared.layout.sidePanel, 400) + GAP, right: cssPx(shared.layout.sidePanel, 400) + GAP }
  // Al menos un tercio del lienzo para el país.
  const fit = (a: number, b: number, size: number) => Math.min(1, (size * 2) / 3 / Math.max(1, a + b))
  const kx = fit(pad.left, pad.right, width)
  const ky = fit(pad.top, pad.bottom, height)
  return { top: pad.top * ky, bottom: pad.bottom * ky, left: pad.left * kx, right: pad.right * kx }
}

let flying = ''
let flightPitch: number | null = null

/** Inclinación a la que va la cámara (`attachTilt`); los vuelos la llevan consigo, porque cortan la animación que la ponía. */
export const getFlightPitch = () => flightPitch
export function setFlightPitch(pitch: number | null): void {
  flightPitch = pitch
}

/**
 * Lleva la cámara al encuadre de un país (buscador, clasificación, selección en el mapa). Con
 * `prefers-reduced-motion`, sin animación. Si ya vuela a ese mismo encuadre no empieza otro vuelo: el buscador y la
 * clasificación lo llaman y además seleccionan el país, que vuelve a pedirlo. No hace nada si el mapa aún no existe.
 */
export function flyToBounds(bbox: Bbox): void {
  if (!active) return
  const key = bbox.join()
  if (key === flying && active.isMoving()) return
  flying = key
  const { clientWidth: w, clientHeight: h } = active.getContainer()
  const padding = countryPadding(w, h, !!globalThis.matchMedia?.(MOBILE).matches)
  const duration = prefersReducedMotion() ? 0 : cameraMs()
  const globe = active.getProjection()?.type !== 'mercator' && globeFit(bbox, w, h, padding, active.getVerticalFieldOfView())
  // En plano, y en un globo ya casi plano por zoom, el encuadre de MapLibre (Mercator) es el bueno.
  const pitch = flightPitch !== null && { pitch: flightPitch }
  if (globe && globe.zoom < FLATTEN_ZOOM[0]) active.flyTo({ ...globe, ...pitch, duration })
  else active.fitBounds(boundsFor(bbox), { padding, maxZoom: MAX_FIT_ZOOM, ...pitch, duration })
}

/** Margen sobre el horizonte: fracción del radio angular de la parte visible del globo que se deja libre. */
export const HORIZON_MARGIN = 0.15

/**
 * Holgura, en radianes, de un punto con `z` (coseno de su distancia al centro, de `projectOnGlobe`) frente al horizonte
 * menos `HORIZON_MARGIN`: negativa si queda tras él o demasiado cerca para leerse.
 */
export function horizonSlack(z: number, radius: number, d: number): number {
  return (1 - HORIZON_MARGIN) * Math.acos(radius / (d + radius)) - Math.acos(Math.min(1, z))
}

/**
 * Punto [lng, lat] del globo mirado desde encima de `center`, como lo pinta MapLibre: esfera de radio `radius` px con
 * la cámara a `d` px de su superficie (como `fitGlobeZoom`). Devuelve px desde el centro del lienzo (y hacia abajo) y
 * `z`, el coseno de la distancia angular al centro: se ve si `z` > radius / (d + radius).
 */
export function projectOnGlobe([lng, lat]: number[], [lng0, lat0]: number[], radius: number, d: number) {
  const rad = Math.PI / 180
  const [dl, p, p0] = [(lng - lng0) * rad, lat * rad, lat0 * rad]
  const z = Math.sin(p0) * Math.sin(p) + Math.cos(p0) * Math.cos(p) * Math.cos(dl)
  const k = (d * radius) / (d + radius * (1 - z))
  return {
    x: k * Math.cos(p) * Math.sin(dl),
    y: -k * (Math.cos(p0) * Math.sin(p) - Math.sin(p0) * Math.cos(p) * Math.cos(dl)),
    z,
  }
}

/** Contorno del encuadre: los cuatro lados y no solo las esquinas, porque los paralelos se curvan en el globo. */
export function bboxOutline(bbox: Bbox, steps = 16): number[][] {
  const [[w, s], [e, n]] = boundsFor(bbox) as [[number, number], [number, number]]
  return Array.from({ length: steps + 1 }, (_, i) => i / steps).flatMap((t) => [
    [w + (e - w) * t, s], [w + (e - w) * t, n], [w, s + (n - s) * t], [e, s + (n - s) * t],
  ])
}

/**
 * Cámara que encuadra `bbox` en el globo dentro del lienzo menos `padding`. `fitBounds` parte del centro Mercator,
 * que en un país grande y al norte (RUS) cae cerca del polo, y MapLibre lo recorta a la latitud que deja a ese zoom:
 * el país queda pegado al borde del disco. Aquí se proyecta el contorno (`projectOnGlobe`) y se ajustan a la vez el
 * centro, hasta que el contorno quede centrado en el hueco libre, y el radio, hasta que lo llene. Sin `offset`: el
 * tamaño del globo depende de la latitud del centro. Si centrarlo en el hueco deja parte del contorno tras el horizonte
 * (USA en móvil: Alaska), el hueco se acerca al centro del lienzo, con el mismo tamaño, lo justo para que se vea entero.
 */
export function globeFit(bbox: Bbox, width: number, height: number, padding: Padding, fovDeg: number): { center: [number, number]; zoom: number } {
  const [[w, s], [e, n]] = boundsFor(bbox) as [[number, number], [number, number]]
  const rad = Math.PI / 180
  const d = height / 2 / Math.tan((fovDeg * rad) / 2)
  const free = { w: Math.max(1, width - padding.left - padding.right), h: Math.max(1, height - padding.top - padding.bottom) }
  const outline = bboxOutline(bbox)
  const maxRadius = (lat: number) => (512 * 2 ** MAX_FIT_ZOOM) / (2 * Math.PI * Math.cos(lat * rad))
  // `t` = 1: centrado en el hueco; 0: en el centro del lienzo.
  const solve = (t: number) => {
    const target = { x: (t * (padding.left - padding.right)) / 2, y: (t * (padding.top - padding.bottom)) / 2 }
    let [lng0, lat0] = [(w + e) / 2, (s + n) / 2]
    let radius = Math.min(free.w, free.h) / 2
    let clearance = Infinity
    // Converge en pocas vueltas: cada una corrige el error que deja la perspectiva en la anterior.
    for (let i = 0; i < 20; i++) {
      const pts = outline.map((p) => projectOnGlobe(p, [lng0, lat0], radius, d))
      const [x0, x1] = [Math.min(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.x))]
      const [y0, y1] = [Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.y))]
      clearance = Math.min(...pts.map((p) => horizonSlack(p.z, radius, d)))
      // Contorno a la derecha (abajo) del hueco: el centro va al este (al sur). Cerca del centro, 1 px ≈ 1/R rad.
      lng0 += ((x0 + x1) / 2 - target.x) / radius / Math.max(0.1, Math.cos(lat0 * rad)) / rad
      lat0 = Math.max(-80, Math.min(80, lat0 - ((y0 + y1) / 2 - target.y) / radius / rad))
      radius = Math.min(radius * Math.min(free.w / (x1 - x0), free.h / (y1 - y0)), maxRadius(lat0))
    }
    return { lng0, lat0, radius, clearance }
  }
  let best = solve(1)
  if (best.clearance < 0) {
    // El mayor `t` que deja todo el contorno a la vista, por bisección (10 pasos: < 0,1 % del desplazamiento).
    let [lo, hi] = [0, 1]
    best = solve(0)
    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) / 2
      const r = solve(mid)
      if (r.clearance >= 0) [lo, best] = [mid, r]
      else hi = mid
    }
  }
  const { lng0, lat0, radius } = best
  return { center: [((lng0 % 360) + 540) % 360 - 180, lat0], zoom: Math.log2((radius * 2 * Math.PI * Math.cos(lat0 * rad)) / 512) }
}

/** Duración de las transiciones de cámara del tema; corta con `prefers-reduced-motion`. */
export function cameraMs(): number {
  return parseInt(prefersReducedMotion() ? reducedMotion.camera : shared.motion.camera, 10)
}

/** Proyección del estilo: el globo se aplana solo entre los zooms de `FLATTEN_ZOOM`; el plano lo es a cualquier zoom. */
export function projectionSpec(projection: ProjectionType): ProjectionSpecification {
  if (projection === 'mercator') return { type: 'mercator' }
  const [from, to] = FLATTEN_ZOOM
  return { type: ['interpolate', ['linear'], ['zoom'], from, 'vertical-perspective', to, 'mercator'] }
}

/** Lo curvo que se ve el mapa con esa proyección y zoom: 1 globo, 0 plano. */
export function globeness(projection: ProjectionType, zoom: number): number {
  if (projection === 'mercator') return 0
  const [from, to] = FLATTEN_ZOOM
  return Math.min(1, Math.max(0, (to - zoom) / (to - from)))
}

// Teselas de z2 como mínimo: con las de z0 y z1, media vuelta a cada lado del centro no se puede repartir por igual.
const MORPH_MIN_TILE_ZOOM = 2
// Por debajo de lo curvo que es 0,5, los bordes del mundo se abren hacia fuera y se les puede pegar lo que sigue. Por
// encima se pliegan hacia dentro y se verían continentes repetidos.
const MORPH_COPIES_UNTIL = 0.5

/**
 * En globo MapLibre solo pide las teselas de la cara visible, y al desenrollarlo faltaría la de atrás. Mientras dura,
 * pide media vuelta a cada lado del centro y, cuando ya es casi plano, las copias del mundo que quepan en la ventana,
 * para que los lados no aparezcan ni se quiten de golpe. Es API interna de MapLibre: revisarla al subir de versión.
 * Mientras `waiting`, pide ya todas las copias: sobre el globo entero caen justo encima del mundo y no se ven.
 * Devuelve cómo deshacerlo.
 */
function showWholeWorld(map: maplibregl.Map, waiting: () => boolean): () => void {
  const transform = map._camera.transform
  const globe = transform.getCoveringTilesDetailsProvider()
  // Media ventana (en diagonal), en vueltas al mundo del mapa plano.
  const window = Math.hypot(transform.width, transform.height) / 2 / (512 * 2 ** transform.zoom)
  /** Si no se pide una tesela de `size` vueltas que empieza a `west` vueltas del centro. */
  const isFar = (west: number, size: number) => {
    const flat = waiting() ? 1 : 1 - (map.style.projection?.transitionState ?? 1) / MORPH_COPIES_UNTIL
    // Plegado, cada tesela una sola vez: donde quede más cerca del centro.
    if (flat <= 0) return west + size / 2 >= 0.5 || west + size / 2 < -0.5
    const reach = 0.5 + Math.max(0, window - 0.5) * flat
    return west >= reach || west + size <= -reach
  }
  const tiles: typeof globe = Object.assign(Object.create(globe), {
    allowVariableZoom: (...[tr, options]: Parameters<typeof globe.allowVariableZoom>) => {
      // `options` es de esta llamada: no cambia el estilo ni la fuente.
      if (!globe.allowVariableZoom(tr, options)) options.calculateTileZoom = (zoom) => Math.max(MORPH_MIN_TILE_ZOOM, zoom)
      return true
    },
    allowWorldCopies: () => true,
    getWrap: (_center: unknown, _tile: unknown, wrap: number) => wrap,
    getTileBoundingVolume: (...args: Parameters<typeof globe.getTileBoundingVolume>) => {
      const [{ x, z }, wrap] = args
      const west = x / 2 ** z + wrap - (transform.center.lng / 360 + 0.5)
      // Las que aún se van a dividir valen si alguna parte cae dentro.
      const far = z < MORPH_MIN_TILE_ZOOM ? west >= 1 || west + 1 / 2 ** z <= -1 : isFar(west, 1 / 2 ** z)
      // Las grandes valen siempre: las del fondo del globo quedan más allá de lo que alcanza la cámara.
      const volume = far || z <= MORPH_MIN_TILE_ZOOM ? undefined : globe.getTileBoundingVolume(...args)
      return {
        // 0, fuera; 1, en parte. Nunca 2 (dentro del todo), que daría por buenas las teselas hijas sin mirarlas.
        intersectsFrustum: (f: Parameters<NonNullable<typeof volume>['intersectsFrustum']>[0]) =>
          far ? 0 : Math.min(1, volume?.intersectsFrustum(f) ?? 1),
        intersectsPlane: () => 1,
      }
    },
  })
  const own: Partial<typeof transform> = Object.assign(transform, {
    getClippingPlane: () => null,
    getCoveringTilesDetailsProvider: () => tiles,
  })
  return () => {
    delete own.getClippingPlane
    delete own.getCoveringTilesDetailsProvider
  }
}

/**
 * Hace `change` sin que MapLibre toque las teselas. Al cambiar de proyección las recarga todas, porque las del globo van
 * más divididas para poder curvarse; pero esas también valen en plano, y recargarlas da un parón. API interna.
 */
function keepingTiles(map: maplibregl.Map, change: () => void): void {
  const managers: Partial<maplibregl.Map['style']['tileManagers'][string]>[] = Object.values(map.style.tileManagers)
  for (const m of managers) Object.assign(m, { reload: () => {}, update: () => {} })
  change()
  for (const m of managers) {
    delete m.reload
    delete m.update
  }
}

// Suavizado en los dos extremos.
const smoothstep = (t: number) => t * t * (3 - 2 * t)

// Espera máxima a las teselas antes de empezar: las que no hayan llegado se cancelan y se verían entrar a trozos.
const MORPH_WAIT_MS = 500

/**
 * Pasa a `to` con el globo aplanándose (o curvándose) durante `ms`, sin recargar el estilo ni mover la cámara.
 * Mientras dura, la proyección es una expresión sobre un estado global que se anima; al acabar queda `projectionSpec(to)`.
 * `from` es lo curvo que se ve al empezar (1 globo, 0 plano): al interrumpir otra animación hay que leerlo antes de
 * cortarla, porque al cortarla ya queda la proyección final. Devuelve la función que la corta y deja ya la proyección
 * final; `onEnd` llega en ambos casos.
 */
export function animateProjection(
  map: maplibregl.Map,
  to: ProjectionType,
  ms: number,
  onEnd: () => void,
  from = map.style.projection?.transitionState ?? 1,
): () => void {
  const target = globeness(to, map.getZoom())
  let id = 0
  let done = false
  let uncut = () => {}
  const finish = () => {
    if (done) return
    done = true
    cancelAnimationFrame(id)
    uncut()
    // Si ha habido animación, las teselas ya son de globo.
    if (id) keepingTiles(map, () => map.setProjection(projectionSpec(to)))
    else map.setProjection(projectionSpec(to))
    // En reposo vale 1, para que lo que lo lea fuera de la animación (el halo de atmósfera del tema) vea globo.
    map.setGlobalStateProperty(MORPH_STATE, 1)
    onEnd()
  }
  if (ms <= 0 || from === target) {
    finish()
    return finish
  }
  // Prepara ya el plano final (sombreadores), sin que llegue a verse: si no, el parón cae al acabar.
  // De paso, el plano recoloca la cámara si no llena la ventana: ese cambio se hace durante la animación, no de golpe.
  const here = { center: map.getCenter(), zoom: map.getZoom() }
  let there = here
  const flatten = () => {
    map.setProjection(projectionSpec(to))
    map.redraw()
    there = { center: map.getCenter(), zoom: map.getZoom() }
  }
  // Nunca 0 exacto: sería Mercator y no pediría aún las teselas del globo.
  from = Math.max(from, 0.001)
  const morph = () => {
    map.setGlobalStateProperty(MORPH_STATE, from)
    map.setProjection({
      type: ['interpolate', ['linear'], ['global-state', MORPH_STATE], 0, 'mercator', 1, 'vertical-perspective'],
    })
  }
  if (to === 'mercator') keepingTiles(map, () => (flatten(), morph()))
  else morph()
  const moves = there.zoom !== here.zoom || there.center.distanceTo(here.center) > 1
  if (moves) map.jumpTo(here)
  let start = 0
  uncut = showWholeWorld(map, () => !start)
  const asked = performance.now()
  const frame = (now: number) => {
    // Quieto hasta tener las teselas de la cara de atrás, con un tope por si la red va lenta.
    if (!start) {
      if (map.areTilesLoaded() || now - asked > MORPH_WAIT_MS) {
        start = now
        if (moves) map.easeTo({ ...there, duration: ms, easing: smoothstep })
      }
      id = requestAnimationFrame(frame)
      return
    }
    const t = Math.min(1, (now - start) / ms)
    map.setGlobalStateProperty(MORPH_STATE, from + (target - from) * smoothstep(t))
    if (t < 1) id = requestAnimationFrame(frame)
    else finish()
  }
  id = requestAnimationFrame(frame)
  return finish
}

// Hueco de la barra superior arriba (y, por simetría, abajo) y margen lateral, en px.
const GLOBE_MARGIN = { vertical: 88, horizontal: 16 }

/**
 * Zoom con el que el disco del globo cabe en un lienzo de `width` × `height` px, con la cámara a `lat` y sin inclinar.
 * MapLibre pinta la esfera con radio R = 512·2^z / (2π·cos lat) a una distancia D = h / (2·tan(fov/2)) de la cámara;
 * en pantalla se ve con radio r = D·R / √(D² + 2DR), y de ahí se despeja R.
 */
export function fitGlobeZoom(width: number, height: number, lat: number, fovDeg: number): number {
  const r = Math.max(1, Math.min(height / 2 - GLOBE_MARGIN.vertical, width / 2 - GLOBE_MARGIN.horizontal))
  const d = height / 2 / Math.tan((fovDeg * Math.PI) / 360)
  const radius = (r * r + r * Math.sqrt(r * r + d * d)) / d
  return Math.log2((radius * 2 * Math.PI * Math.cos((lat * Math.PI) / 180)) / 512)
}

/**
 * Por cuánto se multiplican las alturas del 3D, igual para todos los países: 1 hasta el zoom de la vista inicial en ese
 * lienzo y, más cerca, lo justo para que sigan midiendo en pantalla lo mismo que en ella. Cuenta la latitud, que también
 * cambia los píxeles por metro, en globo y en plano.
 */
export function heightFactor(zoom: number, lat: number, width: number, height: number, fovDeg: number): number {
  const closer = zoom - Math.log2(Math.cos((lat * Math.PI) / 180)) - fitGlobeZoom(width, height, 0, fovDeg)
  return Math.min(1, 2 ** -closer)
}
