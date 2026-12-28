// Textos de la imagen, sin lienzo.
import type { TFunction } from 'i18next'
import { BASE_CREDITS } from '../../map/globe'
import type { IndicatorMeta, Localized } from '../../state/data'
import type { Language } from '../../state/store'

/** Atribución completa: la del mapa base, siempre, y la literal de cada dato a la vista. */
export const attributionLines = (
  sources: readonly { name: Localized; license: IndicatorMeta['license'] }[],
  language: Language,
  t: TFunction,
): string[] => [
  // La dirección, escrita: en una imagen no hay enlace a la licencia y la guía de OpenStreetMap la pide.
  `${BASE_CREDITS} (openstreetmap.org/copyright) · Natural Earth`,
  ...sources.map(
    ({ name, license }) =>
      `${name[language]}: ${license.attribution}${license.commercial ? '' : ` (${t('source.nonCommercial')})`}`,
  ),
]

/** Parte `text` en líneas de `width` como mucho, por los espacios; una palabra que no cabe (una URL) se parte. No pierde nada. */
export function wrapText(text: string, width: number, measure: (text: string) => number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word
    if (measure(next) <= width) {
      line = next
      continue
    }
    if (line) lines.push(line)
    line = ''
    for (const char of word) {
      if (line && measure(line + char) > width) {
        lines.push(line)
        line = ''
      }
      line += char
    }
  }
  return [...lines, line]
}
