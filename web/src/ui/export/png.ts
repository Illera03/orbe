import type { TFunction } from 'i18next'
import { bubbleMax } from '../../map/bubbles'
import { captureMap, visibleOverlays } from '../../map/capture'
import { stripes } from '../../map/choropleth'
import { colorScaleFor, type ColorScale } from '../../map/colorScale'
import { paintIcon, useOverlayStore } from '../../map/overlays'
import { starsTile } from '../../map/stars'
import { loadIndicator, type IndicatorMeta, type Layer } from '../../state/data'
import { isExtruded, useAppStore, type Language } from '../../state/store'
import { layerColor, mapLayers, shared, themes, type ThemeName } from '../../theme/tokens'
import type { ActiveOverlay } from '../activeOverlays'
import { loadCountries } from '../countryIndex'
import { flowScope, regionNames, yearFormat } from '../fields'
import { DEFAULT_SIZE, LINE_LENGTH } from '../LayerSymbol'
import { legendLabels, legendStops } from '../legend'
import { bubbleRefs, layerRefs, type SizeRef } from '../sizeRefs'
import { attributionLines, wrapText } from './text'

/** Safari en iOS no crea lienzos de más de 16.777.216 px: por encima, la imagen baja de resolución. */
const MAX_AREA = 16_000_000
/** Ancho máximo de la barra de color, en px. */
const BAR = { width: 420, height: 12 }

const px = (rem: string) => parseFloat(rem) * 16
const { font, space } = shared
const PAD = px(space[4])
const GAP = px(space[2])
const TEXT = {
  title: { font: `${font.weightStrong} ${px(font.sizeXl)}px ${font.display}`, line: px(font.sizeXl) * Number(font.lineTight) },
  year: { font: `${font.weightStrong} ${px(font.sizeLg)}px ${font.display}`, line: px(font.sizeLg) * Number(font.lineBase) },
  strong: { font: `${font.weightStrong} ${px(font.sizeSm)}px ${font.sans}`, line: px(font.sizeSm) * Number(font.lineBase) },
  small: { font: `${font.weightRegular} ${px(font.sizeXs)}px ${font.sans}`, line: px(font.sizeXs) * Number(font.lineBase) },
}

type Drawable = Layer | IndicatorMeta

/** Entrada de la leyenda: textos y tamaños de referencia, o la escala de color. */
interface LegendEntry {
  symbol?: Drawable
  title?: string
  notes: string[]
  scale?: { stops: ReturnType<typeof legendStops>; labels: string[] }
  sizes?: { of: Drawable; refs: SizeRef[] }
  noData?: string
}

/** Escribe de arriba abajo en un lienzo de `width` px; `y` es por dónde va. Con un lienzo cualquiera sirve para medir. */
class Column {
  y = PAD
  constructor(
    private ctx: CanvasRenderingContext2D,
    private width: number,
    private theme: ThemeName,
  ) {}

  text(text: string, style: keyof typeof TEXT, muted = false, x = PAD) {
    const { ctx } = this
    ctx.font = TEXT[style].font
    ctx.fillStyle = themes[this.theme].color[muted ? 'textMuted' : 'text']
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    for (const line of wrapText(text, this.width - x - PAD, (s) => ctx.measureText(s).width)) {
      ctx.fillText(line, x, this.y + TEXT[style].line / 2)
      this.y += TEXT[style].line
    }
  }

  /** Símbolo de una capa o de unas burbujas centrado en un punto, como `LayerSymbol`. */
  private symbol(of: Drawable, x: number, y: number, size?: number) {
    const { ctx, theme } = this
    const { bubbleFill, bubbleOpacity, layerHalo } = themes[theme].map
    const { haloWidth, bubbleStrokeWidth } = mapLayers
    const bubbles = !('kind' in of)
    const color = bubbles ? bubbleFill : layerColor(theme, of.style.color)
    ctx.save()
    ctx.translate(x, y)
    if (!bubbles && of.kind !== 'points') {
      const width = size ?? DEFAULT_SIZE.line
      const half = (LINE_LENGTH - width) / 2 - haloWidth
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(-half, 0)
      ctx.lineTo(half, 0)
      for (const [style, lineWidth] of [[layerHalo, width + 2 * haloWidth], [color, width]] as const) {
        ctx.strokeStyle = style
        ctx.lineWidth = lineWidth
        ctx.stroke()
      }
    } else if (!bubbles && of.style.icon) {
      const side = size ?? DEFAULT_SIZE.icon
      ctx.translate(-side / 2, -side / 2)
      paintIcon(ctx, of.style, theme, side, haloWidth)
    } else {
      const border = bubbles ? bubbleStrokeWidth : haloWidth
      ctx.beginPath()
      ctx.arc(0, 0, ((size ?? DEFAULT_SIZE.circle) + border) / 2, 0, 2 * Math.PI)
      ctx.fillStyle = color
      ctx.globalAlpha = bubbles ? bubbleOpacity : 1
      ctx.fill()
      ctx.globalAlpha = 1
      ctx.strokeStyle = layerHalo
      ctx.lineWidth = border
      ctx.stroke()
    }
    ctx.restore()
  }

  private sizes(of: Drawable, refs: SizeRef[], x: number) {
    const { ctx } = this
    const isLine = 'kind' in of && of.kind !== 'points'
    const row = Math.max(TEXT.small.line, ...refs.map((r) => r.size + 4))
    let left = x
    for (const { size, label } of refs) {
      const width = isLine ? LINE_LENGTH : size + 4
      ctx.font = TEXT.small.font
      const end = left + width + GAP / 2 + ctx.measureText(label).width
      if (left > x && end > this.width - PAD) {
        left = x
        this.y += row
      }
      this.symbol(of, left + width / 2, this.y + row / 2, size)
      ctx.font = TEXT.small.font
      ctx.fillStyle = themes[this.theme].color.text
      ctx.fillText(label, left + width + GAP / 2, this.y + row / 2)
      left += width + GAP / 2 + ctx.measureText(label).width + 2 * GAP
    }
    this.y += row
  }

  private bar({ stops, labels }: NonNullable<LegendEntry['scale']>) {
    const { ctx } = this
    const { legendBorder, text } = themes[this.theme].color
    const width = Math.min(BAR.width, this.width - 2 * PAD)
    const gradient = ctx.createLinearGradient(PAD, 0, PAD + width, 0)
    for (const { at, color } of stops) gradient.addColorStop(Math.min(1, at / 100), color)
    ctx.fillStyle = gradient
    ctx.fillRect(PAD, this.y, width, BAR.height)
    ctx.strokeStyle = legendBorder
    ctx.lineWidth = 1
    ctx.strokeRect(PAD, this.y, width, BAR.height)
    this.y += BAR.height + GAP / 2
    ctx.font = TEXT.small.font
    ctx.fillStyle = text
    // De derecha a izquierda: una cifra que rozaría a la siguiente se aparta lo justo.
    let limit = Infinity
    for (let i = labels.length - 1; i >= 0; i--) {
      const t = i / (labels.length - 1)
      const size = ctx.measureText(labels[i]).width
      const left = Math.min(t * width - (t === 0 ? 0 : t === 1 ? size : size / 2), limit - size)
      ctx.fillText(labels[i], PAD + left, this.y + TEXT.small.line / 2)
      limit = left - GAP / 2
    }
    this.y += TEXT.small.line
  }

  private noData(label: string) {
    const { ctx } = this
    const side = BAR.height
    const { data, width, height } = stripes(this.theme)
    const tile = document.createElement('canvas')
    tile.width = width
    tile.height = height
    tile.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0)
    ctx.save()
    ctx.translate(PAD, this.y + (TEXT.small.line - side) / 2)
    ctx.strokeStyle = themes[this.theme].color.legendBorder
    ctx.lineWidth = 1
    ctx.strokeRect(0, 0, side, side)
    // Como en el mapa, dos píxeles de la trama por px.
    ctx.scale(0.5, 0.5)
    ctx.fillStyle = ctx.createPattern(tile, 'repeat')!
    ctx.fillRect(0, 0, 2 * side, 2 * side)
    ctx.restore()
    this.text(label, 'small', false, PAD + side + GAP)
  }

  legend({ symbol, title, notes, scale, sizes, noData }: LegendEntry) {
    const x = symbol ? PAD + LINE_LENGTH + 2 * GAP : PAD
    if (symbol) this.symbol(symbol, PAD + (LINE_LENGTH + GAP) / 2, this.y + TEXT.strong.line / 2)
    if (title) this.text(title, 'strong', false, x)
    for (const note of notes) this.text(note, 'small', true, x)
    if (sizes?.refs.length) this.sizes(sizes.of, sizes.refs, x)
    if (scale) this.bar(scale)
    if (noData) this.noData(noData)
    this.y += GAP
  }
}

/** Leyenda del indicador: su escala o, en burbujas, sus tamaños. */
async function indicatorEntry(meta: IndicatorMeta, bubbles: boolean, language: Language, t: TFunction): Promise<LegendEntry> {
  const data = await loadIndicator(meta)
  const color = (scale: ColorScale) => ({ stops: legendStops(scale), labels: legendLabels(scale, language, meta.decimals) })
  return {
    notes: [meta.unit[language]],
    ...(bubbles
      ? { sizes: { of: meta, refs: bubbleRefs(bubbleMax(data), language, meta.decimals) } }
      : { scale: color(colorScaleFor(meta, data)) }),
    noData: t('values.noData'),
  }
}

/** Leyenda de una capa: su nombre, el año u hora de los datos y qué dice el tamaño. */
async function overlayEntry(
  overlay: ActiveOverlay,
  { live, flowMax }: Pick<ReturnType<typeof useOverlayStore.getState>, 'live' | 'flowMax'>,
  country: string | null,
  language: Language,
  t: TFunction,
): Promise<LegendEntry> {
  const { id, name, meta, layer, variant, year } = overlay
  const updated = live?.[id]?.updated
  const details = [
    variant?.name[language],
    year !== undefined && t('layers.dataFrom', { year: yearFormat(language)(year) }),
    updated && t('layers.updated', { time: new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(updated) }),
  ].filter(Boolean)
  const title = [name[language], ...details].join(' · ')
  if (meta) {
    const refs = bubbleRefs(bubbleMax(await loadIndicator(meta)), language, meta.decimals)
    return { symbol: meta, title, notes: [meta.unit[language]], sizes: { of: meta, refs } }
  }
  const notes: string[] = []
  if (layer.kind === 'flows') {
    const a2 = country && (await loadCountries()).find((c) => c.a3 === country)?.a2
    const none = flowMax[id] === 0
    const scope = flowScope(country, none, t)
    // En la imagen no hay ficha que diga cuál es el país elegido.
    notes.push(`${a2 ? `${regionNames(language)(a2)}. ` : ''}${scope}. ${none ? '' : t('layers.flowsArrow')}`.trim())
  }
  const refs = layerRefs(layer, language, flowMax[id])
  const size = refs.length > 0 && layer.fields.find((f) => f.property === layer.style.size?.property)?.label[language]
  if (size) notes.push(size)
  return { symbol: layer, title, notes, sizes: { of: layer, refs } }
}

/** Lo que se ve en el mapa, con título, año, leyenda y atribución encima y debajo de él. */
export async function exportPng(t: TFunction): Promise<{ blob: Blob; name: string }> {
  await Promise.all(Object.values(TEXT).map((style) => document.fonts.load(style.font)))
  const { image, width, height } = await captureMap()
  // En el mismo turno que la captura: después, el usuario ya puede haber cambiado algo.
  const state = useAppStore.getState()
  const { language, theme, year, selectedCountry } = state
  const overlayState = useOverlayStore.getState()
  const overlays = visibleOverlays(state)
  const main = state.catalog?.indicators.find((i) => i.id === state.indicatorId)
  const bubbles = main?.layer === 'bubbles' && !isExtruded(state)
  if (!main && !overlays.length) throw new Error('No hay nada que exportar')

  const title = main ? main.name[language] : new Intl.ListFormat(language, { type: 'unit' }).format(overlays.map((o) => o.name[language]))
  const legend = await Promise.all([
    ...(main ? [indicatorEntry(main, bubbles, language, t)] : []),
    ...overlays.map((o) => overlayEntry(o, overlayState, selectedCountry, language, t)),
  ])
  const credits = attributionLines([...(main ? [main] : []), ...overlays], language, t)

  const header = (ctx: CanvasRenderingContext2D) => {
    const column = new Column(ctx, width, theme)
    column.text(title, 'title')
    if (main) column.text(String(year), 'year', true)
    return column.y + GAP
  }
  const footer = (ctx: CanvasRenderingContext2D) => {
    const column = new Column(ctx, width, theme)
    legend.forEach((entry) => column.legend(entry))
    credits.forEach((line) => column.text(line, 'small', true))
    return column.y + PAD
  }

  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const top = header(ctx)
  const total = top + height + footer(ctx)
  const scale = Math.min(image.width / width, Math.sqrt(MAX_AREA / (width * total)))
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(total * scale)
  ctx.scale(canvas.width / width, canvas.height / total)
  ctx.fillStyle = themes[theme].color.bg
  ctx.fillRect(0, 0, width, total)
  header(ctx)
  ctx.translate(0, top)
  const stars = starsTile(theme)
  if (stars) {
    ctx.fillStyle = ctx.createPattern(stars, 'repeat')!
    ctx.fillRect(0, 0, width, height)
  }
  ctx.drawImage(image, 0, 0, width, height)
  ctx.translate(0, height)
  footer(ctx)

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('El navegador no ha creado la imagen', { cause: 'busy' })
  const id = main?.id ?? overlays.map((o) => o.id).join('-')
  const shown = main ? year : overlays.length === 1 ? overlays[0].year : undefined
  return { blob, name: `orbe-${id}${shown == null ? '' : `-${shown}`}.png` }
}
