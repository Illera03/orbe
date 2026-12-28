import type { FocusEvent, MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import featured from '../config/featured.json'
import { useOverlayStore } from '../map/overlays'
import { useAppStore } from '../state/store'
import { parseUrl } from '../state/url'
import { openLink } from '../state/urlSync'
import { focusFallback } from './LoadError'

/**
 * Tarjetas de mapas destacados (`config/featured.json`), solo con el mapa vacío: sin indicador, capas, país ni ficha.
 * Son enlaces de verdad; el clic normal aplica su estado sin recargar. Miniaturas: `npm run miniaturas`.
 */
export function FeaturedMaps() {
  const { t } = useTranslation()
  const theme = useAppStore((s) => s.theme)
  const language = useAppStore((s) => s.language)
  // Hasta que llega el catálogo, el indicador de la URL aún no está en el store.
  const empty = useAppStore(
    (s) => !(s.catalog ? s.indicatorId : parseUrl(location.search).indicator) && !s.overlays.length && !s.selectedCountry,
  )
  const feature = useOverlayStore((s) => s.selected)
  if (!empty || feature) return null

  const onClick = (e: MouseEvent, url: string) => {
    const s = useAppStore.getState()
    // Sin catálogo o capas no se puede aplicar el estado: que navegue, como al abrirlo en otra pestaña.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !s.catalog || !s.layers) return
    e.preventDefault()
    s.markInteraction()
    // La tarjeta desaparece con el foco: pasa al mapa.
    focusFallback()
    openLink(url)
  }

  // El navegador no desplaza la tira si la tarjeta enfocada ya asoma. Solo con teclado: con el ratón se movería entre
  // pulsar y soltar, y se perdería el clic. Sin animación, también sin movimiento reducido.
  const onFocus = (e: FocusEvent) => {
    if (e.currentTarget.matches(':focus-visible')) e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  return (
    <section className="featured panel" aria-labelledby="featured-title">
      <h2 id="featured-title" className="visually-hidden">
        {t('featured.title')}
      </h2>
      <ul className="featured__list">
        {featured.map(({ id, question, url }) => (
          <li key={id} className="featured__item">
            <a className="featured__card" href={`${import.meta.env.BASE_URL}${language}/${url}`} onFocus={onFocus} onClick={(e) => onClick(e, url)}>
              <img
                className="featured__image"
                src={`${import.meta.env.BASE_URL}destacados/${id}-${theme}.webp`}
                width={480}
                height={300}
                alt=""
                loading="lazy"
                fetchPriority="low"
              />
              <span>{question[language]}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}
