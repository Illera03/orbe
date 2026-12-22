import { lazy, useEffect } from 'react'
import { GlobeMap } from '../map/GlobeMap'
import { useAppStore } from '../state/store'
import { startUrlSync } from '../state/urlSync'
import { CatalogPanel } from './CatalogPanel'
import { Dock } from './Dock'
import { LazyBoundary, LoadError } from './LoadError'
import { Ranking } from './Ranking'
import { SourceCard } from './SourceCard'
import { TopBar } from './TopBar'
import { Tooltip } from './Tooltip'
import './app.css'

const CountrySheet = lazy(() => import('./CountrySheet'))

// Disposición (app.css): columna izquierda con catálogo y ficha de fuente; leyenda y año abajo en el centro (Dock).
// Clasificación a la derecha (Ranking) y botón de tabla en la barra superior. Ficha de país (CountrySheet) a la
// derecha en lugar de la clasificación, o abajo en móvil; va fuera de <main> porque es una región complementaria.
export function App() {
  useEffect(startUrlSync, [])
  const selected = useAppStore((s) => s.selectedCountry)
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
      </main>
      {selected && (
        <LazyBoundary>
          <CountrySheet a3={selected} />
        </LazyBoundary>
      )}
    </>
  )
}
