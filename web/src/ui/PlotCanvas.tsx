import { axisX, axisY, dot, geo, gridY, line, plot, text, type RenderFunction } from '@observablehq/plot'
import { useEffect, useRef } from 'react'
import type { CountryMapFile } from '../state/data'
import type { Language } from '../state/store'
import { shared } from '../theme/tokens'
import { MARGIN, STYLES, type SeriesKey } from './chartStyles'
import { isolated, valueAxis, type Point } from './countryStats'
import { placeLabels, type Label } from './mapLabels'

/** Dibujo de una gráfica de la ficha con Observable Plot. Chunk aparte: este fichero es lo único que importa Plot. */
export default function PlotCanvas({ series, log, language }: { series: Record<SeriesKey, Point[]>; log: boolean; language: Language }) {
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = box.current!
    const { domain, ticks } = valueAxis(
      Object.values(series).flatMap((points) => points.flatMap((p) => p.value ?? [])),
      log,
    )
    const compact = new Intl.NumberFormat(language, { notation: 'compact', maximumSignificantDigits: 3 })
    // La serie del país empieza y acaba en un año con dato.
    const years = [series.country[0].year, series.country[series.country.length - 1].year]
    const draw = () =>
      el.replaceChildren(
        plot({
          width: el.clientWidth,
          height: el.clientHeight,
          marginTop: MARGIN.top,
          marginRight: MARGIN.right,
          marginBottom: MARGIN.bottom,
          marginLeft: MARGIN.left,
          style: { background: 'transparent', color: 'var(--color-text-muted)', fontFamily: 'inherit', fontSize: 'inherit', overflow: 'visible' },
          x: { type: 'linear', domain: years },
          y: { type: log ? 'log' : 'linear', domain },
          marks: [
            gridY(ticks, { stroke: 'var(--color-panel-border)', strokeOpacity: 1 }),
            // `text` y no `tickFormat`: en escala log, Plot quita con este las marcas que no son potencias.
            axisY(ticks, { label: null, tickSize: 0, text: (v: number) => compact.format(v) }),
            axisX([...new Set(years)], { label: null, tickSize: 0, tickFormat: String }),
            ...(Object.keys(STYLES) as SeriesKey[]).flatMap((key) => {
              const { symbol, ...style } = STYLES[key]
              return [
                line(series[key], { x: 'year', y: 'value', strokeLinecap: 'round', ...style }),
                dot(isolated(series[key]), { x: 'year', y: 'value', r: 2.5, symbol, fill: style.stroke }),
              ]
            }),
          ],
        }),
      )
    // Dibuja al empezar a observar y si cambia el ancho (giro del móvil, ventana).
    const observer = new ResizeObserver(draw)
    observer.observe(el)
    return () => observer.disconnect()
  }, [series, log, language])

  // Plot etiqueta sus <g> con aria-label sin rol: el texto alternativo lo pone CountryCharts por fuera.
  return <div ref={box} className="country__plot-canvas" aria-hidden="true" />
}

/** Aire alrededor del país, para que quepan los símbolos de las ciudades del borde. */
const INSET = 8
const fontWeight = (capital: boolean) => (capital ? shared.font.weightStrong : shared.font.weightRegular)

/**
 * Dibujo del mapa interior de la ficha. Una provincia se señala con el ratón o con un toque (`click`, que el
 * desplazamiento de la ficha no produce); `onProvince` recibe su nombre, o `null` fuera de todas.
 */
export function MapCanvas({ map, language, onProvince }: { map: CountryMapFile; language: Language; onProvince: (name: string | null) => void }) {
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = box.current!
    const { fontFamily, fontSize } = getComputedStyle(el)
    const pen = document.createElement('canvas').getContext('2d')!
    const textWidth = (name: string, capital = false) => {
      pen.font = `${fontWeight(capital)} ${fontSize} ${fontFamily}`
      return pen.measureText(name).width
    }
    const draw = () => {
      const [width, height] = [el.clientWidth, el.clientHeight]
      let labels: (Label | null)[] | undefined
      // Plot ya ha proyectado las ciudades cuando llama a `render`: ahí se colocan las etiquetas, una vez por dibujo.
      const render =
        (capital: boolean, atLabel: boolean): RenderFunction =>
        (index, scales, values, dimensions, context, next) => {
          const [x, y] = [values.x as number[], values.y as number[]]
          const placed = (labels ??= placeLabels(
            map.cities.map((c, i) => ({ x: x[i], y: y[i], width: textWidth(c.name[language], c.capital), capital: c.capital })),
            { width, height },
          ))
          return next!(
            index.filter((i) => placed[i] && !!map.cities[i].capital === capital),
            scales,
            atLabel ? ({ ...values, x: placed.map((l) => l?.x), y: placed.map((l) => l?.y) } as typeof values) : values,
            dimensions,
            context,
          )
        }
      el.replaceChildren(
        plot({
          width,
          height,
          margin: INSET,
          style: { background: 'transparent', fontFamily: 'inherit', fontSize: 'inherit' },
          projection: { type: 'azimuthal-equal-area', rotate: map.rotate, domain: map.provinces },
          marks: [
            geo(map.provinces, {
              ariaLabel: (p: CountryMapFile['provinces']['features'][number]) => p.properties.name?.[language],
              fill: 'var(--color-panel-border)',
              stroke: 'var(--color-control-border)',
              strokeOpacity: 0.5,
              strokeWidth: 0.5,
            }),
            geo(map.outline, { stroke: 'var(--color-control-border)', strokeWidth: 1, pointerEvents: 'none' }),
            // La capital, con estrella y en negrita: no solo por el color (WCAG 1.4.1).
            ...[false, true].flatMap((capital) => [
              dot(map.cities, {
                x: 'lon',
                y: 'lat',
                r: capital ? 5 : 2.5,
                symbol: capital ? 'star' : 'circle',
                fill: capital ? 'var(--color-accent)' : 'var(--color-text)',
                stroke: 'var(--color-panel-bg)',
                strokeWidth: 1,
                pointerEvents: 'none',
                render: render(capital, false),
              }),
              text(map.cities, {
                x: 'lon',
                y: 'lat',
                text: (c: CountryMapFile['cities'][number]) => c.name[language],
                textAnchor: 'start',
                fontSize: Number.parseFloat(fontSize),
                fontWeight: fontWeight(capital),
                fill: 'var(--color-text)',
                stroke: 'var(--color-panel-bg)',
                strokeWidth: 3,
                pointerEvents: 'none',
                render: render(capital, true),
              }),
            ]),
          ],
        }),
      )
      onProvince(null)
    }
    const observer = new ResizeObserver(draw)
    observer.observe(el)
    return () => observer.disconnect()
  }, [map, language, onProvince])

  const point = (target: Element | null) => {
    const path = target?.closest('path[aria-label]') ?? null
    const current = box.current!.querySelector('[data-active]')
    if (path === current) return
    current?.removeAttribute('data-active')
    path?.setAttribute('data-active', '')
    onProvince(path?.getAttribute('aria-label') ?? null)
  }

  return (
    <div
      ref={box}
      className="country__map-canvas"
      aria-hidden="true"
      onClick={(e) => point(e.target as Element)}
      onPointerMove={(e) => e.pointerType === 'mouse' && point(e.target as Element)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && point(null)}
    />
  )
}
