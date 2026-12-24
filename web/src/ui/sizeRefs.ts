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

/** Extremos y centro del dominio de `style.size`, que es lineal; «≤» y «≥» porque fuera de él el tamaño no cambia. */
export function layerRefs({ style, fields }: Pick<Layer, 'style' | 'fields'>, language: Language): SizeRef[] {
  if (!style.size) return []
  const { property, domain, range } = style.size
  const format = legendFormat(language, fields.find((f) => f.property === property)?.decimals ?? 0)
  const middle = ([a, b]: [number, number]) => (a + b) / 2
  return [
    { size: range[0], label: `≤ ${format.format(domain[0])}` },
    { size: middle(range), label: format.format(middle(domain)) },
    { size: range[1], label: `≥ ${format.format(domain[1])}` },
  ]
}
