import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
// colorScale arrastra d3-scale: este módulo solo se carga con import() al abrir la tabla.
import { valuesForYear } from '../map/colorScale'
import { loadFlows } from '../map/flows'
import { useOverlayStore } from '../map/overlays'
import { loadData, loadIndicator, type IndicatorData, type IndicatorMeta, type LayerField } from '../state/data'
import { useAppStore } from '../state/store'
import { loadCountries, type Country } from './countryIndex'
import { flowScope, regionNames, yearFormat, type FieldValue } from './fields'
import { focusFallback } from './LoadError'
import { featureRows, tableRows, valueFormat, type FeatureSort, type Sort, type SortKey, type TableView } from './table'

const ARIA_SORT = { asc: 'ascending', desc: 'descending' } as const

/**
 * Alternativa textual al mapa (SPEC, Accesibilidad): diálogo modal nativo con la tabla del indicador activo en el año
 * activo o, si hay algo superpuesto, de lo que se elija. `showModal()` deja el foco dentro y Escape lo cierra; quien lo
 * abre devuelve el foco en `onClose`.
 */
export default function DataTable({ views, onClose }: { views: TableView[]; onClose: () => void }) {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const [chosen, setChosen] = useState(views[0].id)
  const dialog = useRef<HTMLDialogElement>(null)
  const view = views.find((v) => v.id === chosen) ?? views[0]
  const nameOf = (v: TableView) => ('name' in v ? v.name : v.meta.name)[language]

  useEffect(() => {
    const d = dialog.current
    if (d && !d.open) d.showModal()
    // Si se quita sin que el usuario la cierre, el botón que la abrió está desactivado y no puede recibir el foco.
    return () => {
      requestAnimationFrame(() => {
        if (!document.activeElement || document.activeElement === document.body) focusFallback()
      })
    }
  }, [])

  return (
    <dialog ref={dialog} className="table panel" aria-labelledby="table-caption" onClose={onClose}>
      <button type="button" className="table__close" aria-label={t('table.close')} title={t('table.close')} onClick={() => dialog.current?.close()}>
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
      {views.length > 1 && (
        <label className="table__view">
          {t('table.view')}
          <select className="select" value={view.id} onChange={(e) => setChosen(e.target.value)}>
            {views.map((v) => (
              <option key={v.id} value={v.id}>
                {nameOf(v)}
              </option>
            ))}
          </select>
        </label>
      )}
      {view.meta ? <IndicatorTable key={view.id} meta={view.meta} year={view.year} /> : <LayerTable key={view.id} view={view} />}
    </dialog>
  )
}

interface Column {
  key: string
  label: string
  /** A la derecha y sin partir. */
  numeric?: boolean
  sort?: 'asc' | 'desc'
  onSort: () => void
}
type Cells = { key: string; cells: (FieldValue | null)[] }[]

/** Tabla ordenable; la primera celda de cada fila es su encabezado. */
function Grid({ caption, columns, rows, children }: { caption: string; columns: Column[]; rows: Cells; children?: ReactNode }) {
  const { t } = useTranslation()
  const className = ({ numeric }: Column, value: FieldValue | null) =>
    [numeric && 'table__numeric', !value && 'table__nodata'].filter(Boolean).join(' ') || undefined
  return (
    <>
      <table className="table__grid">
        <caption id="table-caption" className="table__caption">
          {caption}
        </caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className={`table__th${c.numeric ? ' table__numeric' : ''}`} aria-sort={c.sort && ARIA_SORT[c.sort]}>
                <button type="button" className="table__sort" onClick={c.onSort}>
                  {c.label}
                  <svg className="table__arrow" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <path
                      d={!c.sort ? 'M8 9l4-4 4 4M8 15l4 4 4-4' : c.sort === 'asc' ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, cells: [head, ...cells] }) => (
            <tr key={key}>
              <th scope="row" lang={head?.lang}>
                {head?.text ?? t('values.noData')}
              </th>
              {cells.map((value, i) => (
                <td key={columns[i + 1].key} className={className(columns[i + 1], value)} lang={value?.lang}>
                  {value?.text ?? t('values.noData')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {children}
    </>
  )
}

function Status({ failed, error }: { failed: boolean; error?: string }) {
  const { t } = useTranslation()
  return (
    <p className="table__status" role={failed ? 'alert' : 'status'}>
      {failed ? (error ?? t('table.error')) : t('table.loading')}
    </p>
  )
}

function IndicatorTable({ meta, year: fixedYear }: { meta: IndicatorMeta; year?: number }) {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const mainYear = useAppStore((s) => s.year) ?? meta.latestYear
  const year = fixedYear ?? mainYear
  const [sort, setSort] = useState<Sort>({ key: 'value', dir: meta.order })
  const [loaded, setLoaded] = useState<{ data: IndicatorData; countries: Country[] } | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    Promise.all([loadIndicator(meta), loadCountries()]).then(
      ([data, countries]) => setLoaded({ data, countries }),
      () => setFailed(true),
    )
  }, [meta])

  const rows = useMemo(
    () => (loaded ? tableRows(loaded.countries, valuesForYear(loaded.data, year), language, sort) : []),
    [loaded, year, language, sort],
  )
  const format = valueFormat(language, meta.decimals)
  const column = (key: SortKey): Column => ({
    key,
    label: t(`table.${key}`),
    numeric: key === 'value',
    sort: sort.key === key ? sort.dir : undefined,
    onSort: () =>
      setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'value' ? meta.order : 'asc' })),
  })

  return (
    <Grid
      caption={t('table.caption', { name: meta.name[language], year, unit: meta.unit[language] })}
      columns={[column('country'), column('value')]}
      rows={rows.map((r) => ({ key: r.a3, cells: [{ text: r.name }, r.value === null ? null : { text: format.format(r.value) }] }))}
    >
      {!loaded && <Status failed={failed} />}
    </Grid>
  )
}

const NONE: GeoJSON.Feature[] = []

/** Elementos de una capa, con las columnas de sus `fields`: el título primero. De los flujos, los que se ven en el mapa, con sus países. */
function LayerTable({ view: { id, name, layer, variant, year } }: { view: Extract<TableView, { layer: object }> }) {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const [loaded, setLoaded] = useState<GeoJSON.Feature[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [sort, setSort] = useState<FeatureSort | null>(null)
  const { data } = layer
  const country = useAppStore((s) => s.selectedCountry)
  // Una capa en vivo enseña lo mismo que el mapa y se refresca con él; sin mapa (sin WebGL) la pide la tabla.
  const fromMap = useOverlayStore((s) => data.type === 'live' && !!s.live)
  const shown = useOverlayStore((s) => s.live?.[id]?.features)
  const hidden = useOverlayStore((s) => s.failed.includes(id))
  const features = fromMap ? shown : loaded
  const failed = fromMap ? hidden : loadFailed
  const url = fromMap ? undefined : variant?.url

  useEffect(() => {
    if (data.type !== 'geojson' && data.type !== 'flows' && !url) return
    let live = true
    const request: Promise<GeoJSON.FeatureCollection> = data.type === 'geojson'
      ? loadData<GeoJSON.FeatureCollection>(data.file)
      : data.type === 'flows'
      ? loadFlows(data.file).then((flows) => flows(country))
      : fetch(url!).then((r) => (r.ok ? (r.json() as Promise<GeoJSON.FeatureCollection>) : Promise.reject(new Error(`HTTP ${r.status}`))))
    request.then(
      (collection) => {
        if (!live) return
        if (Array.isArray(collection?.features)) setLoaded(collection.features)
        else setLoadFailed(true)
      },
      () => live && setLoadFailed(true),
    )
    return () => {
      live = false
    }
  }, [data, url, country])

  const flows = data.type === 'flows'
  const fields = useMemo(() => {
    const ends = (['origin', 'destination'] as const).map((property): LayerField => {
      const label = t(`layers.${property}`)
      return { property, label: { es: label, en: label }, format: 'text' }
    })
    return [...(flows ? ends : []), ...[...layer.fields].sort((a, b) => Number(!!b.title) - Number(!!a.title))]
  }, [layer, flows, t])
  const named = useMemo(() => {
    if (!flows || !features) return features ?? NONE
    const region = regionNames(language)
    return features.map(({ properties: p }) => ({ properties: { ...p, origin: region(p?.origin), destination: region(p?.destination) } }))
  }, [features, flows, language])
  const rows = useMemo(() => featureRows(named, fields, language, t, sort), [named, fields, language, t, sort])
  const caption = [
    name[language],
    variant?.name[language],
    year !== undefined && t('layers.dataFrom', { year: yearFormat(language)(year) }),
    flows && flowScope(country, t),
  ]
    .filter(Boolean)
    .join(' · ')

  if (data.type === 'pmtiles')
    return (
      <>
        <h2 id="table-caption" className="table__caption">
          {caption}
        </h2>
        <p className="table__status">{t('table.tiles')}</p>
      </>
    )
  return (
    <Grid
      caption={caption}
      columns={fields.map((field) => ({
        key: field.label.es,
        label: field.label[language],
        numeric: field.format === 'number' || field.format === 'year',
        sort: sort?.field === field ? sort.dir : undefined,
        onSort: () =>
          setSort((s) => ({ field, dir: s?.field === field ? (s.dir === 'asc' ? 'desc' : 'asc') : field.format === 'text' ? 'asc' : 'desc' })),
      }))}
      rows={rows.map((cells, i) => ({ key: String(i), cells }))}
    >
      {!features ? <Status failed={failed} error={fromMap ? t('layers.unavailable') : undefined} /> : !features.length && <p className="table__status">{t('table.empty')}</p>}
    </Grid>
  )
}
