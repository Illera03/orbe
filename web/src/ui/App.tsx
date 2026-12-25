import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { GlobeMap } from '../map/GlobeMap'
import { useOverlayStore } from '../map/overlays'
import { initLayers, useAppStore } from '../state/store'
import { startUrlSync } from '../state/urlSync'
import { CatalogPanel } from './CatalogPanel'
import { Dock } from './Dock'
import { FeatureCard } from './FeatureCard'
import { LiveLayerStatus } from './LayerLegend'
import { lazyChunk, LazyBoundary, LoadError } from './LoadError'
import { Ranking } from './Ranking'
import { SourceCard } from './SourceCard'
import { TopBar } from './TopBar'
import { Tooltip } from './Tooltip'
import './app.css'

const CountrySheet = lazyChunk(() => import('./CountrySheet'))

// Disposición (app.css): columna izquierda con catálogo y ficha de fuente; leyenda y año abajo en el centro (Dock).
// Clasificación a la derecha (Ranking) y botón de tabla en la barra superior. Ficha de país (CountrySheet) a la
// derecha en lugar de la clasificación, o abajo en móvil, y en su mismo sitio la de un elemento de una capa
// (FeatureCard); van fuera de <main> porque son regiones complementarias.
export function App() {
  const { t } = useTranslation()
  useEffect(startUrlSync, [])
  // Las capas van detrás del catálogo para no competir con el arranque; «Reintentar» las vuelve a pedir si fallaron.
  const hasCatalog = useAppStore((s) => !!s.catalog)
  const loadAttempt = useAppStore((s) => s.loadAttempt)
  useEffect(() => {
    if (hasCatalog) void initLayers()
  }, [hasCatalog, loadAttempt])
  const selected = useAppStore((s) => s.selectedCountry)
  const feature = useOverlayStore((s) => s.selected)
  const open = !!selected || !!feature

  // Una sola ficha a la vez, en el mismo sitio: elegir un elemento cierra la del país (con su entrada en el historial,
  // para que «atrás» la recupere) y elegir un país, la del elemento. Un flujo solo la tapa: sin el país elegido
  // dejaría de verse, y al cerrarlo vuelve la ficha del país.
  useEffect(() => {
    const offFeature = useOverlayStore.subscribe((s, prev) => {
      if (s.selected && !s.selected.flow && s.selected !== prev.selected && useAppStore.getState().selectedCountry)
        useAppStore.getState().setSelectedCountry(null)
    })
    const offCountry = useAppStore.subscribe((s, prev) => {
      if (s.selectedCountry && s.selectedCountry !== prev.selectedCountry) useOverlayStore.setState({ selected: null })
    })
    return () => {
      offFeature()
      offCountry()
    }
  }, [])

  const title = `${t('app.title')} · ${t('app.tagline')}`
  useEffect(() => {
    document.title = title
  }, [title])

  // Esc cierra la ficha esté donde esté el foco (mapa, <body>), y aquí, fuera de ella, aunque falle al pintarse.
  // Quien ya usó ese Esc llama a preventDefault (React delega en #root, antes que document); el <dialog> modal de la
  // tabla se cierra con el suyo.
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return
      if (useOverlayStore.getState().selected) useOverlayStore.setState({ selected: null })
      else useAppStore.getState().setSelectedCountry(null)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open])
  return (
    <>
      <TopBar />
      <main className="stage">
        <GlobeMap />
        <div className="sidebar">
          <CatalogPanel />
          <SourceCard />
        </div>
        <Ranking />
        <Tooltip />
        <Dock />
        <LoadError />
        <LiveLayerStatus />
      </main>
      {selected && !feature && (
        <LazyBoundary resetKey={selected}>
          <CountrySheet a3={selected} />
        </LazyBoundary>
      )}
      {feature && <FeatureCard feature={feature} />}
    </>
  )
}
