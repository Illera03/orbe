import type { IndicatorMeta, Layer } from '../state/data'
import { useAppStore } from '../state/store'
import { layerColor, mapLayers } from '../theme/tokens'
import type { SizeRef } from './sizeRefs'

/** Lado del lienzo de los trazados de `style.icon`. */
const ICON_BOX = 24
/** Tamaño del símbolo junto al nombre, en px. */
export const DEFAULT_SIZE = { circle: 12, icon: 18, line: 3 }
export const LINE_LENGTH = 18
const HALO = 'var(--map-layer-halo)'

/** Símbolo de una capa o de las burbujas de un indicador, como en el mapa: círculo, icono o trazo con su halo. */
export function LayerSymbol({ of, size }: { of: Layer | IndicatorMeta; size?: number }) {
  const theme = useAppStore((s) => s.theme)
  const props = { className: 'symbol', 'aria-hidden': true, focusable: false } as const
  const bubbles = !('kind' in of)
  if (!bubbles && of.kind !== 'points') {
    const width = size ?? DEFAULT_SIZE.line
    const height = width + 2 * mapLayers.haloWidth
    const line = { x1: height / 2, x2: LINE_LENGTH - height / 2, y1: height / 2, y2: height / 2, strokeLinecap: 'round' } as const
    return (
      <svg {...props} width={LINE_LENGTH} height={height}>
        <line {...line} strokeWidth={height} style={{ stroke: HALO }} />
        <line {...line} strokeWidth={width} stroke={layerColor(theme, of.style.color)} />
      </svg>
    )
  }
  if (!bubbles && of.style.icon) {
    const side = size ?? DEFAULT_SIZE.icon
    const halo = (mapLayers.haloWidth * ICON_BOX) / side
    const box = ICON_BOX + 2 * halo
    return (
      <svg {...props} width={side + 2 * mapLayers.haloWidth} height={side + 2 * mapLayers.haloWidth} viewBox={`${-halo} ${-halo} ${box} ${box}`}>
        <path
          d={of.style.icon}
          fill={layerColor(theme, of.style.color)}
          strokeWidth={2 * halo}
          strokeLinejoin="round"
          paintOrder="stroke"
          style={{ stroke: HALO }}
        />
      </svg>
    )
  }
  const diameter = size ?? DEFAULT_SIZE.circle
  const border = bubbles ? mapLayers.bubbleStrokeWidth : mapLayers.haloWidth
  const side = diameter + 2 * border
  return (
    <svg {...props} width={side} height={side}>
      <circle
        cx={side / 2}
        cy={side / 2}
        r={(diameter + border) / 2}
        strokeWidth={border}
        style={
          bubbles
            ? { fill: 'var(--map-bubble-fill)', fillOpacity: 'var(--map-bubble-opacity)', stroke: HALO }
            : { fill: layerColor(theme, of.style.color), stroke: HALO }
        }
      />
    </svg>
  )
}

/** Tamaños de referencia, con el mismo símbolo y los mismos px que en el mapa. */
export function Sizes({ of, refs }: { of: Layer | IndicatorMeta; refs: SizeRef[] }) {
  return (
    <span className="sizes">
      {refs.map(({ size, label }) => (
        <span key={label} className="sizes__ref">
          <LayerSymbol of={of} size={size} />
          {label}
        </span>
      ))}
    </span>
  )
}
