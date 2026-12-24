// Burbujas de los indicadores `layer: bubbles`: tamaño, orden y punto de cada país. Las monta `overlays.ts`.
import { loadIndicator, type IndicatorData, type IndicatorMeta } from '../state/data'
import { loadCountries } from '../ui/countryIndex'

/**
 * Diámetro del relleno, en px; el borde (`mapLayers.bubbleStrokeWidth`) va por fuera. Con 64, los dos países mayores de
 * Población (India y China) no llegan a tocarse en el globo de un móvil de 375 px.
 */
export const BUBBLE_DIAMETER = { min: 3, max: 64 } as const

/** Valor al que corresponde el diámetro máximo: el mayor de todos los años, para que el tamaño sea comparable entre ellos. */
export const bubbleMax = (data: Pick<IndicatorData, 'values'>): number =>
  Object.values(data.values).reduce((max, series) => series.reduce<number>((m, v) => Math.max(m, v ?? 0), max), 0)

/** Diámetro en px de un valor, con el área proporcional desde cero; cero, los negativos y lo muy pequeño, el mínimo visible. */
export const bubbleDiameter = (value: number, max: number): number =>
  Math.max(BUBBLE_DIAMETER.min, value > 0 ? BUBBLE_DIAMETER.max * Math.sqrt(value / max) : 0)

export interface Bubbles {
  /** Diámetro de cada país en un año, que puede ser fraccionario; sin dato, el país no aparece. */
  diameters: (year: number) => Map<string, number>
  /** Puntos de los países, con las burbujas mayores de ese año antes para que las pequeñas se pinten encima. */
  points: (year: number) => GeoJSON.FeatureCollection
}

export async function loadBubbles(meta: Pick<IndicatorMeta, 'file'>): Promise<Bubbles> {
  const [data, { valuesAt }, countries] = await Promise.all([loadIndicator(meta), import('./colorScale'), loadCountries()])
  const max = bubbleMax(data)
  // Interpolación lineal aunque la escala de color sea logarítmica: lo que crece a ritmo constante es el área.
  const diameters = (year: number) => new Map([...valuesAt(data, year)].map(([a3, v]) => [a3, bubbleDiameter(v, max)]))
  const features = countries
    .filter(({ a3 }) => data.values[a3])
    .map(({ a3, point }): GeoJSON.Feature => ({ type: 'Feature', properties: { a3 }, geometry: { type: 'Point', coordinates: point } }))
  return {
    diameters,
    points: (year) => {
      const values = valuesAt(data, year)
      const value = (f: GeoJSON.Feature) => values.get(f.properties!.a3 as string) ?? 0
      return { type: 'FeatureCollection', features: [...features].sort((a, b) => value(b) - value(a)) }
    },
  }
}
