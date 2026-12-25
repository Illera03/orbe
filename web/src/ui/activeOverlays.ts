import { useMemo } from 'react'
import type { IndicatorMeta, Layer, LayerVariant, Localized } from '../state/data'
import { isExtruded, useAppStore, type AppState } from '../state/store'

/** Capa o indicador `bubbles` superpuesto, ya resuelto con su ficha. */
export type ActiveOverlay = {
  id: string
  name: Localized
  source: { name: string; url: string }
  license: IndicatorMeta['license']
  /** Año de los datos que se ven; en las capas, solo si es fijo. */
  year?: number
  variant?: LayerVariant
} & ({ meta: IndicatorMeta; layer?: undefined } | { layer: Layer; meta?: undefined })

/** Superpuestos en orden de activación; los ids que aún no se pueden comprobar se saltan. */
export function activeOverlays({
  overlays,
  overlayVariants,
  catalog,
  layers,
  year,
}: Pick<AppState, 'overlays' | 'overlayVariants' | 'catalog' | 'layers' | 'year'>): ActiveOverlay[] {
  return overlays.flatMap((id): ActiveOverlay[] => {
    const meta = catalog?.indicators.find((i) => i.id === id)
    if (meta) {
      const { name, source, license, years } = meta
      // El mapa sigue el año del principal y, fuera de los del indicador, se queda en el del extremo (`valuesAt`).
      return [{ id, name, source, license, meta, year: Math.min(Math.max(year ?? meta.latestYear, years[0]), years[1]) }]
    }
    const layer = layers?.find((l) => l.id === id)
    if (!layer) return []
    const { name, source, license, data } = layer
    const variant = data.type === 'live' ? data.variants.find((v) => v.id === (overlayVariants[id] ?? data.defaultVariant)) : undefined
    return [{ id, name, source, license, layer, year: layer.year, variant }]
  })
}

/** Lo superpuesto que está elegido, aunque el 3D lo oculte. */
export function useChosenOverlays(): ActiveOverlay[] {
  const overlays = useAppStore((s) => s.overlays)
  const overlayVariants = useAppStore((s) => s.overlayVariants)
  const catalog = useAppStore((s) => s.catalog)
  const layers = useAppStore((s) => s.layers)
  const year = useAppStore((s) => s.year)
  return useMemo(
    () => activeOverlays({ overlays, overlayVariants, catalog, layers, year }),
    [overlays, overlayVariants, catalog, layers, year],
  )
}

const NONE: ActiveOverlay[] = []
/** Lo superpuesto que va en el mapa: nada con los países en 3D. */
export function useActiveOverlays(): ActiveOverlay[] {
  const chosen = useChosenOverlays()
  return useAppStore(isExtruded) ? NONE : chosen
}
