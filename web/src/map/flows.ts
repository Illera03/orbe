// Flujos entre países de las capas `flows`: cuáles se ven y sus arcos. Los monta `overlays.ts`.
import { loadData } from '../state/data'
import { loadCountries, type Country } from '../ui/countryIndex'
import { greatCircleArc } from './greatCircle'

/** Origen, destino (alfa-3) y valor, como en el fichero de la capa: de mayor a menor. */
export type Flow = [origin: string, destination: string, value: number]

/** Cuántos se ven: los mayores del mundo o, con un país elegido, los mayores de cada sentido. */
export const FLOW_LIMIT = { world: 50, country: 15 } as const

/** Propiedades de cada arco; los países, en alfa-2 para nombrarlos con `Intl.DisplayNames`. */
export type FlowProperties = {
  origin: string
  destination: string
  value: number
  /** Fracción del mayor de los que se ven (de 0 a 1): da el grosor. */
  share: number
}

/** Cuánto se abren los dos arcos de una pareja con ambos sentidos a la vista: de otro modo irían uno sobre otro. */
const PAIR_BOW = 0.08

/** Latitud que no pasa ningún arco: el mapa acaba en 85° y ahí se quebrarían. */
const MAX_LATITUDE = 80

/** [lon, lat] del círculo máximo de `a` a `b`, apartado `bow` y, si pasa junto a un polo, lo justo para rodearlo. */
function arcBetween(a: Country, b: Country, bow: number): [number, number][] {
  for (let k = 0; ; k++) {
    for (const side of [1, -1]) {
      const arc = greatCircleArc(a.point, b.point, undefined, 0, bow + side * k * 0.02)
      if (k === 20 || arc.every(([, lat]) => Math.abs(lat) <= MAX_LATITUDE)) return arc.map(([lon, lat]) => [lon, lat])
    }
  }
}

export function visibleFlows(flows: readonly Flow[], country: string | null): Flow[] {
  if (!country) return flows.slice(0, FLOW_LIMIT.world)
  return [1, 0]
    .flatMap((end) => flows.filter((f) => f[end] === country).slice(0, FLOW_LIMIT.country))
    .sort((a, b) => b[2] - a[2])
}

export function flowFeatures(flows: readonly Flow[], countries: readonly Country[]): GeoJSON.FeatureCollection<GeoJSON.LineString, FlowProperties> {
  const byCode = new Map(countries.map((c) => [c.a3, c]))
  const shown = new Set(flows.map(([from, to]) => from + to))
  const max = Math.max(...flows.map((f) => f[2]))
  return {
    type: 'FeatureCollection',
    features: flows.flatMap(([from, to, value]) => {
      const [a, b] = [byCode.get(from), byCode.get(to)]
      if (!a || !b) return []
      return [
        {
          type: 'Feature',
          properties: { origin: a.a2, destination: b.a2, value, share: value / max },
          geometry: { type: 'LineString', coordinates: arcBetween(a, b, shown.has(to + from) ? PAIR_BOW : 0) },
        },
      ]
    }),
  }
}

/** Descarga los flujos y devuelve los que se ven con un país elegido o, con `null`, sin ninguno. */
export async function loadFlows(file: string) {
  const [flows, countries] = await Promise.all([loadData<Flow[]>(file), loadCountries()])
  return (country: string | null) => flowFeatures(visibleFlows(flows, country), countries)
}
