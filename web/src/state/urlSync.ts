import { useOverlayStore, type OverlayFeature } from '../map/overlays'
import { applyUrlState, useAppStore, type AppState } from './store'
import { parseUrl, pathLanguage, serializeUrl } from './url'

/** Cambios que crean una entrada en el historial; año y cámara solo reescriben la actual. */
const DISCRETE = ['indicatorId', 'selectedCountry', 'mode', 'language', 'projection', 'overlays', 'overlayVariants', 'extrusion'] as const

const here = () => `${location.pathname}${location.search}${location.hash}`

/** URL de la entrada actual sin los años provisionales del deslizador; `commitYear` la usa para dejar una sola entrada. */
let committed = ''
let applying = false
let replacing = false

/** Elemento de una capa que guarda la entrada actual del historial. */
let entryFeature: OverlayFeature | null = null
/**
 * El de la ficha abierta. Mientras App cambia una ficha por otra hay un instante con las dos: manda la del país, salvo
 * con un flujo, que sí convive con el país elegido.
 */
const openFeature = () => {
  const { selected } = useOverlayStore.getState()
  return selected?.flow || !useAppStore.getState().selectedCountry ? selected : null
}

/**
 * El elemento elegido va en `history.state` y no en la URL, que no lo comparte: «atrás» y «adelante» cierran y abren su
 * ficha como la de un país, también tras recargar.
 */
function write(method: 'pushState' | 'replaceState', url: string, feature = openFeature()): void {
  entryFeature = feature
  history[method](entryFeature && { feature: entryFeature }, '', url)
}

/** Abre la ficha que guarda la entrada actual, si su capa sigue activa, o cierra la que haya. */
function restoreFeature(): void {
  const feature = (history.state as { feature?: OverlayFeature } | null)?.feature
  const visible = feature && useAppStore.getState().overlays.includes(feature.layer) && !useOverlayStore.getState().failed.includes(feature.layer)
  useOverlayStore.setState({ selected: visible ? feature : null })
  entryFeature = openFeature()
}

/**
 * Aplica `change` reescribiendo la entrada actual en vez de crear otra: para correcciones que no son una navegación,
 * como quitar un `pais` que no existe (si no, «atrás» volvería a él y se apilaría otra vez).
 */
export function withoutHistory(change: () => void): void {
  replacing = true
  try {
    change()
  } finally {
    replacing = false
  }
}

/**
 * URL del estado. El idioma va en la ruta (`/es/`, `/en/`) y sin `idioma`. La raíz, que no redirige, lo lleva en `idioma`
 * para que un enlace muestre el de quien lo comparte, hasta que se cambia de idioma (`toLanguagePath`).
 */
function urlOf(s: AppState, toLanguagePath = false): string {
  const inPath = toLanguagePath || !!pathLanguage(location.pathname)
  const meta = s.catalog?.indicators.find((i) => i.id === s.indicatorId)
  const query = serializeUrl(
    {
      indicator: s.indicatorId,
      year: s.year === meta?.latestYear ? null : s.year,
      mode: s.mode,
      camera: s.camera,
      country: s.selectedCountry,
      language: inPath ? null : s.language,
      projection: s.projection,
      overlays: s.overlays,
      overlayVariants: s.overlayVariants,
      extrusion: s.extrusion,
    },
    location.search,
  )
  const path = inPath ? `${import.meta.env.BASE_URL}${s.language}/` : location.pathname
  return `${path}${query}${location.hash}`
}

/**
 * Cierra un cambio de año (al soltar el deslizador o con RePág/AvPág): la entrada actual vuelve al año de antes y el
 * nuevo va en una entrada propia. Arrastrar de 1960 a 2023 deja una sola entrada y «atrás» vuelve a 1960.
 */
export function commitYear(): void {
  const url = here()
  if (url === committed) return
  history.replaceState(history.state, '', committed)
  write('pushState', url)
  committed = url
}

/**
 * Aplica el estado de un enlace propio (`search`) sin recargar y con una sola entrada en el historial: con `applying`,
 * lo que el mapa publique al colocarse no se escribe por su cuenta. Sin `cam`, la cámara se queda donde está; idioma y
 * tema, como estaban. Necesita el catálogo y las capas cargados.
 */
export function openLink(search: string): void {
  const link = parseUrl(search)
  applying = true
  try {
    applyUrlState({ ...link, camera: link.camera ?? useAppStore.getState().camera })
  } finally {
    applying = false
  }
  committed = urlOf(useAppStore.getState())
  if (committed !== here()) write('pushState', committed)
}

/**
 * Mantiene la URL al día con el store y aplica atrás y adelante. No escribe nada hasta que hay catálogo: antes,
 * indicador y año aún no se han leído y se perderían. La primera escritura solo normaliza (sin entrada nueva).
 */
export function startUrlSync(): () => void {
  committed = here()
  restoreFeature()
  const unsubscribe = useAppStore.subscribe((s, prev) => {
    if (!s.catalog || applying) return
    const url = urlOf(s, !!prev.catalog && s.language !== prev.language)
    // Al llegar las capas solo se quitan de la URL los ids que no existen: tampoco es una navegación.
    if (prev.catalog && s.layers === prev.layers && !replacing && DISCRETE.some((k) => s[k] !== prev[k])) {
      // Otro país cierra la ficha del elemento, pero App lo hace después de esto: ya no va en la entrada.
      const closing = s.selectedCountry && s.selectedCountry !== prev.selectedCountry
      if (url !== here()) write('pushState', url, closing ? null : undefined)
      committed = url
      return
    }
    if (url === here()) return
    history.replaceState(history.state, '', url)
    // El año que cambia sin cerrarse con commitYear (arrastre, reproducción) es provisional.
    if (!prev.catalog || s.year === prev.year) committed = url
  })
  const unsubscribeFeature = useOverlayStore.subscribe((s, prev) => {
    if (applying || openFeature() === entryFeature) return
    // Si la cierra un fallo de su capa no es una navegación.
    const hidden = !s.selected && !!prev.selected && s.failed.includes(prev.selected.layer)
    const url = urlOf(useAppStore.getState())
    write(hidden ? 'replaceState' : 'pushState', url)
    committed = url
  })
  const onPopState = () => {
    applying = true
    try {
      applyUrlState(parseUrl(location.search, location.pathname))
      restoreFeature()
    } finally {
      applying = false
    }
    committed = here()
  }
  addEventListener('popstate', onPopState)
  return () => {
    unsubscribe()
    unsubscribeFeature()
    removeEventListener('popstate', onPopState)
  }
}
