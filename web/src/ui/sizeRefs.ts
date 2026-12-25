// Tamaños de referencia de la leyenda: burbujas de un indicador y capas con `style.size`.
import { BUBBLE_DIAMETER, bubbleDiameter } from '../map/bubbles'
import type { Layer } from '../state/data'
import type { Language } from '../state/store'
import { legendFormat } from './legend'

export interface SizeRef {
  /** Diámetro o grosor en px, el mismo que en el mapa. */
  size: number
  label: string
}

/** Diámetro de la burbuja mayor de la leyenda, en px: las del mapa llegan a 64 y en móvil se comerían el globo. */
const MAX_DIAMETER = 40
const COUNT = 3

/** Hasta tres valores redondos (1, 2 o 5 por una potencia de 10), de menor a mayor, cada uno con la mitad de diámetro que el siguiente o menos. */
export function bubbleRefs(max: number, language: Language, decimals: number): SizeRef[] {
  const format = legendFormat(language, decimals)
  const refs: SizeRef[] = []
  let limit = MAX_DIAMETER
  for (let k = Math.floor(Math.log10(max)); k >= -decimals && refs.length < COUNT; k--)
    for (const m of [5, 2, 1]) {
      const value = m * 10 ** k
      const size = bubbleDiameter(value, max)
      // En el mínimo visible, el tamaño ya no dice el valor.
      if (value > max || size > limit || size <= BUBBLE_DIAMETER.min || refs.length === COUNT) continue
      refs.unshift({ size, label: format.format(value) })
      limit = size / 2
    }
  return refs
}

/** `value` con una cifra significativa, hacia abajo: 1.088.408 es 1.000.000. */
function floorRound(value: number): number {
  const power = Math.floor(Math.log10(value))
  return Number(`${Math.floor(Number((value / 10 ** power).toPrecision(12)))}e${power}`)
}

/** El valor más redondo a menos de una décima parte del dominio de su centro. */
function roundMiddle([a, b]: [number, number]): number {
  const middle = (a + b) / 2
  for (let digits = 1; ; digits++) {
    const value = Number(middle.toPrecision(digits))
    if (Math.abs(value - middle) <= (b - a) / 10) return value
  }
}

/**
 * Extremos y centro, redondeado, del dominio de `style.size`, que es lineal; «≤» y «≥» porque fuera de él el tamaño no
 * cambia. En los flujos el tamaño va de 0 a `max`, el mayor a la vista: hasta tres valores redondos, de menor a mayor.
 */
export function layerRefs({ style, fields }: Pick<Layer, 'style' | 'fields'>, language: Language, max = 0): SizeRef[] {
  if (!style.size) return []
  const { property, domain, range } = style.size
  const decimals = fields.find((f) => f.property === property)?.decimals ?? 0
  const format = legendFormat(language, decimals)
  const [from, to] = domain ?? [0, max]
  const size = (value: number) => range[0] + ((value - from) / (to - from)) * (range[1] - range[0])
  if (!domain) {
    if (max <= 0) return []
    const top = floorRound(max)
    const values = [top / 10, top / 2, top].map(floorRound).filter((v) => v >= 10 ** -decimals)
    return [...new Set(values)].map((v) => ({ size: size(v), label: format.format(v) }))
  }
  const middle = roundMiddle(domain)
  return [
    { size: range[0], label: `≤ ${format.format(domain[0])}` },
    { size: size(middle), label: format.format(middle) },
    { size: range[1], label: `≥ ${format.format(domain[1])}` },
  ]
}
