import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useOverlayStore, type OverlayFeature } from '../map/overlays'
import { useAppStore } from '../state/store'
import { describeFeature } from './fields'
import { LayerSymbol } from './LayerSymbol'
import { focusFallback } from './LoadError'
import { ExternalLink, LicenseLink } from './SourceCard'

/** Nombre y filas de un elemento de una capa, según sus `fields`. */
export function FeatureRows({ rows }: { rows: ReturnType<typeof describeFeature>['rows'] }) {
  if (!rows.length) return null
  return (
    <dl className="feature__rows">
      {rows.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd lang={value.lang}>{value.text}</dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * Ficha del elemento elegido con clic o toque (`useOverlayStore.selected`). Ocupa el sitio de la ficha de país y nunca
 * conviven: App cierra una al abrir la otra. El foco va al título y, al cerrarla, vuelve al mapa; Esc lo atiende App.
 */
export function FeatureCard({ feature }: { feature: OverlayFeature }) {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const layer = useAppStore((s) => s.layers?.find((l) => l.id === feature.layer))
  const heading = useRef<HTMLHeadingElement>(null)

  /** Desde dónde se abrió, si no fue el mapa: el botón de la tabla. */
  const opener = useRef<Element | null>(null)

  useEffect(() => {
    opener.current = document.activeElement
  }, [])
  // También al pasar de un elemento a otro: el foco en el título nuevo es lo que lo anuncia.
  useEffect(() => heading.current?.focus({ preventScroll: true }), [feature])
  useEffect(
    () => () => {
      requestAnimationFrame(() => {
        const lost = () => !document.activeElement || document.activeElement === document.body
        if (lost() && opener.current instanceof HTMLElement && !opener.current.closest('#map')) opener.current.focus()
        if (lost()) focusFallback()
      })
    },
    [],
  )

  if (!layer) return null
  const { title, rows } = describeFeature(layer, feature.properties, language, t)
  return (
    <aside className="feature panel" aria-labelledby="feature-title">
      <header className="feature__header">
        <div className="feature__names">
          <p className="feature__layer">
            <LayerSymbol of={layer} />
            {layer.name[language]}
          </p>
          <h2 ref={heading} id="feature-title" className="feature__title" tabIndex={-1} lang={title?.lang}>
            {title?.text ?? layer.name[language]}
          </h2>
        </div>
        <button
          type="button"
          className="country__close"
          aria-label={t('country.close')}
          title={t('country.close')}
          onClick={() => useOverlayStore.setState({ selected: null })}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </header>
      <FeatureRows rows={rows} />
      <p className="feature__source">
        <ExternalLink href={layer.source.url} lang="en">{layer.source.name}</ExternalLink> · <LicenseLink license={layer.license} />
      </p>
    </aside>
  )
}
