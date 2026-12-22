import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { loadFacts, type Facts } from '../state/data'
import { useAppStore } from '../state/store'
import { withoutHistory } from '../state/urlSync'
import { shared } from '../theme/tokens'
import { loadCountries, type Country } from './countryIndex'
import { CountryDetails } from './CountryDetails'
import { countryNames } from './countryName'
import { focusFallback } from './LoadError'

// Solo las URL (eager, sin código por bandera); cada SVG es un asset suelto que el <img> pide al abrir su país.
// `?no-inline`: sin él, las banderas de menos de 4 KB entrarían en este chunk como data URI.
const FLAGS = import.meta.glob<string>('/node_modules/flag-icons/flags/4x3/*.svg', {
  query: '?no-inline',
  import: 'default',
  eager: true,
})
const flagUrl = (a2: string) => FLAGS[`/node_modules/flag-icons/flags/4x3/${a2.toLowerCase()}.svg`]

/** Posiciones de la hoja móvil, de menor a mayor; su alto sale de `shared.layout` (`--layout-sheet-*`). */
const SNAPS = ['peek', 'half', 'full'] as const
type Snap = (typeof SNAPS)[number]
const SNAP_HEIGHT: Record<Snap, string> = {
  peek: shared.layout.sheetPeek,
  half: shared.layout.sheetHalf,
  full: shared.layout.sheetFull,
}
/** Al pulsar el asa: de asomada a media, de media a casi completa y de ahí otra vez a asomada. */
const NEXT: Record<Snap, Snap> = { peek: 'half', half: 'full', full: 'peek' }
/** Píxeles de arrastre a partir de los cuales el gesto deja de ser un toque. */
const DRAG = 6

type Loaded = { countries: Country[]; facts: Facts }
/** Datos ya descargados: al volver a abrir la ficha, el encabezado nace con el nombre (sin «Cargando país…»). */
let cached: Loaded | null = null

/** Alto real de una posición en px, con los límites de app.css (en apaisado, los dos cuentan). */
function snapHeight(sheet: HTMLElement, snap: Snap): number {
  const { minHeight, maxHeight } = getComputedStyle(sheet)
  const height = (parseFloat(SNAP_HEIGHT[snap]) / 100) * window.innerHeight
  return Math.min(Math.max(height, parseFloat(minHeight) || 0), parseFloat(maxHeight) || Infinity)
}

/**
 * Ficha de país (INT-10), chunk aparte con `lazy()`: se monta mientras hay `selectedCountry` y al cerrarse lo pone a
 * `null`. Región complementaria no modal con el nombre del encabezado: el mapa sigue usable a su lado.
 * Escritorio: panel a la derecha que sustituye a la clasificación mientras está abierto. Móvil: hoja inferior con
 * asa y tres posiciones; se arrastra el asa, o se pulsa (botón) o se usan sus flechas (WCAG 2.5.7). En móvil oculta
 * la clasificación, el catálogo y la leyenda (app.css, `.stage:has(~ .country)`).
 * Foco: al abrir, al encabezado; al cerrar, de vuelta a donde estaba (o al mapa). Esc la cierra esté donde esté el
 * foco, salvo que otro lo haya usado antes (lista del buscador, paneles, diálogo de la tabla).
 * El nombre se anuncia en una región `status` cuando está listo y al cambiar de país, sin mover el foco.
 */
export default function CountrySheet({ a3 }: { a3: string }) {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const setSelectedCountry = useAppStore((s) => s.setSelectedCountry)
  const loadAttempt = useAppStore((s) => s.loadAttempt)
  const reportLoadError = useAppStore((s) => s.reportLoadError)
  const resolveLoadError = useAppStore((s) => s.resolveLoadError)
  const [data, setData] = useState<Loaded | null>(cached)
  // Si el encabezado enfocado ya nace con el nombre, la región viva no lo repite; sí los países siguientes.
  const [silentFor, setSilentFor] = useState(cached ? a3 : null)
  if (silentFor && silentFor !== a3) setSilentFor(null)
  const [snap, setSnap] = useState<Snap>('half')
  const sheet = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const drag = useRef<{ y: number; height: number; moved: boolean } | null>(null)
  const dragged = useRef(false)

  // Antes de pintar: al montarse la ficha se oculta la clasificación (app.css) y con ella se perdería el foco de su fila.
  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const title = heading.current
    title?.focus({ preventScroll: true })
    return () => {
      // Ya fuera del DOM la ficha, la clasificación vuelve a verse y a admitir el foco. (En el doble montaje de
      // StrictMode el encabezado sigue conectado y el foco se queda en él.)
      requestAnimationFrame(() => {
        if (title?.isConnected) return
        // Abierta por enlace (sin origen) o con el origen ya fuera: al mapa, no a <body>.
        if (opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: true })
        else focusFallback()
      })
    }
  }, [])

  useEffect(() => {
    let live = true
    Promise.all([loadCountries(), loadFacts()]).then(
      (loaded) => {
        if (!live) return
        cached = { countries: loaded[0], facts: loaded[1] }
        setData(cached)
        resolveLoadError('facts')
      },
      () => live && reportLoadError('facts'),
    )
    return () => {
      live = false
    }
  }, [loadAttempt, reportLoadError, resolveLoadError])

  // Esc en document: el foco puede estar en el mapa o en <body>. Quien ya usó ese Esc llama a preventDefault (React
  // delega en #root, antes que document); el <dialog> modal de la tabla se cierra solo con el suyo.
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return
      useAppStore.getState().setSelectedCountry(null)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  const country = data?.countries.find((c) => c.a3 === a3)
  // Un alfa-3 bien formado que no es un país del mapa (p. ej. `?pais=XXX`): no hay ficha que mostrar.
  useEffect(() => {
    // Corrección, no navegación: sin entrada nueva, o «atrás» volvería a `pais=XXX` una y otra vez.
    if (data && !country) withoutHistory(() => setSelectedCountry(null))
  }, [data, country, setSelectedCountry])

  const names = country && data ? countryNames(country.a2, data.facts.countries[a3], language) : null
  const flag = country && flagUrl(country.a2)
  const close = () => setSelectedCountry(null)

  const onHandleKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0
    if (!step) return
    e.preventDefault()
    setSnap((s) => SNAPS[Math.min(Math.max(SNAPS.indexOf(s) + step, 0), SNAPS.length - 1)])
  }

  // Gesto: el alto sigue al dedo sin pasar por React y al soltar se ajusta a la posición más cercana.
  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (!sheet.current) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { y: e.clientY, height: sheet.current.getBoundingClientRect().height, moved: false }
  }
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current
    if (!d || !sheet.current) return
    const dy = d.y - e.clientY
    if (!d.moved && Math.abs(dy) < DRAG) return
    d.moved = true
    sheet.current.dataset.dragging = ''
    const height = Math.min(Math.max(d.height + dy, snapHeight(sheet.current, 'peek')), snapHeight(sheet.current, 'full'))
    sheet.current.style.height = `${height}px`
  }
  const onPointerUp = () => {
    const el = sheet.current
    const d = drag.current
    drag.current = null
    dragged.current = !!d?.moved
    if (!el || !d?.moved) return
    const height = el.getBoundingClientRect().height
    const nearest = SNAPS.reduce((a, b) => (Math.abs(snapHeight(el, b) - height) < Math.abs(snapHeight(el, a) - height) ? b : a))
    delete el.dataset.dragging
    el.style.height = ''
    setSnap(nearest)
  }
  // Un arrastre también acaba en `click`: solo el toque, Intro o Espacio (detail 0) cambian de posición.
  const onHandleClick = (e: MouseEvent) => {
    if (dragged.current && e.detail !== 0) dragged.current = false
    else setSnap(NEXT[snap])
  }

  return (
    <aside ref={sheet} className="country panel" aria-labelledby="country-title" data-snap={snap}>
      <button
        type="button"
        className="country__handle"
        aria-label={t(`country.sheet.${NEXT[snap]}`)}
        title={t(`country.sheet.${NEXT[snap]}`)}
        onClick={onHandleClick}
        onKeyDown={onHandleKey}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <span className="country__grip" aria-hidden="true" />
      </button>
      <header className="country__header">
        {flag && <img className="country__flag" src={flag} alt="" width={48} height={36} />}
        <div className="country__names">
          <h2 ref={heading} id="country-title" className="country__name" tabIndex={-1}>
            {names?.name ?? t('country.loading')}
          </h2>
          {names?.local && (
            <p className="country__local" lang={names.local.lang}>
              {names.local.name}
            </p>
          )}
        </div>
        <button type="button" className="country__close" aria-label={t('country.close')} title={t('country.close')} onClick={close}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </header>
      {/* Única región viva: anuncia el nombre al resolverse (el encabezado enfocado decía «Cargando país…») y en cada
          cambio de país, también con el foco en el buscador; calla si el encabezado ya nació con él. */}
      <p className="visually-hidden" role="status">
        {silentFor === a3 ? '' : names?.name}
      </p>
      {/* Con foco propio para desplazarla con el teclado también en Safari. */}
      <div className="country__body" role="group" aria-label={t('country.details')} tabIndex={0}>
        {country && data && <CountryDetails a3={a3} countries={data.countries} facts={data.facts} />}
      </div>
    </aside>
  )
}
