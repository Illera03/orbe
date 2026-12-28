import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { initIndicator, useAppStore } from '../state/store'
import { ABOUT_PATHS } from '../state/url'
import { groupByCategory, MOBILE } from './catalog'
import { LayersPanel } from './LayersPanel'

/**
 * Capas superpuestas (LayersPanel) y catálogo de indicadores por categoría, generado solo con `catalog.json`.
 * Escritorio: panel izquierdo plegable, abierto al empezar. Móvil: hoja inferior que abre un botón de 44 px.
 * Cada indicador es un botón con `aria-pressed`; volver a pulsar el activo lo quita.
 */
export function CatalogPanel() {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const catalog = useAppStore((s) => s.catalog)
  const indicatorId = useAppStore((s) => s.indicatorId)
  const setIndicator = useAppStore((s) => s.setIndicator)
  const clearIndicator = useAppStore((s) => s.clearIndicator)
  const [open, setOpen] = useState(() => !globalThis.matchMedia?.(MOBILE).matches)
  const [failed, setFailed] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)

  // El panel se monta una vez con la app: aquí arranca la carga del catálogo y la lectura de ?indicador=.
  const load = useCallback(() => {
    setFailed(false)
    initIndicator().catch(() => setFailed(true))
  }, [])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- la carga es externa; solo marca el fallo
  useEffect(load, [load])

  const retry = () => {
    load()
    // El botón desaparece con el aviso: el foco no debe caer en <body>.
    toggle.current?.focus()
  }

  // Al cruzar el corte móvil (rotación, redimensionado) el panel toma el estado de esa disposición.
  useEffect(() => {
    const query = globalThis.matchMedia?.(MOBILE)
    // Si el ancho cambió entre el primer render y la suscripción, ese cambio no llega como evento.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sincroniza con matchMedia, un sistema externo
    if (query) setOpen(!query.matches)
    const onChange = (e: MediaQueryListEvent) => setOpen(!e.matches)
    query?.addEventListener('change', onChange)
    return () => query?.removeEventListener('change', onChange)
  }, [])

  const collapse = () => {
    setOpen(false)
    toggle.current?.focus()
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !open) return
    e.preventDefault() // un Esc cierra una sola cosa (la ficha de país escucha en document)
    collapse()
  }

  // En móvil la hoja se cierra al elegir, para ver el mapa; en escritorio el panel sigue abierto.
  const choose = (id: string, active: boolean) => {
    if (active) clearIndicator()
    else setIndicator(id)
    if (globalThis.matchMedia?.(MOBILE).matches) collapse()
  }

  return (
    <section className="catalog panel" aria-labelledby="catalog-title" data-open={open || undefined} onKeyDown={onKeyDown}>
      <h2 id="catalog-title" className="catalog__heading">
        <button
          ref={toggle}
          type="button"
          className="catalog__toggle"
          aria-expanded={open}
          aria-controls="catalog-body"
          onClick={(e) => {
            e.currentTarget.focus() // Safari no enfoca los botones al pulsarlos, y sin foco no llegaría el Esc
            setOpen((x) => !x)
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M4 6h16M4 12h16M4 18h10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <span className="catalog__label">{t('catalog.title')}</span>
          <svg className="catalog__chevron" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </h2>
      <div id="catalog-body" className="catalog__body" hidden={!open}>
        {failed ? (
          <p className="catalog__status" role="alert">
            {t('catalog.error')}{' '}
            <button type="button" className="catalog__retry" onClick={retry}>
              {t('loadError.retry')}
            </button>
          </p>
        ) : !catalog ? (
          <p className="catalog__status" role="status">
            {t('catalog.loading')}
          </p>
        ) : (
          <>
            <LayersPanel />
            {groupByCategory(catalog.indicators).map(({ category, indicators }) => (
              <section key={category} className="catalog__group" aria-labelledby={`catalog-${category}`}>
                <h3 id={`catalog-${category}`} className="catalog__category">
                  {t(`categories.${category}`)}
                </h3>
                <ul className="catalog__list">
                  {indicators.map((i) => {
                    const active = i.id === indicatorId
                    return (
                      <li key={i.id}>
                        <button
                          type="button"
                          className="catalog__option"
                          aria-pressed={active}
                          aria-describedby={`catalog-desc-${i.id}`}
                          onClick={() => choose(i.id, active)}
                        >
                          {i.name[language]}
                        </button>
                        <p id={`catalog-desc-${i.id}`} className="catalog__description">
                          {i.description[language]}
                        </p>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
          </>
        )}
      </div>
      {/* Fuera de la lista, que es larga: a la vista sin desplazarla. */}
      <a className="catalog__about" href={`${import.meta.env.BASE_URL}${ABOUT_PATHS[language]}`} hidden={!open}>
        {t('catalog.about')}
      </a>
    </section>
  )
}
