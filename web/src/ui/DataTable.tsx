import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
// colorScale arrastra d3-scale: este módulo solo se carga con import() al abrir la tabla.
import { valuesForYear } from '../map/colorScale'
import { loadFlows } from '../map/flows'
import { getActiveMap } from '../map/globe'
import { overlaySource, useOverlayStore, type OverlayFeature } from '../map/overlays'
import { retrySources, sourceFailed } from '../map/pmtiles'
import { loadData, loadIndicator, type IndicatorData, type IndicatorMeta, type Layer } from '../state/data'
import { useAppStore, type Language } from '../state/store'
import { loadCountries, type Country } from './countryIndex'
import { flowScope, yearFormat, type FieldValue, type Properties } from './fields'
import { focusFallback } from './LoadError'
import { featureRows, layerFields, nameFlows, tableRows, valueFormat, type FeatureSort, type Sort, type SortKey, type TableView } from './table'
import { MAX_VISIBLE, sizeField, visibleFeatures } from './visibleFeatures'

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
  /** Lo elegido en una fila: su ficha se abre al terminar de cerrar, o el foco volvería al botón de la tabla. */
  const picked = useRef<OverlayFeature | null>(null)
  const onPick = (feature: OverlayFeature) => {
    picked.current = feature
    dialog.current?.close()
  }
  const handleClose = () => {
    onClose()
    if (picked.current) useOverlayStore.setState({ selected: picked.current })
  }
  const view = views.find((v) => v.id === chosen) ?? views[0]
  const nameOf = (v: TableView) => ('name' in v ? v.name : v.meta.name)[language]

  useEffect(() => {
    const d = dialog.current
    if (d && !d.open) d.showModal()
    // Si se quita sin que el usuario la cierre, el botón que la abrió está desactivado y no puede recibir el foco.
    return () => {
      if (picked.current) return // Del foco se encarga la ficha: este fotograma puede llegar cuando ya se ha cerrado.
      requestAnimationFrame(() => {
        if (!document.activeElement || document.activeElement === document.body) focusFallback()
      })
    }
  }, [])

  return (
    <dialog ref={dialog} className="table panel" aria-labelledby="table-caption" onClose={handleClose}>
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
      {view.meta ? <IndicatorTable key={view.id} meta={view.meta} year={view.year} /> : <LayerTable key={view.id} view={view} onPick={onPick} />}
    </dialog>
  )
}

interface Column {
  key: string
  label: string
  /** A la derecha y sin partir. */
  numeric?: boolean
  /** Sin valor, vacía: no es que falte el dato (una ciudad que no es capital). */
  optional?: boolean
  sort?: 'asc' | 'desc'
  onSort: () => void
}
type Cells = { key: string; cells: (FieldValue | null)[]; onOpen?: () => void }[]

/** Tabla ordenable; la primera celda de cada fila es su encabezado. */
function Grid({ caption, columns, rows, intro, children }: { caption: string; columns: Column[]; rows: Cells; intro?: string | null; children?: ReactNode }) {
  const { t } = useTranslation()
  const className = ({ numeric }: Column, value: FieldValue | null) =>
    [numeric && 'table__numeric', !value && 'table__nodata'].filter(Boolean).join(' ') || undefined
  return (
    <>
      <table className="table__grid">
        <caption className="table__caption">
          <span id="table-caption">{caption}</span>
          {intro && <span className="table__intro">{intro}</span>}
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
          {rows.map(({ key, cells: [head, ...cells], onOpen }) => (
            <tr key={key}>
              <th scope="row" lang={head?.lang}>
                {onOpen ? (
                  <button type="button" className="table__open" onClick={onOpen}>
                    {head?.text}
                  </button>
                ) : (
                  (head?.text ?? t('values.noData'))
                )}
              </th>
              {cells.map((value, i) => (
                <td key={columns[i + 1].key} className={className(columns[i + 1], value)} lang={value?.lang}>
                  {value?.text ?? (columns[i + 1].optional ? null : t('values.noData'))}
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

type Row = { properties: Properties | null }
const NONE: Row[] = []

/**
 * De una capa PMTiles, lo que enseña el mapa al abrir la tabla. Espera a que tenga todas sus teselas y ya no cambia: con el
 * globo girando, las filas se moverían bajo el foco. Si habían fallado, abrirla las vuelve a pedir.
 */
function useVisibleFeatures(layer: Layer, language: Language): { features: Row[] | null; total: number; failed: boolean } {
  const [state, setState] = useState<{ features: Row[] | null; total: number; failed: boolean }>({ features: null, total: 0, failed: false })
  useEffect(() => {
    const map = getActiveMap()
    const { data } = layer
    if (data.type !== 'pmtiles' || !map) return
    const source = overlaySource(layer.id)
    const update = () => {
      if (sourceFailed(map, source, data.sourceLayer)) return setState({ features: null, total: 0, failed: true })
      if (!map.getSource(source) || !map.isSourceLoaded(source)) return
      const all = visibleFeatures(map, layer, language)
      if (!all) return
      stop()
      setState({ features: all.slice(0, MAX_VISIBLE).map((properties) => ({ properties })), total: all.length, failed: false })
    }
    // Con el globo girando no llega `idle`.
    const onSource = (e: { type: string; sourceId?: string }) => {
      if (e.sourceId === source) update()
    }
    const stop = () => {
      map.off('idle', update)
      map.off('sourcedata', onSource)
      map.off('error', onSource)
    }
    map.on('idle', update)
    map.on('sourcedata', onSource)
    map.on('error', onSource)
    if (sourceFailed(map, source, data.sourceLayer)) retrySources(map)
    update()
    return stop
  }, [layer, language])
  return state
}

/** Elementos de una capa, con las columnas de sus `fields`: el título primero. De los flujos, los que se ven en el mapa, con sus países. */
function LayerTable({ view, onPick }: { view: Extract<TableView, { layer: object }>; onPick: (feature: OverlayFeature) => void }) {
  const { id, name, layer, variant, year } = view
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const [loaded, setLoaded] = useState<GeoJSON.Feature[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [sort, setSort] = useState<FeatureSort | null>(() => {
    const field = layer.data.type === 'pmtiles' && sizeField(layer)
    return field ? { field, dir: 'desc' } : null
  })
  const { data } = layer
  const country = useAppStore((s) => s.selectedCountry)
  // Una capa en vivo enseña lo mismo que el mapa y se refresca con él; sin mapa (sin WebGL) la pide la tabla.
  const fromMap = useOverlayStore((s) => data.type === 'live' && !!s.live)
  const shown = useOverlayStore((s) => s.live?.[id]?.features)
  const hidden = useOverlayStore((s) => s.failed.includes(id))
  const tiles = useVisibleFeatures(layer, language)
  const features = data.type === 'pmtiles' ? tiles.features : fromMap ? shown : loaded
  const failed = fromMap ? hidden : loadFailed || tiles.failed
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
  const fields = useMemo(() => layerFields(layer, t), [layer, t])
  const named = useMemo(() => (flows ? nameFlows(features ?? NONE, language) : (features ?? NONE)), [features, flows, language])
  const rows = useMemo(() => featureRows(named, fields, language, t, sort), [named, fields, language, t, sort])
  const caption = [
    name[language],
    variant?.name[language],
    year !== undefined && t('layers.dataFrom', { year: yearFormat(language)(year) }),
    flows && flowScope(country, features?.length === 0, t),
  ]
    .filter(Boolean)
    .join(' · ')

  const tilesNote = tiles.total > MAX_VISIBLE ? t('table.visibleTop', { count: MAX_VISIBLE, field: sizeField(layer)?.label[language] }) : t('table.visible', { count: tiles.total })
  if (data.type === 'pmtiles' && !getActiveMap())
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
        optional: data.type === 'pmtiles' && field.format === 'text',
        sort: sort?.field === field ? sort.dir : undefined,
        onSort: () =>
          setSort((s) => ({ field, dir: s?.field === field ? (s.dir === 'asc' ? 'desc' : 'asc') : field.format === 'text' ? 'asc' : 'desc' })),
      }))}
      rows={rows.map(({ cells, properties }, i) => ({
        key: String(i),
        cells,
        ...(data.type === 'pmtiles' && { onOpen: () => onPick({ layer: id, properties }) }),
      }))}
      intro={tiles.features && tilesNote}
    >
      {!features ? <Status failed={failed} error={fromMap ? t('layers.unavailable') : undefined} /> : !features.length && !flows && <p className="table__status">{t('table.empty')}</p>}
    </Grid>
  )
}
