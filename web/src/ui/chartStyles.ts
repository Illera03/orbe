// Lo que comparten la leyenda, la marca del año y el dibujo, fuera del chunk de Plot.
import { shared } from '../theme/tokens'

/** Márgenes del dibujo en px: cifras del eje Y a la izquierda y años debajo. */
export const MARGIN = { top: 8, right: 16, bottom: 22, left: 52 }

const { countryWidth, medianWidth, worldMedianDash, regionMedianDash } = shared.chart
/** Color siempre con su grosor, su trazo y, en los puntos sueltos, su símbolo (WCAG 1.4.1). Se dibujan en este orden. */
export const STYLES = {
  world: { stroke: 'var(--chart-world-median)', strokeWidth: medianWidth, strokeDasharray: worldMedianDash, symbol: 'triangle' },
  region: { stroke: 'var(--chart-region-median)', strokeWidth: medianWidth, strokeDasharray: regionMedianDash, symbol: 'square' },
  country: { stroke: 'var(--chart-country)', strokeWidth: countryWidth, strokeDasharray: undefined, symbol: 'circle' },
} as const
export type SeriesKey = keyof typeof STYLES
