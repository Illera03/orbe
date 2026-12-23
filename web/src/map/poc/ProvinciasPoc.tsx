import { useEffect, useRef, useState } from 'react'
import type { ErrorEvent, Map } from 'maplibre-gl'
import { useTranslation } from 'react-i18next'
import { themes } from '../../theme'
import { createMap } from '../createMap'
import { preloadPmtiles } from '../pmtiles'
import { fullScreen } from './pocStyle'
import { textos } from './provinciasTextos'

const VARIANTS = ['provincias-poligonos', 'provincias-lineas'] as const
const RANGES = ['normal', 'broken'] as const
const ZONES = { ESP: [-3.7, 40.2, 5], FRA: [2.5, 46.7, 5], SVN: [14.9, 46.1, 7.5], PHL: [122.5, 12, 5] } as const
type Zone = keyof typeof ZONES
type Config = { file: (typeof VARIANTS)[number]; ranges: (typeof RANGES)[number]; zone: Zone }

interface Result {
  header?: number
  firstTile?: number
  allTiles?: number
  kb?: number
  requests?: number
  whole?: boolean
  error?: string
}

// Medida en curso. `fetch` se envuelve una vez para toda la página: sin caché del navegador, detecta la descarga
// entera (una petición sin `Range`) y, al forzar el fallo, quita el `Range` para que el servidor conteste con todo.
const run = { id: 0, broken: false, whole: false }
const realFetch = window.fetch.bind(window)
window.fetch = (input, init) => {
  if (!String(input).includes('.pmtiles')) return realFetch(input, init)
  const headers = new Headers(init?.headers)
  if (!headers.has('range')) run.whole = true
  if (run.broken) headers.delete('range')
  return realFetch(input, { ...init, headers, cache: 'no-store' })
}

function transfer(): Pick<Result, 'kb' | 'requests'> {
  const entries = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter((e) =>
    e.name.includes('.pmtiles'),
  )
  return { kb: Math.round(entries.reduce((sum, e) => sum + e.transferSize, 0) / 1024), requests: entries.length }
}

/** Quita la capa, la vuelve a pedir desde cero y cuenta los ms desde que se pide. Devuelve cómo anularla. */
function measure(map: Map, { file, ranges }: Config, report: (r: Result) => void): () => void {
  for (const id of ['provinces', 'borders']) if (map.getLayer(id)) map.removeLayer(id)
  if (map.getSource('provinces')) map.removeSource('provinces')
  performance.clearResourceTimings()
  Object.assign(run, { id: run.id + 1, broken: ranges === 'broken', whole: false })

  const start = performance.now()
  const result: Result = {}
  const ms = () => Math.round(performance.now() - start)
  const onData = (e: { sourceId?: string; sourceDataType?: string }) => {
    if (e.sourceId !== 'provinces' || e.sourceDataType !== 'metadata' || result.header) return
    result.header = ms()
    report({ ...result })
  }
  const onRender = () => {
    if (result.firstTile || !map.queryRenderedFeatures({ layers: ['provinces'] }).length) return
    result.firstTile = ms()
    report({ ...result })
  }
  const onIdle = () => {
    if (!result.firstTile) return
    stop()
    const allTiles = ms()
    // Los tiempos de red se anotan justo después de que termine la respuesta.
    setTimeout(() => report({ ...result, allTiles, whole: run.whole, ...transfer() }), 100)
  }
  const onError = (e: ErrorEvent & { sourceId?: string }) => {
    if (e.sourceId === 'provinces') report({ ...result, error: e.error.message })
  }
  const stop = () => {
    map.off('sourcedata', onData)
    map.off('render', onRender)
    map.off('idle', onIdle)
    map.off('error', onError)
  }
  map.on('sourcedata', onData)
  map.on('render', onRender)
  map.on('idle', onIdle)
  map.on('error', onError)

  // El fragmento no viaja al servidor: solo evita reutilizar la cabecera que la medida anterior dejó en memoria.
  map.addSource('provinces', { type: 'vector', url: preloadPmtiles(`data/poc/${file}.pmtiles#${run.id}`) })
  const colors = themes.dark.map
  const beforeId = map.getStyle().layers.find((l) => l.type === 'symbol')?.id
  map.addLayer({
    id: 'provinces', type: 'line', source: 'provinces', 'source-layer': 'provinces',
    paint: { 'line-color': colors.labelMinor, 'line-width': 1 },
  }, beforeId)
  map.addLayer({
    id: 'borders', type: 'line', source: 'provinces', 'source-layer': 'borders',
    paint: { 'line-color': colors.countrySelected, 'line-width': 1.6 },
  }, beforeId)
  return stop
}

const initial = (): Config => {
  const q = new URLSearchParams(location.search)
  return {
    file: VARIANTS.find((v) => v === q.get('fichero')) ?? VARIANTS[0],
    ranges: q.get('rangos') === 'no' ? 'broken' : 'normal',
    zone: (Object.keys(ZONES) as Zone[]).find((z) => z === q.get('zona')) ?? 'ESP',
  }
}

export function ProvinciasPoc() {
  const { i18n } = useTranslation()
  const lang = i18n.resolvedLanguage === 'en' ? 'en' : 'es'
  const t = (key: keyof typeof textos.es, values?: Record<string, string | number>) =>
    textos[lang][key].replace(/\{\{(\w+)\}\}/g, (_, k) => String(values?.[k]))
  const container = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<Map>()
  const [config, setConfig] = useState(initial)
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<Result>({})

  useEffect(() => {
    const m = createMap(container.current!)
    const [lng, lat, zoom] = ZONES[initial().zone]
    m.jumpTo({ center: [lng, lat], zoom: Number(new URLSearchParams(location.search).get('zoom')) || zoom })
    // Con el mapa base ya pintado, como en la app: las provincias se piden al acercarse, no al arrancar.
    m.once('idle', () => setMap(m))
    return () => m.remove()
  }, [])

  useEffect(() => {
    if (!map) return
    let live = true
    const stop = measure(map, config, (r) => live && setResult(r))
    return () => {
      live = false
      stop()
    }
  }, [map, config, attempt])

  // Bloqueado mientras mide: una descarga entera a medias competiría con la siguiente medida.
  const busy = !map || (result.allTiles === undefined && !result.error)
  const change = (next: Partial<Config>) => {
    setResult({})
    setConfig({ ...config, ...next })
    if (next.zone && map) {
      const [lng, lat, zoom] = ZONES[next.zone]
      map.jumpTo({ center: [lng, lat], zoom })
    }
  }
  const choice = <K extends keyof Config>(key: K, options: readonly Config[K][]) => (
    <label style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--space-2)' }}>
      {t(key)}
      <select style={control} name={key} disabled={busy} value={config[key]}
        onChange={(e) => change({ [key]: e.target.value } as Partial<Config>)}>
        {options.map((o) => <option key={o} value={o}>{t(o)}</option>)}
      </select>
    </label>
  )
  const n = new Intl.NumberFormat(lang)
  const ms = (value?: number) => (value === undefined ? '–' : t('ms', { n: n.format(value) }))
  const status = result.error ? t('error', { message: result.error }) : !map ? t('loadingMap') : result.allTiles ? '' : t('measuring')

  return (
    <>
      <div ref={container} style={fullScreen} />
      <main style={box}>
        <h1 style={{ font: 'inherit', fontWeight: 'var(--font-weight-strong)', margin: 0 }}>{t('title')}</h1>
        {choice('file', VARIANTS)}
        {choice('ranges', RANGES)}
        {choice('zone', Object.keys(ZONES) as Zone[])}
        <button style={control} type="button" disabled={busy}
          onClick={() => { setResult({}); setAttempt(attempt + 1) }}>{t('again')}</button>
        <dl data-result={JSON.stringify({ ...config, ...result })} style={list}>
          <dt>{t('header')}</dt><dd style={value}>{ms(result.header)}</dd>
          <dt>{t('firstTile')}</dt><dd style={{ ...value, fontSize: 'var(--font-size-lg)' }}>{ms(result.firstTile)}</dd>
          <dt>{t('allTiles')}</dt><dd style={value}>{ms(result.allTiles)}</dd>
          <dt>{t('transferred')}</dt>
          <dd style={value}>{result.kb === undefined ? '–' : t('kb', { n: n.format(result.kb), requests: result.requests! })}</dd>
          <dt>{t('mode')}</dt><dd style={value}>{result.whole === undefined ? '–' : t(result.whole ? 'whole' : 'byRanges')}</dd>
        </dl>
        <p role="status" style={{ margin: 0, minHeight: '1.5em' }}>{status}</p>
        <small>{t('source')}</small>
      </main>
    </>
  )
}

const box = {
  position: 'fixed', top: 'var(--space-2)', left: 'var(--space-2)', width: 'min(20rem, calc(100vw - 1rem))',
  boxSizing: 'border-box', display: 'grid', gap: 'var(--space-2)', padding: 'var(--space-3)',
  borderRadius: 'var(--radius-md)', background: 'var(--color-panel-bg)', color: 'var(--color-text)',
  font: 'var(--font-size-md)/var(--font-line-base) var(--font-sans)',
} as const
const control = { font: 'inherit', minHeight: 'var(--size-control-touch)' } as const
const list = { display: 'grid', gridTemplateColumns: 'auto 1fr', gap: 'var(--space-1) var(--space-3)', margin: 0 } as const
const value = { margin: 0, textAlign: 'right', fontWeight: 'var(--font-weight-strong)' } as const
