import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { valuesForYear } from '../map/colorScale'
import { loadIndicator, type Facts, type IndicatorData, type IndicatorMeta } from '../state/data'
import { useAppStore } from '../state/store'
import { CountryCharts } from './CountryCharts'
import { CountryMap, useCountryMap } from './CountryMap'
import { buildIndex, type Country, type CountryEntry } from './countryIndex'
import { dataSpan, groupStats } from './countryStats'
import { numberFormat } from './rankingOrder'
import { ExternalLink, LicenseLink } from './SourceCard'

const FACT_INDICATORS = ['poblacion', 'superficie', 'pib-per-capita-ppa', 'esperanza-vida']
const CHART_INDICATORS = ['poblacion', 'pib-per-capita-ppa', 'esperanza-vida']

export type LoadedIndicator = IndicatorData | 'pending' | 'failed'

const NO_INDICATORS: IndicatorMeta[] = []

/**
 * Datos de los indicadores de la ficha, por id. Cada uno se descarga por su cuenta: si uno falla, los demás se ven y
 * lo dice el aviso global, con su «Reintentar».
 */
function useIndicators(metas: IndicatorMeta[]): (id: string) => LoadedIndicator {
  const loadAttempt = useAppStore((s) => s.loadAttempt)
  const reportLoadError = useAppStore((s) => s.reportLoadError)
  const resolveLoadError = useAppStore((s) => s.resolveLoadError)
  const [loaded, setLoaded] = useState<Record<string, LoadedIndicator>>({})

  useEffect(() => {
    let live = true
    const put = (id: string, value: LoadedIndicator) => live && setLoaded((all) => (all[id] === value ? all : { ...all, [id]: value }))
    const all = metas.map((meta) =>
      loadIndicator(meta).then(
        (data) => {
          put(meta.id, data)
          return true
        },
        () => {
          put(meta.id, 'failed')
          return false
        },
      ),
    )
    void Promise.all(all).then((ok) => {
      if (!live) return
      if (ok.every(Boolean)) resolveLoadError('sheetIndicators')
      else reportLoadError('sheetIndicators')
    })
    return () => {
      live = false
    }
  }, [metas, loadAttempt, reportLoadError, resolveLoadError])

  // Sin ficha, sus datos no hacen falta: su aviso se va con ella.
  useEffect(() => () => resolveLoadError('sheetIndicators'), [resolveLoadError])

  return (id) => loaded[id] ?? 'pending'
}

/** Contenido de la ficha (INT-11 a INT-13): indicador activo, datos clave, gráficas y fuentes. */
export function CountryDetails({ a3, countries, facts }: { a3: string; countries: Country[]; facts: Facts }) {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const catalog = useAppStore((s) => s.catalog)
  const indicatorId = useAppStore((s) => s.indicatorId)

  const { active, metas } = useMemo(() => {
    const find = (id: string | null) => catalog?.indicators.find((i) => i.id === id)
    const active = find(indicatorId)
    const fixed = FACT_INDICATORS.flatMap((id) => find(id) ?? [])
    return { active, metas: active && !fixed.includes(active) ? [active, ...fixed] : catalog ? fixed : NO_INDICATORS }
  }, [catalog, indicatorId])
  const charts = useMemo(() => {
    const fixed = metas.filter((m) => m !== active && CHART_INDICATORS.includes(m.id))
    return active ? [active, ...fixed] : fixed
  }, [metas, active])
  const data = useIndicators(metas)
  const map = useCountryMap(a3)

  const world = useMemo(() => buildIndex(countries, language), [countries, language])
  const region = facts.countries[a3]?.region
  const regional = useMemo(
    () => (region ? world.filter((c) => facts.countries[c.a3]?.region === region) : null),
    [world, facts, region],
  )
  const sources = [...facts.sources, ...(typeof map.data === 'string' ? [] : map.data.sources), ...metas]

  return (
    <>
      {active && <ActiveIndicator meta={active} data={data(active.id)} a3={a3} world={world} region={region} regional={regional} />}
      <KeyFacts a3={a3} facts={facts} metas={metas} data={data} />
      <CountryMap key={a3} name={world.find((c) => c.a3 === a3)?.name ?? a3} data={map.data} sectionRef={map.ref} />
      <CountryCharts a3={a3} metas={charts} data={data} world={world} region={region} regional={regional} />
      <details className="country__sources">
        <summary>{t('country.sources')}</summary>
        <ul>
          {sources.map((s) => (
            <li key={s.id}>
              {/* Texto literal que pide la licencia: en inglés en ambos idiomas. */}
              <span lang="en">{s.license.attribution}</span>
              <br />
              <ExternalLink href={s.source.url} lang="en">{s.source.name}</ExternalLink> · <LicenseLink license={s.license} />
            </li>
          ))}
        </ul>
      </details>
    </>
  )
}

export interface Groups {
  world: CountryEntry[]
  region: string | undefined
  regional: CountryEntry[] | null
}

/**
 * Valor en el año activo, puesto y mediana en el mundo y en la región. Es lo único de la ficha, con la marca del año
 * de las gráficas, que cambia con el año; no es región viva, así que la reproducción no se anuncia.
 */
function ActiveIndicator({ meta, data, a3, world, region, regional }: { meta: IndicatorMeta; data: LoadedIndicator; a3: string } & Groups) {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const year = useAppStore((s) => s.year) ?? meta.latestYear
  const values = useMemo(() => (typeof data === 'string' ? null : valuesForYear(data, year)), [data, year])
  const groups = useMemo(
    () => values && [world, ...(regional ? [regional] : [])].map((group) => groupStats(values, group, a3, meta.order, language)),
    [values, world, regional, a3, meta, language],
  )
  const format = numberFormat(language, meta.decimals)
  const unit = meta.unit[language]
  const withUnit = (value: number) => t('values.withUnit', { value: format.format(value), unit })
  const value = values?.get(a3)

  return (
    <section className="country__section country__active">
      <h3 className="country__active-name">
        {meta.name[language]}
      </h3>
      <p className="country__active-value">
        {value !== undefined ? (
          <>
            <strong>{format.format(value)}</strong> {unit} <span className="country__muted">{t('values.inYear', { year })}</span>
          </>
        ) : (
          <strong>{values ? t('country.active.noDataIn', { year }) : t(`values.${data as 'pending' | 'failed'}`)}</strong>
        )}
      </p>
      {data !== 'failed' && (
        <ul className="country__groups">
          {(['world', ...(regional ? ['region'] : [])] as const).map((key, i) => {
            const stats = groups?.[i]
            const name = key === 'world' ? t('country.charts.world') : t(`regions.${region}`)
            return (
              <li key={key}>
                {stats?.rank != null && (
                  <span className="country__rank">
                    {t(`country.active.${key}`, {
                      ordinal: t('country.active.ordinal', { count: stats.rank, ordinal: true }),
                      total: stats.count,
                      region: name,
                    })}
                    {stats.tied > 0 && `, ${t('country.active.tied', { count: stats.tied })}`}
                  </span>
                )}
                <span className="country__muted">
                  {stats?.rank != null
                    ? t('country.active.median', { value: withUnit(stats.median!) })
                    : `${t('country.charts.median', { group: name })}: ${
                        !stats ? t('values.pending') : stats.median === null ? t('values.noData') : withUnit(stats.median)
                      }`}
                </span>
              </li>
            )
          })}
          {meta.order === 'asc' && value !== undefined && <li className="country__muted">{t('country.active.ascending')}</li>}
          {!regional && <li className="country__muted">{t('country.active.noRegion')}</li>}
        </ul>
      )}
    </section>
  )
}

function KeyFacts({ a3, facts, metas, data }: { a3: string; facts: Facts; metas: IndicatorMeta[]; data: (id: string) => LoadedIndicator }) {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const { capitals = [], languages = [], currencies = [] } = facts.countries[a3] ?? {}
  const list = new Intl.ListFormat(language)
  // Sin repetidos: dos escrituras o variedades pueden compartir nombre (serbio, comorense).
  // El código, solo si el navegador guarda en caché un facts.json anterior a `names`.
  const names = (field: 'languages' | 'currencies', codes: string[]) => [...new Set(codes.map((c) => facts.names?.[field][c]?.[language] ?? c))]
  const text = (label: 'capital' | 'language' | 'currency', items: string[]) => (
    <div className={`country__fact country__fact--${label}`}>
      <dt>{t(`country.facts.${label}`, { count: items.length || 1 })}</dt>
      <dd>{items.length ? list.format(items) : t('values.noData')}</dd>
    </div>
  )
  return (
    <section className="country__section">
      <h3 className="country__heading">
        {t('country.facts.title')}
      </h3>
      <dl className="country__facts">
        {text('capital', capitals.map((c) => c[language]))}
        {metas
          .filter((m) => FACT_INDICATORS.includes(m.id))
          .map((meta) => {
            const loaded = data(meta.id)
            const last = typeof loaded === 'string' ? null : dataSpan(loaded, a3)?.last
            return (
              <div key={meta.id} className="country__fact" data-indicator={meta.id}>
                <dt>{meta.name[language]}</dt>
                {last ? (
                  <dd>
                    {numberFormat(language, meta.decimals).format(last.value)}{' '}
                    <span className="country__muted">
                      {meta.unit[language]}, {last.year}
                    </span>
                  </dd>
                ) : (
                  <dd>{t(typeof loaded === 'string' ? `values.${loaded}` : 'values.noData')}</dd>
                )}
              </div>
            )
          })}
        {text('language', names('languages', languages))}
        {text('currency', names('currencies', currencies))}
      </dl>
    </section>
  )
}
