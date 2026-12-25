import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOverlayStore } from '../map/overlays'
import { initLayers, isExtruded, useAppStore } from '../state/store'
import { useChosenOverlays } from './activeOverlays'
import { LayerSymbol } from './LayerSymbol'

/**
 * Capas superpuestas e indicadores `bubbles`, al principio del catálogo y plegadas al empezar. Todo sale de
 * `layers.json` y del catálogo. Casillas y no botones como los indicadores: aquí se pueden elegir varias a la vez.
 */
export function LayersPanel() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const hidden = useOverlayStore((s) => s.failed)
  // Las que no se ven porque falló su descarga no cuentan como activas.
  const extruded = useAppStore(isExtruded)
  const active = useChosenOverlays().filter((o) => !hidden.includes(o.id))

  return (
    <section className="layers">
      <h3 className="layers__heading">
        <button type="button" className="layers__toggle" aria-expanded={open} aria-controls="layers-body" onClick={() => setOpen((x) => !x)}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path
              d="M12 4l9 5-9 5-9-5zM3 14l9 5 9-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {t('layers.title')}
          {active.length > 0 && <span className="layers__count">{t(extruded ? 'layers.hidden' : 'layers.active', { count: active.length })}</span>}
          <svg className="layers__chevron" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </h3>
      <div id="layers-body" hidden={!open}>
        {open && <LayerOptions />}
      </div>
    </section>
  )
}

/** Se monta al abrir el panel: es lo que pide las capas si aún faltan. */
export function LayerOptions() {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const catalog = useAppStore((s) => s.catalog)
  const layers = useAppStore((s) => s.layers)
  const indicatorId = useAppStore((s) => s.indicatorId)
  const overlayVariants = useAppStore((s) => s.overlayVariants)
  const overlays = useAppStore((s) => s.overlays)
  const toggleOverlay = useAppStore((s) => s.toggleOverlay)
  const setOverlayVariant = useAppStore((s) => s.setOverlayVariant)
  const loadAttempt = useAppStore((s) => s.loadAttempt)
  const failed = useAppStore((s) => s.loadErrors.includes('layers'))
  const hidden = useOverlayStore((s) => s.failed)
  const extruded = useAppStore(isExtruded)

  // Si falla, avisa LoadError; su «Reintentar» sube `loadAttempt` y vuelve a pedirlas.
  useEffect(() => {
    void initLayers(true)
  }, [loadAttempt])

  const options = [...(catalog?.indicators.filter((i) => i.layer === 'bubbles') ?? []), ...(layers ?? [])]
  return (
    <>
      <ul className="catalog__list">
        {options.map((option) => {
          const { id, name, description } = option
          const checked = overlays.includes(id)
          const main = id === indicatorId
          const data = 'kind' in option ? option.data : null
          const notice = !checked
            ? null
            : extruded
              ? 'extrusion.layerHidden'
              : hidden.includes(id)
                ? data?.type === 'live'
                  ? 'layers.unavailable'
                  : 'values.failed'
                : null
          return (
            <li key={id}>
              <label className="layers__option">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={main}
                  aria-describedby={`layer-desc-${id}${notice ? ` layer-notice-${id}` : ''}`}
                  onChange={() => toggleOverlay(id)}
                />
                <LayerSymbol of={option} />
                {name[language]}
              </label>
              <p id={`layer-desc-${id}`} className="catalog__description">
                {main ? t('layers.isMain') : description[language]}
              </p>
              {notice && (
                <p id={`layer-notice-${id}`} className="layers__notice">
                  {t(notice)}
                </p>
              )}
              {checked && data?.type === 'live' && (
                <select
                  className="select layers__variant"
                  aria-label={t('layers.variant', { name: name[language] })}
                  value={overlayVariants[id] ?? data.defaultVariant}
                  onChange={(e) => setOverlayVariant(id, e.target.value)}
                >
                  {data.variants.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name[language]}
                    </option>
                  ))}
                </select>
              )}
            </li>
          )
        })}
      </ul>
      {!layers && (
        <p className="catalog__status" role="status">
          {t(failed ? 'layers.error' : 'layers.loading')}
        </p>
      )}
    </>
  )
}
