import { axisX, axisY, dot, gridY, line, plot } from '@observablehq/plot'
import { useEffect, useRef } from 'react'
import type { Language } from '../state/store'
import { MARGIN, STYLES, type SeriesKey } from './chartStyles'
import { isolated, valueAxis, type Point } from './countryStats'

/** Dibujo de una gráfica de la ficha con Observable Plot. Chunk aparte: es lo único que importa Plot. */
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
