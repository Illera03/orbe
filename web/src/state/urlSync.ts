import { applyUrlState, useAppStore, type AppState } from './store'
import { parseUrl, serializeUrl } from './url'

/** Cambios que crean una entrada en el historial; año y cámara solo reescriben la actual. */
const DISCRETE = ['indicatorId', 'selectedCountry', 'mode', 'language', 'projection', 'overlays', 'overlayVariants', 'extrusion'] as const

const here = () => `${location.pathname}${location.search}${location.hash}`

/** URL de la entrada actual sin los años provisionales del deslizador; `commitYear` la usa para dejar una sola entrada. */
let committed = ''
let applying = false
let replacing = false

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

function urlOf(s: AppState): string {
  const meta = s.catalog?.indicators.find((i) => i.id === s.indicatorId)
  const query = serializeUrl(
    {
      indicator: s.indicatorId,
      year: s.year === meta?.latestYear ? null : s.year,
      mode: s.mode,
      camera: s.camera,
      country: s.selectedCountry,
      // Siempre explícito: un enlace muestra el idioma de quien lo comparte, no el del navegador de quien lo abre.
      language: s.language,
      projection: s.projection,
      overlays: s.overlays,
      overlayVariants: s.overlayVariants,
      extrusion: s.extrusion,
    },
    location.search,
  )
  return `${location.pathname}${query}${location.hash}`
}

/**
 * Cierra un cambio de año (al soltar el deslizador o con RePág/AvPág): la entrada actual vuelve al año de antes y el
 * nuevo va en una entrada propia. Arrastrar de 1960 a 2023 deja una sola entrada y «atrás» vuelve a 1960.
 */
export function commitYear(): void {
  const url = here()
  if (url === committed) return
  history.replaceState(history.state, '', committed)
  history.pushState(null, '', url)
  committed = url
}

/**
 * Mantiene la URL al día con el store y aplica atrás y adelante. No escribe nada hasta que hay catálogo: antes,
 * indicador y año aún no se han leído y se perderían. La primera escritura solo normaliza (sin entrada nueva).
 */
export function startUrlSync(): () => void {
  committed = here()
  const unsubscribe = useAppStore.subscribe((s, prev) => {
    if (!s.catalog || applying) return
    const url = urlOf(s)
    // Al llegar las capas solo se quitan de la URL los ids que no existen: tampoco es una navegación.
    if (prev.catalog && s.layers === prev.layers && !replacing && DISCRETE.some((k) => s[k] !== prev[k])) {
      if (url !== here()) history.pushState(null, '', url)
      committed = url
      return
    }
    if (url === here()) return
    history.replaceState(history.state, '', url)
    // El año que cambia sin cerrarse con commitYear (arrastre, reproducción) es provisional.
    if (!prev.catalog || s.year === prev.year) committed = url
  })
  const onPopState = () => {
    applying = true
    try {
      applyUrlState(parseUrl(location.search))
    } finally {
      applying = false
    }
    committed = here()
  }
  addEventListener('popstate', onPopState)
  return () => {
    unsubscribe()
    removeEventListener('popstate', onPopState)
  }
}
