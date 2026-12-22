import { memo, useMemo, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import type { IndicatorMeta } from '../state/data'
import { useAppStore } from '../state/store'
import { MARGIN, STYLES, type SeriesKey } from './chartStyles'
import type { Groups, LoadedIndicator } from './CountryDetails'
import { countrySeries, dataSpan, medianSeries, type Point } from './countryStats'
import { LazyBoundary, lazyChunk } from './LoadError'
import { valueFormat } from './table'

const PlotCanvas = lazyChunk(() => import('./PlotCanvas'))

/**
 * Totales del país: su tamaño, no una tasa. Sin medianas: la de China (1.400 M frente a 6 M) o la de Tuvalu
 * aplastarían la línea del país contra un borde, y compararían tamaños en vez de evolución.
 * shortcut: lista a mano; si crece, un campo en el catálogo (agente datos).
 */
const TOTALS = ['poblacion', 'superficie', 'pib', 'co2-total']

/**
 * Evolución del indicador activo, la población, el PIB per cápita y la esperanza de vida, con una sola leyenda.
 * Observable Plot llega con PlotCanvas (chunk propio); si no se descarga avisa LoadError y el resto de la ficha sigue.
 */
export function CountryCharts({
  a3,
  metas,
  data,
  world,
  region,
  regional,
}: { a3: string; metas: IndicatorMeta[]; data: (id: string) => LoadedIndicator } & Groups) {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const hasYear = useAppStore((s) => s.year !== null)
  const name = world.find((c) => c.a3 === a3)?.name ?? a3

  if (!metas.length) return null
  return (
    <section className="country__section">
      <h3 className="country__heading">
        {t('country.charts.title')}
      </h3>
      <ul className="country__legend">
        <LegendItem series="country" label={name} />
        <LegendItem series="world" label={t('country.charts.median', { group: t('country.charts.world') })} />
        {region && <LegendItem series="region" label={t('country.charts.median', { group: t(`regions.${region}`) })} />}
        {hasYear && (
          <li>
            <span className="country__legend-year" aria-hidden="true" />
            {t('country.charts.year')}
          </li>
        )}
      </ul>
      {metas.map((meta) => (
        <Chart key={meta.id} meta={meta} data={data(meta.id)} a3={a3} world={world} regional={regional} language={language} />
      ))}
    </section>
  )
}

function LegendItem({ series, label }: { series: SeriesKey; label: string }) {
  const { stroke, strokeWidth, strokeDasharray } = STYLES[series]
  return (
    <li>
      <svg width="28" height="8" aria-hidden="true" focusable="false">
        <line x1="1" x2="27" y1="4" y2="4" style={{ stroke }} strokeWidth={strokeWidth} strokeDasharray={strokeDasharray} strokeLinecap="round" />
      </svg>
      {label}
    </li>
  )
}

interface ChartProps {
  meta: IndicatorMeta
  data: LoadedIndicator
  a3: string
  world: Groups['world']
  regional: Groups['regional']
  language: 'es' | 'en'
}

// memo: durante la reproducción solo se mueve YearMark.
const Chart = memo(function Chart({ meta, data, a3, world, regional, language }: ChartProps) {
  const { t } = useTranslation()
  const totals = TOTALS.includes(meta.id)
  const span = useMemo(() => (typeof data === 'string' ? null : dataSpan(data, a3)), [data, a3])

  const series = useMemo(() => {
    if (typeof data === 'string' || !span) return null
    // Los años del país: las medianas son su contexto, no al revés (hay CO₂ desde 1750).
    const inSpan = (points: Point[]) => points.filter((p) => p.year >= span.first.year && p.year <= span.last.year)
    return {
      world: totals ? [] : inSpan(medianSeries(data, world)),
      region: totals || !regional ? [] : inSpan(medianSeries(data, regional)),
      country: inSpan(countrySeries(data, a3)),
    }
  }, [data, span, totals, world, regional, a3])

  const name = meta.name[language]
  const unit = meta.unit[language]
  const text = (value: number) => t('values.withUnit', { value: valueFormat(language, meta.decimals).format(value), unit })
  return (
    <figure className="country__chart" data-indicator={meta.id}>
      <figcaption>
        {name}{' '}
        <span className="country__muted">
          {unit}
          {totals && ` · ${t('country.charts.countryOnly')}`}
        </span>
      </figcaption>
      {data === 'pending' || span ? (
        <div
          className="country__plot"
          {...(span && {
            role: 'img',
            'aria-label':
              span.first.year === span.last.year
                ? t('country.charts.altSingle', { name, first: text(span.first.value), firstYear: span.first.year })
                : t('country.charts.alt', {
                    name,
                    first: text(span.first.value),
                    firstYear: span.first.year,
                    last: text(span.last.value),
                    lastYear: span.last.year,
                  }),
          })}
        >
          {series && (
            <LazyBoundary resetKey={a3}>
              <PlotCanvas series={series} log={meta.scale.transform === 'log'} language={language} />
            </LazyBoundary>
          )}
          {span && <YearMark first={span.first.year} last={span.last.year} />}
        </div>
      ) : (
        <p className="country__muted">{t(data === 'failed' ? 'values.failed' : 'values.noData')}</p>
      )}
    </figure>
  )
})

/** Año activo sobre la gráfica: una raya que se mueve con CSS, sin volver a dibujar con Plot. */
function YearMark({ first, last }: { first: number; last: number }) {
  const year = useAppStore((s) => s.year)
  if (year === null || year < first || year > last || first === last) return null
  const style: CSSProperties = {
    left: `calc(${MARGIN.left}px + (100% - ${MARGIN.left + MARGIN.right}px) * ${(year - first) / (last - first)})`,
    top: MARGIN.top,
    bottom: MARGIN.bottom,
  }
  return <span className="country__year-mark" data-year={year} style={style} />
}
