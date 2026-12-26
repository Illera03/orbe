import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { bubbleMax } from '../map/bubbles'
import { useOverlayStore } from '../map/overlays'
import { loadIndicator, type IndicatorMeta } from '../state/data'
import { useAppStore } from '../state/store'
import { useActiveOverlays, type ActiveOverlay } from './activeOverlays'
import { flowScope, yearFormat } from './fields'
import { LayerSymbol, Sizes } from './LayerSymbol'
import { bubbleRefs, layerRefs } from './sizeRefs'

/**
 * Leyenda de lo superpuesto: símbolo, nombre, variante o año y tamaños. En pantallas estrechas (app.css) es una sola
 * fila con los nombres, que se despliega; en el resto la lista está siempre a la vista.
 */
export function LayerLegend({ overlays }: { overlays: ActiveOverlay[] }) {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const [expanded, setExpanded] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const failed = useOverlayStore((s) => s.failed)
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !expanded) return
    e.preventDefault() // un Esc cierra una sola cosa (la ficha escucha en document)
    setExpanded(false)
    toggle.current?.focus()
  }
  const names = new Intl.ListFormat(language, { type: 'unit' }).format(
    overlays.map((o) => (failed.includes(o.id) ? t('layers.nameOff', { name: o.name[language] }) : o.name[language])),
  )
  return (
    <div className="overlays" data-expanded={expanded || undefined} onKeyDown={onKeyDown}>
      <button
        ref={toggle}
        id="overlays-toggle"
        type="button"
        className="overlays__toggle"
        aria-expanded={expanded}
        aria-controls="overlays-list"
        onClick={(e) => {
          e.currentTarget.focus() // Safari no enfoca los botones al pulsarlos, y sin foco no llegaría el Esc
          setExpanded((x) => !x)
        }}
      >
        <span className="overlays__names">{t('dock.layers', { names })}</span>
        <svg className="overlays__chevron" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M6 15l6-6 6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {/* Desplegada, o con más de dos capas en escritorio, puede tener que desplazarse: Safari solo lo permite con teclado si admite el foco. */}
      <ul id="overlays-list" className="overlays__list" aria-labelledby="overlays-toggle" tabIndex={expanded || overlays.length > 2 ? 0 : undefined}>
        {overlays.map((o) => (
          <LegendItem key={o.id} overlay={o} />
        ))}
      </ul>
    </div>
  )
}

/**
 * Dice una vez a los lectores de pantalla qué capas en vivo se han ocultado: el texto no cambia con cada reintento. Va
 * siempre montado y fuera de la leyenda, que en móvil puede estar plegada u oculta; de las demás avisa LoadError.
 */
export function LiveLayerStatus() {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const failed = useOverlayStore((s) => s.failed)
  const names = useActiveOverlays().flatMap((o) => (o.variant && failed.includes(o.id) ? [o.name[language]] : []))
  return (
    <p className="visually-hidden" role="status">
      {names.length > 0 && t('layers.announce', { names: new Intl.ListFormat(language).format(names) })}
    </p>
  )
}

const dayNow = () => new Date().toDateString()
/** Al volver a la pestaña puede ser otro día. */
const onVisible = (change: () => void) => {
  document.addEventListener('visibilitychange', change)
  return () => document.removeEventListener('visibilitychange', change)
}

function LegendItem({ overlay: { id, name, variant, year, meta, layer } }: { overlay: ActiveOverlay }) {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const mainYear = useAppStore((s) => s.year)
  const country = useAppStore((s) => s.selectedCountry)
  const failed = useOverlayStore((s) => s.failed.includes(id))
  const live = useOverlayStore((s) => s.live)
  const flowMax = useOverlayStore((s) => s.flowMax[id])
  const size = layer?.style.size?.property
  const refs = layer ? layerRefs(layer, language, flowMax) : []
  // Las burbujas solo dicen su año si no es el del deslizador.
  const shownYear = year !== undefined && (layer || year !== mainYear) ? t('layers.dataFrom', { year: yearFormat(language)(year) }) : null
  const updated = live?.[id]?.updated
  const today = useSyncExternalStore(onVisible, dayNow, dayNow)
  const time =
    updated &&
    new Intl.DateTimeFormat(language, {
      hour: 'numeric',
      minute: '2-digit',
      // Tras horas con la pestaña oculta pueden ser de otro día hasta que llegan los nuevos.
      ...(new Date(updated).toDateString() !== today && { day: 'numeric', month: 'short' }),
    }).format(updated)
  const freshness = variant && live && (time ? t('layers.updated', { time }) : t('values.pending'))
  const detail = [variant?.name[language], shownYear, freshness].filter(Boolean).join(' · ')
  return (
    <li className="overlays__item">
      <LayerSymbol of={layer ?? meta} />
      <span className="overlays__name">
        {name[language]}
        {failed ? (
          <span className="overlays__notice">{t(variant ? 'layers.unavailable' : 'values.failed')}</span>
        ) : (
          detail && <span className="overlays__detail"> {detail}</span>
        )}
        {layer?.kind === 'flows' && !failed && (
          <span className="overlays__note">
            {flowScope(country, flowMax === 0, t)}. {flowMax !== 0 && t('layers.flowsArrow')}
          </span>
        )}
      </span>
      {failed ? null : meta ? (
        <BubbleSizes meta={meta} />
      ) : (
        size && refs.length > 0 && (
          <span className="overlays__sizes">
            <span className="overlays__detail">{layer.fields.find((f) => f.property === size)?.label[language]}</span>
            <Sizes of={layer} refs={refs} />
          </span>
        )
      )}
    </li>
  )
}

function BubbleSizes({ meta }: { meta: IndicatorMeta }) {
  const language = useAppStore((s) => s.language)
  const [max, setMax] = useState(0)

  // Los mismos datos que el mapa, de la caché. De su fallo avisa el mapa (overlays.ts), y entonces esto se desmonta.
  useEffect(() => {
    let live = true
    loadIndicator(meta).then(
      (data) => live && setMax(bubbleMax(data)),
      () => {},
    )
    return () => {
      live = false
    }
  }, [meta])

  return (
    <span className="overlays__sizes">
      <span className="overlays__detail">{meta.unit[language]}</span>
      <Sizes of={meta} refs={bubbleRefs(max, language, meta.decimals)} />
    </span>
  )
}
