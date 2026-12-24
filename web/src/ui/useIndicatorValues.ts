import { useEffect, useMemo, useState } from 'react'
import { loadIndicator, type IndicatorData } from '../state/data'
import { useAppStore } from '../state/store'
import type { ActiveOverlay } from './activeOverlays'
import { buildIndex, loadCountries, type Country } from './countryIndex'

type Loaded = { id: string; data: IndicatorData; lib: typeof import('../map/colorScale'); countries: Country[] }

/**
 * Datos del indicador activo, o de uno superpuesto (`overlay`), para el tooltip y la clasificación: valores del año activo por alfa-3 y países con
 * su nombre en el idioma activo. Todo sale de la caché de `loadData` y del mismo trozo que ya pide la coropleta.
 * El fallo de uno superpuesto lo cuenta la leyenda (LayerLegend).
 */
export function useIndicatorValues(overlay?: ActiveOverlay) {
  const language = useAppStore((s) => s.language)
  const mainYear = useAppStore((s) => s.year)
  const main = useAppStore((s) => s.catalog?.indicators.find((i) => i.id === s.indicatorId))
  const meta = overlay ? overlay.meta : main
  const year = overlay ? overlay.year : mainYear
  const silent = !!overlay
  const loadAttempt = useAppStore((s) => s.loadAttempt)
  const reportLoadError = useAppStore((s) => s.reportLoadError)
  const resolveLoadError = useAppStore((s) => s.resolveLoadError)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  useEffect(() => {
    if (!meta) return
    let live = true
    // valuesForYear vive con d3-scale (≈ 17 KB): se importa bajo demanda, fuera del JS inicial.
    Promise.all([loadIndicator(meta), import('../map/colorScale'), loadCountries()]).then(
      ([data, lib, countries]) => {
        if (!live) return
        setLoaded({ id: meta.id, data, lib, countries })
        if (!silent) resolveLoadError('values')
      },
      () => {
        if (!live) return
        setFailed(meta.id)
        if (!silent) reportLoadError('values')
      },
    )
    return () => {
      live = false
    }
  }, [meta, silent, loadAttempt, reportLoadError, resolveLoadError])

  const ready = meta && loaded?.id === meta.id ? loaded : null
  const values = useMemo(() => (ready && year != null ? ready.lib.valuesForYear(ready.data, year) : null), [ready, year])
  const countries = useMemo(() => (ready ? buildIndex(ready.countries, language) : null), [ready, language])
  return { meta, year, language, values, countries, failed: !!meta && failed === meta.id }
}
