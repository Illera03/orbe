import { useEffect, useRef, useState } from 'react'
import type * as maplibregl from 'maplibre-gl'
import { useTranslation } from 'react-i18next'
import { loadCatalog, loadData, loadIndicator } from '../../state/data'
import { applyTheme, mapColors, MAP_STYLE_URL, themes } from '../../theme'
import { COUNTRY_ID_PROPERTY, FILL_LAYER, NODATA_LAYER, onMapSurface, SELECTED_STATE, SOURCE, stripes } from '../choropleth'
import { colorScaleFor, valuesForYear } from '../colorScale'
import { createMap } from '../createMap'
import { animateProjection, cameraMs, globeStyle, type Bbox } from '../globe'
import { greatCircleArc } from '../greatCircle'
import { lazyPmtilesTiles, preloadPmtiles } from '../pmtiles'
import { spinGlobe } from '../spin'
import { ARCS } from './cities'
import { fullScreen, panel } from './pocStyle'

const THEME = 'dark'
const EXTRUSION = 'poc-extrusion'
const ICON = 'poc-triangle'
const INDICATORS = ['pib', 'poblacion'] as const
/** Qué hay bajo las tapas, que en globo se hunden a trozos si miden pocos km: nada, un suelo común o la coropleta plana. */
const BASES = ['none', 'floor', 'fill'] as const
type Base = (typeof BASES)[number]
const FLOOR_M = 20_000
/** Con la luz de serie (0,5) la tapa se oscurece hacia el limbo y no casa con la coropleta plana de debajo. */
const LIGHT = { none: 0.5, floor: 0.5, fill: 0.2 }
type Indicator = '' | (typeof INDICATORS)[number]
/** Capas nativas de la prueba, por su control. */
const NATIVE = { lines: 'poc-lines', circles: 'poc-circles', points: 'poc-points' } as const
type Native = keyof typeof NATIVE

const collection = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features })
const feature = (geometry: GeoJSON.Geometry, properties = {}): GeoJSON.Feature => ({ type: 'Feature', geometry, properties })

/** `n` puntos repartidos por igual en la esfera (espiral de Fibonacci): hay siempre los mismos delante y detrás. */
const spherePoints = (n: number) =>
  Array.from({ length: n }, (_, i) => [((i * 137.508) % 360) - 180, (Math.asin(1 - (2 * i + 1) / n) * 180) / Math.PI])

/** Triángulo del color dado, en RGBA. */
function triangle(hex: string, size = 24) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) if (Math.abs(x - size / 2) <= y / 2) data.set([...rgb, 255], (y * size + x) * 4)
  return { width: size, height: size, data }
}

async function addPocLayers(map: maplibregl.Map) {
  const [countries, population] = await Promise.all([
    loadData<{ a3: string; bbox: Bbox }[]>('geo/countries.json'),
    loadIndicator({ file: 'indicators/poblacion.json' }),
  ])
  const people = valuesForYear(population, 2024)
  const [orange, blue, , , , , pink] = themes[THEME].data.categorical
  const add = (id: string, data: GeoJSON.FeatureCollection) => map.addSource(id, { type: 'geojson', data })
  add(NATIVE.circles, collection(countries.flatMap(({ a3, bbox: [w, s, e, n] }) => {
    const pop = people.get(a3)
    const lon = (w + (w > e ? e + 360 : e)) / 2
    // Área proporcional: 40 px de radio para 1 400 millones.
    return pop ? [feature({ type: 'Point', coordinates: [lon, (s + n) / 2] }, { r: 40 * Math.sqrt(pop / 1.4e9) })] : []
  })))
  add(NATIVE.points, collection(spherePoints(300).map((coordinates) => feature({ type: 'Point', coordinates }))))
  add(NATIVE.lines, collection(ARCS.map(([a, b]) =>
    feature({ type: 'LineString', coordinates: greatCircleArc([a.lon, a.lat], [b.lon, b.lat]).map(([x, y]) => [x, y]) }))))
  map.addImage(map.getPaintProperty(NODATA_LAYER, 'fill-pattern') as string, stripes(THEME), { pixelRatio: 2 })
  map.addImage(ICON, triangle(pink), { pixelRatio: 2 })
  // Sobre las líneas y bajo las etiquetas de lugares.
  const layers = map.getStyle().layers
  const before = layers.slice(layers.findIndex((l) => l.id === 'countries-selected')).find((l) => l.type === 'symbol')?.id
  const none = { visibility: 'none' } as const
  map.addLayer({
    id: EXTRUSION,
    type: 'fill-extrusion',
    source: SOURCE.source,
    'source-layer': SOURCE.sourceLayer,
    layout: none,
    paint: {
      'fill-extrusion-color': ['coalesce', ['feature-state', 'color'], mapColors(THEME).noDataStripe],
      'fill-extrusion-height': ['coalesce', ['feature-state', 'height'], 0],
    },
  }, before)
  map.addLayer({ id: NATIVE.lines, type: 'line', source: NATIVE.lines, layout: none, paint: { 'line-color': blue, 'line-width': 2 } }, before)
  map.addLayer({
    id: NATIVE.circles,
    type: 'circle',
    source: NATIVE.circles,
    layout: none,
    paint: { 'circle-radius': ['get', 'r'], 'circle-color': orange, 'circle-opacity': 0.7, 'circle-stroke-width': 1, 'circle-stroke-color': mapColors(THEME).land },
  }, before)
  map.addLayer({
    id: NATIVE.points,
    type: 'symbol',
    source: NATIVE.points,
    layout: { ...none, 'icon-image': ICON, 'icon-allow-overlap': true },
  }, before)
}

/** Prueba de riesgo de M4 (#145): extrusión y capas nativas de MapLibre sobre el globo, sin deck.gl. */
export function ExtrusionPoc() {
  const { t } = useTranslation()
  const container = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<maplibregl.Map | null>(null)
  const [flat, setFlat] = useState(false)
  const [spin, setSpin] = useState(false)
  const [extruded, setExtruded] = useState(true)
  const [indicator, setIndicator] = useState<Indicator>('pib')
  const [base, setBase] = useState<Base>('none')
  const [maxKm, setMaxKm] = useState(1500)
  const [native, setNative] = useState<Record<Native, boolean>>({ lines: false, circles: false, points: false })
  const [selected, setSelected] = useState<string | null>(null)
  const [fps, setFps] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    applyTheme(THEME)
    const countriesUrl = preloadPmtiles('data/geo/countries.pmtiles')
    const provincesTiles = lazyPmtilesTiles('data/geo/provinces.pmtiles')
    const m = createMap(container.current!, null)
    let removed = false
    m.setStyle(MAP_STYLE_URL[THEME], { transformStyle: (_prev, next) => globeStyle(next, THEME, countriesUrl, provincesTiles, 'globe', 'es') })
    m.once('style.load', () => {
      addPocLayers(m).then(
        () => {
          if (removed) return
          // Para los guiones de medida y para mirar el mapa desde la consola.
          Object.assign(window, { pocMap: m })
          setMap(m)
        },
        (error: unknown) => {
          if (removed) return
          console.error(error)
          setFailed(true)
        },
      )
    })
    return () => {
      removed = true
      m.remove()
    }
  }, [])

  useEffect(() => (map ? animateProjection(map, flat ? 'mercator' : 'globe', cameraMs(), () => {}) : undefined), [map, flat])
  useEffect(() => (map && spin ? spinGlobe(map, setFps) : undefined), [map, spin])

  useEffect(() => {
    if (!map) return
    map.setLayoutProperty(EXTRUSION, 'visibility', extruded ? 'visible' : 'none')
    map.setLayoutProperty(FILL_LAYER, 'visibility', extruded && base !== 'fill' ? 'none' : 'visible')
    map.setLayoutProperty(NODATA_LAYER, 'visibility', extruded && base === 'fill' ? 'visible' : 'none')
    map.setLight({ intensity: LIGHT[base] })
    for (const id of Object.keys(NATIVE) as Native[]) map.setLayoutProperty(NATIVE[id], 'visibility', native[id] ? 'visible' : 'none')
  }, [map, extruded, base, native])

  useEffect(() => {
    if (!map) return
    let stale = false
    const paint = async () => {
      const meta = (await loadCatalog()).indicators.find((i) => i.id === indicator)
      const data = meta && (await loadIndicator(meta))
      if (stale) return
      map.removeFeatureState(SOURCE)
      const floor = base === 'floor' ? FLOOR_M : 0
      map.setPaintProperty(EXTRUSION, 'fill-extrusion-height', ['coalesce', ['feature-state', 'height'], floor])
      if (!meta || !data) return
      const values = valuesForYear(data, meta.latestYear)
      const scale = colorScaleFor(meta, data)
      // Con la coropleta debajo, los países sin dato (y la Antártida) no se extruyen: se quedan planos, con su rayado.
      map.setFilter(EXTRUSION, base === 'fill' ? ['in', ['get', COUNTRY_ID_PROPERTY], ['literal', [...values.keys()]]] : null)
      const top = Math.max(...values.values())
      // Altura lineal desde cero: el país mayor mide `maxKm` y los demás, su proporción exacta.
      for (const [id, v] of values) map.setFeatureState({ ...SOURCE, id }, { color: scale.color(v), height: (v / top) * maxKm * 1000 + floor })
    }
    paint().catch((error: unknown) => {
      console.error(error)
      setFailed(true)
    })
    return () => {
      stale = true
    }
  }, [map, indicator, maxKm, base])

  useEffect(() => {
    if (!map) return
    const onClick = (e: maplibregl.MapMouseEvent) => {
      // Un país elevado puede asomar fuera del disco: ahí solo vale lo que diga la extrusión.
      const at = (layer: string) => map.queryRenderedFeatures(e.point, { layers: [layer] })[0]
      const hit = (extruded && at(EXTRUSION)) || ((!extruded || base === 'fill') && onMapSurface(map, e.point) ? at(FILL_LAYER) : undefined)
      setSelected(hit ? String(hit.id) : null)
    }
    map.on('click', onClick)
    return () => void map.off('click', onClick)
  }, [map, extruded, base])

  useEffect(() => {
    if (!map || !selected) return
    map.setFeatureState({ ...SOURCE, id: selected }, { [SELECTED_STATE]: true })
    return () => {
      if (map.style) map.removeFeatureState({ ...SOURCE, id: selected }, SELECTED_STATE)
    }
  }, [map, selected])

  const check = (label: string, checked: boolean, onChange: (on: boolean) => void) => (
    <label key={label}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  )
  return (
    <>
      <div ref={container} style={fullScreen} />
      <div style={{ ...panel, right: 12, flexWrap: 'wrap', width: 'fit-content' }}>
        <span>{t('poc.extrusion.title')}</span>
        {check(t('poc.extrusion.projection'), flat, setFlat)}
        {check(t('poc.extrusion.spin'), spin, setSpin)}
        {check(t('poc.extrusion.height'), extruded, setExtruded)}
        <label>
          {t('poc.extrusion.indicator')}{' '}
          <select value={indicator} onChange={(e) => setIndicator(e.target.value as Indicator)}>
            <option value="">{t('poc.extrusion.none')}</option>
            {INDICATORS.map((id) => <option key={id} value={id}>{t(`poc.extrusion.${id}`)}</option>)}
          </select>
        </label>
        <label>
          {t('poc.extrusion.base')}{' '}
          <select value={base} onChange={(e) => setBase(e.target.value as Base)}>
            {BASES.map((id) => <option key={id} value={id}>{t(`poc.extrusion.bases.${id}`)}</option>)}
          </select>
        </label>
        <label>
          {t('poc.extrusion.max', { km: maxKm })}{' '}
          <input type="range" min={500} max={3000} step={500} value={maxKm} onChange={(e) => setMaxKm(Number(e.target.value))} />
        </label>
        {(Object.keys(NATIVE) as Native[]).map((id) =>
          check(t(`poc.extrusion.${id}`), native[id], (on) => setNative((s) => ({ ...s, [id]: on }))))}
        {selected && <span role="status">{t('poc.extrusion.selected', { id: selected })}</span>}
        {spin && <span aria-live="off">{fps === null ? '…' : t('poc.fps', { fps })}</span>}
        {failed && <span role="alert">{t('poc.extrusion.error')}</span>}
      </div>
    </>
  )
}
