import { create } from 'zustand'
import type { ThemeName } from '../theme/tokens'
import { loadCatalog, loadLayers, type Catalog, type IndicatorMeta, type Layer } from './data'
import { parseUrl, type Camera, type Language, type Mode, type Projection, type UrlState } from './url'

export type { Camera, Language, Mode, Projection }

export interface AppState {
  theme: ThemeName
  language: Language
  projection: Projection
  /** Momento (`performance.now()`) de la última interacción del usuario con el mapa o el buscador; `null` si aún no hubo. */
  lastInteraction: number | null
  /** Catálogo de indicadores; `null` hasta que `initIndicator` lo carga. */
  catalog: Catalog | null
  /** Capas superpuestas disponibles; `null` hasta que `initLayers` las carga (o si falla). */
  layers: Layer[] | null
  /** Indicador activo (id del catálogo) y su año; `null` sin indicador. */
  indicatorId: string | null
  year: number | null
  /** País bajo el puntero (ISO alfa-3). */
  hoveredCountry: string | null
  /** País elegido (ISO alfa-3) en el buscador, la clasificación o la URL; lo muestra la ficha (CountrySheet). */
  selectedCountry: string | null
  mode: Mode
  /**
   * Cámara compartible: la de la URL al cargar o al navegar por el historial, y la que el mapa escribe al soltar
   * (MAPA-8). `null`: la vista inicial del mapa.
   */
  camera: Camera | null
  /**
   * Capas e indicadores `bubbles` superpuestos, en orden de activación. Hasta que cargan catálogo y capas puede haber
   * ids de la URL sin comprobar: quien los pinta busca su ficha en `layers` o `catalog` y se salta los que no estén.
   */
  overlays: string[]
  /** Variante elegida de las capas `live` activas, por id; si falta, su `defaultVariant`. */
  overlayVariants: Record<string, string>
  /** Preferencia de ver los países en 3D; si se ven así lo dice `isExtruded`. */
  extrusion: boolean
  setTheme: (theme: ThemeName) => void
  setLanguage: (language: Language) => void
  setProjection: (projection: Projection) => void
  /** La rotación de entrada (MAPA-3) se suscribe a `lastInteraction` para pararse. */
  markInteraction: () => void
  /** Activa un indicador del catálogo y pone su `latestYear`; un id desconocido (o sin catálogo) no cambia nada. */
  setIndicator: (id: string) => void
  /** Deja el mapa sin indicador (y sin año). */
  clearIndicator: () => void
  /** Cambia el año del indicador activo, redondeado y limitado a su `years`; sin indicador no hace nada. */
  setYear: (year: number) => void
  setHoveredCountry: (a3: string | null) => void
  setSelectedCountry: (a3: string | null) => void
  setMode: (mode: Mode) => void
  setCamera: (camera: Camera | null) => void
  /** Pone o quita una capa o un indicador `bubbles` que no sea el principal; un id desconocido no hace nada. */
  toggleOverlay: (id: string) => void
  /** Elige la variante de una capa `live` activa; con otra cosa no hace nada. */
  setOverlayVariant: (id: string, variant: string) => void
  setExtrusion: (extrusion: boolean) => void
  /**
   * Descargas que han fallado (`indicator` del Dock, `values` de tooltip y clasificación, que incluye
   * `countries.json`, `facts`, `sheetIndicators` y `countryMap` de la ficha, `layers` de `layers.json`,
   * `overlay:<id>` de unas burbujas o una capa `geojson` del mapa o `chunk`, un módulo de `lazy()`): si hay alguna, el aviso global
   * (LoadError) ofrece reintentar. Cada una se quita cuando su descarga vuelve a ir bien.
   */
  loadErrors: LoadErrorKind[]
  /** Sube con cada «Reintentar»: quien descarga datos lo pone en las dependencias de su efecto. */
  loadAttempt: number
  reportLoadError: (kind: LoadErrorKind) => void
  resolveLoadError: (kind: LoadErrorKind) => void
  retryLoad: () => void
}

export type LoadErrorKind = 'indicator' | 'values' | 'facts' | 'sheetIndicators' | 'countryMap' | 'layers' | 'chunk' | `overlay:${string}`

export const THEME_KEY = 'orbe.theme'
export const LANGUAGE_KEY = 'orbe.language'

// localStorage puede no existir o lanzar (modo privado, cookies bloqueadas): entonces no se recuerda nada.
function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // sin persistencia; la elección vale para esta sesión
  }
}

function initialTheme(): ThemeName {
  const saved = read(THEME_KEY)
  if (saved === 'dark' || saved === 'light') return saved
  // Oscuro es el predeterminado: solo una preferencia explícita por el claro lo cambia.
  return globalThis.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

const urlAtStart = (): UrlState => parseUrl(globalThis.location?.search ?? '', globalThis.location?.pathname)

function initialLanguage(): Language {
  const fromUrl = urlAtStart().language
  if (fromUrl) return fromUrl
  const saved = read(LANGUAGE_KEY)
  if (saved === 'es' || saved === 'en') return saved
  for (const tag of globalThis.navigator?.languages ?? []) {
    const lang = tag.slice(0, 2).toLowerCase()
    if (lang === 'es' || lang === 'en') return lang
  }
  return 'es'
}

/** Si un indicador puede verse en 3D: la altura parte de cero, y una escala divergente mide a los dos lados de un centro (D84). */
export const canExtrude = (meta: Pick<IndicatorMeta, 'scale'> | undefined): boolean => !!meta && meta.scale.kind !== 'diverging'

/** Si los países se ven en 3D: está elegido y el indicador activo lo admite. Entonces no se ve nada superpuesto. */
export const isExtruded = ({ extrusion, catalog, indicatorId }: Pick<AppState, 'extrusion' | 'catalog' | 'indicatorId'>): boolean =>
  extrusion && canExtrude(catalog?.indicators.find((i) => i.id === indicatorId))

type Known = Pick<AppState, 'catalog' | 'layers' | 'indicatorId'>

/** Si `id` puede ir superpuesto; `null` mientras falte por cargar algo que lo aclare. */
function canOverlay(id: string, { catalog, layers, indicatorId }: Known): boolean | null {
  if (id === indicatorId) return false
  const meta = catalog?.indicators.find((i) => i.id === id)
  if (meta) return meta.layer === 'bubbles'
  if (layers?.some((l) => l.id === id)) return true
  return catalog && layers ? false : null
}

/** Quita los ids y variantes que no valen; conserva los que aún no se pueden comprobar para no perderlos de la URL. */
function checkOverlays(
  { overlays, overlayVariants }: Pick<AppState, 'overlays' | 'overlayVariants'>,
  known: Known,
): Pick<AppState, 'overlays' | 'overlayVariants'> {
  const valid = overlays.filter((id) => canOverlay(id, known) !== false)
  const variants = Object.entries(overlayVariants).filter(([id, variant]) => {
    if (!valid.includes(id)) return false
    const data = known.layers?.find((l) => l.id === id)?.data
    if (!data) return canOverlay(id, known) === null
    return data.type === 'live' && variant !== data.defaultVariant && data.variants.some((v) => v.id === variant)
  })
  return { overlays: valid, overlayVariants: Object.fromEntries(variants) }
}

// Lo compartible arranca desde la URL; indicador y año esperan al catálogo (`initIndicator`).
export const useAppStore = create<AppState>()((set, get) => ({
  theme: initialTheme(),
  language: initialLanguage(),
  projection: urlAtStart().projection,
  lastInteraction: null,
  catalog: null,
  layers: null,
  indicatorId: null,
  year: null,
  hoveredCountry: null,
  selectedCountry: urlAtStart().country,
  mode: urlAtStart().mode,
  camera: urlAtStart().camera,
  overlays: urlAtStart().overlays,
  overlayVariants: urlAtStart().overlayVariants,
  extrusion: urlAtStart().extrusion,
  setTheme: (theme) => {
    write(THEME_KEY, theme)
    set({ theme })
  },
  setLanguage: (language) => {
    write(LANGUAGE_KEY, language)
    set({ language })
  },
  setProjection: (projection) => set({ projection }),
  markInteraction: () => set({ lastInteraction: performance.now() }),
  setIndicator: (id) => {
    const meta = get().catalog?.indicators.find((i) => i.id === id)
    if (!meta) return
    const { overlays } = get()
    // El principal no puede ir además superpuesto.
    set({
      indicatorId: id,
      year: meta.latestYear,
      overlays: overlays.includes(id) ? overlays.filter((o) => o !== id) : overlays,
    })
  },
  clearIndicator: () => set({ indicatorId: null, year: null }),
  setYear: (year) => {
    const meta = get().catalog?.indicators.find((i) => i.id === get().indicatorId)
    if (meta && Number.isFinite(year)) set({ year: Math.min(Math.max(Math.round(year), meta.years[0]), meta.years[1]) })
  },
  setHoveredCountry: (hoveredCountry) => set({ hoveredCountry }),
  setSelectedCountry: (selectedCountry) => set({ selectedCountry }),
  setMode: (mode) => set({ mode }),
  setCamera: (camera) => set({ camera }),
  toggleOverlay: (id) => {
    const s = get()
    if (s.overlays.includes(id)) set(checkOverlays({ ...s, overlays: s.overlays.filter((o) => o !== id) }, s))
    else if (canOverlay(id, s)) set({ overlays: [...s.overlays, id] })
  },
  setOverlayVariant: (id, variant) => {
    const s = get()
    const data = s.layers?.find((l) => l.id === id)?.data
    if (!s.overlays.includes(id) || data?.type !== 'live' || !data.variants.some((v) => v.id === variant)) return
    // La variante por defecto no se guarda: checkOverlays la quita.
    set(checkOverlays({ ...s, overlayVariants: { ...s.overlayVariants, [id]: variant } }, s))
  },
  setExtrusion: (extrusion) => set({ extrusion }),
  loadErrors: [],
  loadAttempt: 0,
  reportLoadError: (kind) => set((s) => (s.loadErrors.includes(kind) ? s : { loadErrors: [...s.loadErrors, kind] })),
  resolveLoadError: (kind) =>
    set((s) => (s.loadErrors.includes(kind) ? { loadErrors: s.loadErrors.filter((k) => k !== kind) } : s)),
  retryLoad: () => set((s) => ({ loadErrors: [], loadAttempt: s.loadAttempt + 1 })),
}))

/** Indicador y año de la URL según el catálogo: desconocido, sin indicador; sin año, el `latestYear`. */
function indicatorFromUrl(url: UrlState, catalog = useAppStore.getState().catalog): Pick<AppState, 'indicatorId' | 'year'> {
  const meta = catalog?.indicators.find((i) => i.id === url.indicator)
  if (!meta) return { indicatorId: null, year: null }
  const year = url.year === null ? meta.latestYear : Math.min(Math.max(url.year, meta.years[0]), meta.years[1])
  return { indicatorId: meta.id, year }
}

/**
 * Aplica un estado de URL al navegar por el historial. El idioma no se guarda en `localStorage`; una entrada sin
 * idioma (enlaces anteriores a que se escribiera siempre) mantiene el actual.
 */
export function applyUrlState(url: UrlState): void {
  const s = useAppStore.getState()
  const indicator = indicatorFromUrl(url)
  useAppStore.setState({
    ...indicator,
    ...checkOverlays(url, { ...s, ...indicator }),
    extrusion: url.extrusion,
    mode: url.mode,
    camera: url.camera,
    selectedCountry: url.country,
    language: url.language ?? s.language,
    projection: url.projection,
  })
}

let init: Promise<void> | null = null

/**
 * Carga el catálogo y activa el indicador y el año de la URL de ese momento; desde ahí `urlSync` mantiene la URL al
 * día. Si falla la carga, se puede volver a llamar.
 */
export function initIndicator(): Promise<void> {
  init ??= loadCatalog().then(
    (catalog) => {
      // En un solo paso: urlSync no escribe la URL hasta que hay catálogo. El resto ya salió de la URL al crear el store.
      const s = useAppStore.getState()
      const indicator = indicatorFromUrl(urlAtStart(), catalog)
      useAppStore.setState({ catalog, ...indicator, ...checkOverlays(s, { ...s, catalog, ...indicator }) })
    },
    (error: unknown) => {
      init = null
      throw error
    },
  )
  return init
}

/**
 * Carga `layers.json` y descarta de `overlays` lo que no exista. Nunca rechaza: si falla, la app sigue sin capas y los
 * ids de la URL se conservan. El aviso con «Reintentar» solo sale si queda alguno por comprobar o si el usuario ha
 * abierto las capas (`opened`). Se puede volver a llamar.
 */
export async function initLayers(opened = false): Promise<void> {
  if (useAppStore.getState().layers) return
  try {
    const { layers } = await loadLayers()
    const s = useAppStore.getState()
    useAppStore.setState({ layers, ...checkOverlays(s, { ...s, layers }) })
    s.resolveLoadError('layers')
  } catch {
    const s = useAppStore.getState()
    if (opened || s.overlays.some((id) => canOverlay(id, s) === null)) s.reportLoadError('layers')
  }
}
