import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { setYearTransitionMs } from '../map/choropleth'
import { bubbleMax } from '../map/bubbles'
import type { ColorScale } from '../map/colorScale'
import { useOverlayStore } from '../map/overlays'
import { loadIndicator, type IndicatorMeta } from '../state/data'
import { canExtrude, isExtruded, useAppStore } from '../state/store'
import { commitYear } from '../state/urlSync'
import { useActiveOverlays, useChosenOverlays } from './activeOverlays'
import { MOBILE } from './catalog'
import { legendGradient, legendLabels } from './legend'
import { LayerLegend } from './LayerLegend'
import { Sizes } from './LayerSymbol'
import { nextSpeed, PAUSE_EVENT, play, startYear, stepMs, type Speed } from './playback'
import { bubbleRefs, type SizeRef } from './sizeRefs'

/** Lo que el 3D no enseña: lo superpuesto, que oculta, o el propio 3D si el indicador no lo admite. */
function useExtrusionNote(meta: IndicatorMeta | undefined): string | null {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const extrusion = useAppStore((s) => s.extrusion)
  const overlays = useChosenOverlays()
  if (!meta || !extrusion || (canExtrude(meta) && !overlays.length)) return null
  const names = new Intl.ListFormat(language, { type: 'unit' }).format(overlays.map((o) => o.name[language]))
  return canExtrude(meta) ? t('extrusion.hidden', { names }) : t('extrusion.off')
}

/** Leyenda de lo superpuesto y leyenda y año del indicador activo, abajo en el centro; nada sin ninguno. */
export function Dock() {
  const meta = useAppStore((s) => s.catalog?.indicators.find((i) => i.id === s.indicatorId))
  const { t } = useTranslation()
  const overlays = useActiveOverlays()
  const note = useExtrusionNote(meta)
  return (
    <>
      {/* Siempre montada: una región viva que aparece ya con su texto no se anuncia. */}
      <p className="visually-hidden" role="status">
        {note}
      </p>
      {(meta || overlays.length > 0) && (
        <section className="dock panel" aria-label={t(meta ? 'dock.title' : 'dock.legend')}>
          {overlays.length > 0 && <LayerLegend overlays={overlays} />}
          {note && (
            <p className="dock__note" aria-hidden="true">
              {note}
            </p>
          )}
          {/* key: al cambiar de indicador se descarta la escala del anterior. */}
          {meta && <DockView key={meta.id} meta={meta} />}
        </section>
      )}
    </>
  )
}

const PAGE = 10
/** Duración por defecto del paso entre años del mapa (MAPA-9), fuera de la reproducción. */
const TRANSITION_MS = 500

/**
 * Leyenda en una línea (extremos con «≤»/«≥», rampa o tramos, unidad y muestra de «Sin dato»; en burbujas, tamaños de
 * referencia en vez de colores) y deslizador de año
 * limitado a `meta.years`. El deslizador es un `input type="range"` nativo (flechas, Inicio y Fin); RePág y AvPág
 * mueven 10 años en todos los navegadores. Móvil (app.css): encima de la fila de la ficha, que sube con `--dock`.
 */
function DockView({ meta }: { meta: IndicatorMeta }) {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const year = useAppStore((s) => s.year) ?? meta.latestYear
  const setYear = useAppStore((s) => s.setYear)
  const loadAttempt = useAppStore((s) => s.loadAttempt)
  const reportLoadError = useAppStore((s) => s.reportLoadError)
  const resolveLoadError = useAppStore((s) => s.resolveLoadError)
  const [scale, setScale] = useState<ColorScale | null>(null)
  /** En 3D las burbujas dejan su sitio a la coropleta de sus colores. */
  const bubbles = useAppStore((s) => meta.layer === 'bubbles' && !isExtruded(s))
  /** Valor de la burbuja mayor. */
  const [max, setMax] = useState(0)
  const slider = useRef<HTMLInputElement>(null)
  const setMode = useAppStore((s) => s.setMode)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<Speed>(1)
  // Solo se rellena al pausar: el aria-live no anuncia cada paso.
  const [announced, setAnnounced] = useState('')

  // Para sin tocar el historial: lo usan «atrás»/«adelante» (el historial ya se movió) y el deslizador (su gesto
  // hace su propio commitYear).
  const halt = useCallback(() => {
    setPlaying(false)
    setAnnounced(t('dock.pausedAt', { year: useAppStore.getState().year }))
  }, [t])

  const pause = useCallback(() => {
    halt()
    // Una sola entrada en el historial por reproducción; durante ella el año fue por replaceState.
    commitYear()
  }, [halt])

  const start = () => {
    setMode('tiempo')
    setYear(startYear(year, meta.years))
    setAnnounced('')
    setPlaying(true)
  }

  // El mapa interpola cada paso durante todo el intervalo (salta solo con prefers-reduced-motion). Al desmontar
  // (cambio de indicador) se para sin commitYear: el cambio de indicador ya crea su entrada.
  useEffect(() => {
    if (!playing) return
    setYearTransitionMs(stepMs(speed))
    const stop = play({
      speed,
      last: meta.years[1],
      getYear: () => useAppStore.getState().year ?? meta.latestYear,
      setYear: useAppStore.getState().setYear,
      onEnd: pause,
    })
    const onVisibility = () => document.hidden && pause()
    // Cualquier navegación por el historial, aunque vuelva a otra entrada en modo tiempo. urlSync ya aplicó la
    // entrada (escucha antes) y stop() limpia el intervalo en este mismo evento: ningún paso la reescribe.
    const onPopState = () => {
      stop()
      halt()
    }
    document.addEventListener('visibilitychange', onVisibility)
    addEventListener('popstate', onPopState)
    addEventListener(PAUSE_EVENT, pause)
    return () => {
      stop()
      setYearTransitionMs(TRANSITION_MS)
      document.removeEventListener('visibilitychange', onVisibility)
      removeEventListener('popstate', onPopState)
      removeEventListener(PAUSE_EVENT, pause)
    }
  }, [playing, speed, meta, pause, halt])

  // En móvil la ficha (de país o de un elemento) oculta el dock: si se abre durante la reproducción, se pausa (si no, no habría cómo pararla,
  // WCAG 2.2.2). En escritorio el dock sigue a la vista y la reproducción continúa.
  useEffect(() => {
    if (!playing) return
    const onSheet = () => globalThis.matchMedia?.(MOBILE).matches && pause()
    const offCountry = useAppStore.subscribe((s, prev) => {
      if (s.selectedCountry && s.selectedCountry !== prev.selectedCountry) onSheet()
    })
    const offFeature = useOverlayStore.subscribe((s, prev) => {
      if (s.selected && s.selected !== prev.selected) onSheet()
    })
    return () => {
      offCountry()
      offFeature()
    }
  }, [playing, pause])

  // Espacio pausa y reanuda desde cualquier control del tiempo (en el botón evita además su clic nativo).
  const onTimeKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== ' ') return
    e.preventDefault()
    if (playing) pause()
    else start()
  }

  // onChange de React es el evento `input` (cada paso del arrastre, replaceState); el `change` nativo llega al soltar.
  useEffect(() => {
    const el = slider.current
    el?.addEventListener('change', commitYear)
    return () => el?.removeEventListener('change', commitYear)
  }, [])

  useEffect(() => {
    let live = true
    // Los mismos módulos y datos que la coropleta: llegan de la caché, sin otra descarga.
    Promise.all([loadIndicator(meta), import('../map/colorScale')]).then(
      ([data, lib]) => {
        if (!live) return
        setMax(bubbleMax(data))
        setScale(lib.colorScaleFor(meta, data))
        resolveLoadError('indicator')
      },
      // Sin datos no hay leyenda: lo dice el aviso global, con su «Reintentar» (loadAttempt).
      () => live && reportLoadError('indicator'),
    )
    return () => {
      live = false
    }
  }, [meta, loadAttempt, reportLoadError, resolveLoadError])

  const refs: SizeRef[] = bubbles ? bubbleRefs(max, language, meta.decimals) : []
  const labels = scale ? legendLabels(scale, language, meta.decimals) : []

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'PageUp' && e.key !== 'PageDown') return
    e.preventDefault()
    setYear(year + (e.key === 'PageUp' ? PAGE : -PAGE))
    if (playing) halt()
    commitYear()
  }

  // Solo el usuario dispara `input`: los pasos de la reproducción cambian `value` sin evento. El `change` nativo
  // del mismo gesto (al soltar o con la tecla) hace el único commitYear.
  const onSlide = (value: number) => {
    setYear(value)
    if (playing) halt()
  }

  return (
    <>
      <div className="legend">
        {refs.length > 0 && (
          <>
            <Sizes of={meta} refs={refs} />
            <span className="legend__unit">{meta.unit[language]}</span>
          </>
        )}
        {scale && !bubbles && (
          <>
            <span className="legend__value">{labels[0]}</span>
            <span className="legend__bar" style={{ background: legendGradient(scale) }}>
              {labels.slice(1, -1).map((label, i) => (
                <span key={i} className="legend__tick" style={{ left: `${((i + 1) / (labels.length - 1)) * 100}%` }}>
                  {label}
                </span>
              ))}
            </span>
            <span className="legend__value">{labels[labels.length - 1]}</span>
            <span className="legend__unit">{meta.unit[language]}</span>
          </>
        )}
        <span className="legend__nodata">
          <span className="legend__swatch" aria-hidden="true" />
          {t('values.noData')}
        </span>
      </div>
      <div className="year" onKeyDown={onTimeKeyDown}>
        <button
          type="button"
          className="year__button"
          aria-label={t('dock.play')}
          aria-pressed={playing}
          onClick={playing ? pause : start}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
            {playing ? <path d="M4 3h3v10H4zM9 3h3v10H9z" /> : <path d="M4 2.5v11l9-5.5z" />}
          </svg>
        </button>
        <button
          type="button"
          className="year__button year__speed"
          aria-label={t('dock.speed', { speed: formatSpeed(speed, language) })}
          onClick={() => setSpeed(nextSpeed(speed))}
        >
          {formatSpeed(speed, language)}
        </button>
        <span className="year__value" aria-hidden="true">
          {year}
        </span>
        <input
          ref={slider}
          className="year__slider"
          type="range"
          aria-label={t('dock.year')}
          min={meta.years[0]}
          max={meta.years[1]}
          step={1}
          value={year}
          onChange={(e) => onSlide(Number(e.target.value))}
          onKeyDown={onKeyDown}
        />
        <span className="visually-hidden" role="status">
          {announced}
        </span>
      </div>
    </>
  )
}

const formatSpeed = (speed: Speed, language: string) => `${new Intl.NumberFormat(language).format(speed)}×`
