/**
 * Estado compartible <-> parámetros de la URL, sin efectos (D28, D47). Nombres y valores solo en ASCII.
 * Lo que no se reconoce (`fps` y cualquier otro parámetro) se conserva tal cual.
 */

export type Mode = 'explorar' | 'tiempo'
export type Language = 'es' | 'en'
export type Projection = 'globe' | 'mercator'

/** Cámara del mapa; la escribe y la aplica el mapa (MAPA-8). */
export interface Camera {
  lon: number
  lat: number
  zoom: number
  bearing: number
  pitch: number
}

export interface UrlState {
  indicator: string | null
  /** `null`: el año por defecto del indicador (su `latestYear`). */
  year: number | null
  mode: Mode
  camera: Camera | null
  country: string | null
  /** `null`: sin preferencia en la URL, ni en `idioma` ni en la ruta (vale la guardada o la del navegador). */
  language: Language | null
  projection: Projection
  /** Ids de capas o de indicadores `bubbles`, en orden de activación; aquí aún sin comprobar que existan. */
  overlays: string[]
  /** Variante elegida de las capas `live` de `overlays`, por id. En la URL, `capas=terremotos:semana`. */
  overlayVariants: Record<string, string>
  extrusion: boolean
}

export const PARAMS = {
  indicator: 'indicador',
  year: 'anio',
  mode: 'modo',
  camera: 'cam',
  country: 'pais',
  language: 'idioma',
  projection: 'proyeccion',
  overlays: 'capas',
  extrusion: 'extrusion',
} as const

export const MODES: readonly Mode[] = ['explorar', 'tiempo']
export const LANGUAGES: readonly Language[] = ['es', 'en']
/** Página «Acerca de» (web/acerca.ts), relativa a la base. No es una ruta de la app: se carga como otro documento. */
export const ABOUT_PATHS: Readonly<Record<Language, string>> = { es: 'es/acerca/', en: 'en/about/' }
/** Valor en la URL de cada proyección interna del mapa. */
export const PROJECTIONS: Readonly<Record<Projection, string>> = { globe: 'globo', mercator: 'plano' }

export const DEFAULTS: UrlState = {
  indicator: null,
  year: null,
  mode: 'explorar',
  camera: null,
  country: null,
  language: null,
  projection: 'globe',
  overlays: [],
  overlayVariants: {},
  extrusion: false,
}

// Límites de MapLibre; fuera de ellos el valor se descarta. Decimales: ~100 m en lon/lat, sobra para encuadrar países.
const CAMERA: readonly [keyof Camera, number, number, number][] = [
  ['lon', -180, 180, 3],
  ['lat', -90, 90, 3],
  ['zoom', 0, 24, 2],
  ['bearing', -180, 180, 1],
  ['pitch', 0, 85, 1],
]

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/
const A3 = /^[A-Z]{3}$/
const YEAR = /^\d{4}$/

function parseCamera(raw: string | null): Camera | null {
  const parts = raw?.split(',') ?? []
  if (parts.length !== CAMERA.length) return null
  const camera = {} as Camera
  for (const [i, [key, min, max]] of CAMERA.entries()) {
    const n = parts[i].trim() === '' ? NaN : Number(parts[i])
    if (!(n >= min && n <= max)) return null
    camera[key] = n
  }
  return camera
}

function parseOverlays(raw: string | null): Pick<UrlState, 'overlays' | 'overlayVariants'> {
  const overlays: string[] = []
  const overlayVariants: Record<string, string> = {}
  for (const item of raw?.split(',') ?? []) {
    const [id, variant = ''] = item.split(':')
    if (!ID.test(id) || overlays.includes(id)) continue
    overlays.push(id)
    if (ID.test(variant)) overlayVariants[id] = variant
  }
  return { overlays, overlayVariants }
}

/** Idioma de una entrada `/es/` o `/en/`; `null` en la raíz. */
export const pathLanguage = (pathname: string): Language | null =>
  LANGUAGES.find((l) => pathname.startsWith(`${import.meta.env.BASE_URL}${l}/`)) ?? null

/**
 * Estado leído de `search`; cada parámetro ausente o inválido queda con su valor por defecto. Sin `idioma` vale el de la
 * ruta.
 */
export function parseUrl(search: string, pathname = ''): UrlState {
  const p = new URLSearchParams(search)
  const get = (key: keyof typeof PARAMS) => p.get(PARAMS[key])
  const year = get('year')
  const country = get('country')?.toUpperCase() ?? ''
  const projection = (Object.keys(PROJECTIONS) as Projection[]).find((k) => PROJECTIONS[k] === get('projection'))
  return {
    indicator: ID.test(get('indicator') ?? '') ? get('indicator') : null,
    year: year && YEAR.test(year) ? Number(year) : null,
    mode: MODES.find((m) => m === get('mode')) ?? DEFAULTS.mode,
    camera: parseCamera(get('camera')),
    country: A3.test(country) ? country : null,
    language: LANGUAGES.find((l) => l === get('language')) ?? pathLanguage(pathname),
    projection: projection ?? DEFAULTS.projection,
    ...parseOverlays(get('overlays')),
    extrusion: get('extrusion') === '1',
  }
}

const round = (n: number, decimals: number) => Number(n.toFixed(decimals))

/**
 * `?query` (o `''`) con `state` sobre `search`: quita los parámetros propios, escribe los que no valen por defecto y
 * deja detrás los desconocidos. El año solo va con indicador.
 */
export function serializeUrl(state: UrlState, search = ''): string {
  const own = new URLSearchParams()
  const set = (key: keyof typeof PARAMS, value: string | null) => value !== null && own.set(PARAMS[key], value)
  set('indicator', state.indicator)
  set('year', state.indicator && state.year !== null ? String(state.year) : null)
  set('mode', state.mode === DEFAULTS.mode ? null : state.mode)
  set('camera', state.camera && CAMERA.map(([key, , , d]) => round(state.camera![key], d)).join(','))
  set('country', state.country)
  set('language', state.language)
  set('projection', state.projection === DEFAULTS.projection ? null : PROJECTIONS[state.projection])
  const variants = new Map(Object.entries(state.overlayVariants))
  const overlays = state.overlays.map((id) => (variants.has(id) ? `${id}:${variants.get(id)}` : id))
  set('overlays', overlays.join(',') || null)
  set('extrusion', state.extrusion ? '1' : null)
  const names = Object.values(PARAMS) as string[]
  for (const [key, value] of new URLSearchParams(search)) if (!names.includes(key)) own.append(key, value)
  // La coma y los dos puntos son válidos en una query; sin escapar se leen mejor.
  const query = own.toString().replaceAll('%2C', ',').replaceAll('%3A', ':')
  return query ? `?${query}` : ''
}
