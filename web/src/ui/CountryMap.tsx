import { useEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { loadCountryMap, type CountryMapData } from '../state/data'
import { useAppStore } from '../state/store'
import { LazyBoundary, lazyChunk } from './LoadError'

const MapCanvas = lazyChunk(async () => ({ default: (await import('./PlotCanvas')).MapCanvas }))

/** `none`: el país no tiene fichero. */
export type LoadedMap = CountryMapData | 'pending' | 'failed' | 'none'

/** Pide el mapa de `a3`; tras cancelar (otro país, ficha cerrada) ya no avisa, llegue cuando llegue. */
export function requestCountryMap(a3: string, done: (data: Exclude<LoadedMap, 'pending'>) => void): () => void {
  let live = true
  loadCountryMap(a3).then(
    (data) => live && done(data ?? 'none'),
    () => live && done('failed'),
  )
  return () => {
    live = false
  }
}

/** Mapa del país de la ficha, que se descarga cuando `ref` está a punto de verse. */
export function useCountryMap(a3: string): { data: LoadedMap; ref: RefObject<HTMLElement | null> } {
  const loadAttempt = useAppStore((s) => s.loadAttempt)
  const reportLoadError = useAppStore((s) => s.reportLoadError)
  const resolveLoadError = useAppStore((s) => s.resolveLoadError)
  const ref = useRef<HTMLElement>(null)
  const [near, setNear] = useState(false)
  const [loaded, setLoaded] = useState<{ a3: string; data: LoadedMap } | null>(null)

  useEffect(() => {
    if (near || !ref.current) return
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && setNear(true), {
      root: ref.current.closest('.country__body'),
      rootMargin: '300px 0px',
    })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [near, a3])

  useEffect(() => {
    if (!near) return
    return requestCountryMap(a3, (data) => {
      setLoaded({ a3, data })
      if (data === 'failed') reportLoadError('countryMap')
      else resolveLoadError('countryMap')
    })
  }, [near, a3, loadAttempt, reportLoadError, resolveLoadError])

  // El aviso es del país que falló: se va con él.
  useEffect(() => () => resolveLoadError('countryMap'), [a3, resolveLoadError])

  return { data: loaded?.a3 === a3 ? loaded.data : 'pending', ref }
}

/** Mapa interior (INT-21): provincias y ciudades principales, con las dos listas en texto. */
export function CountryMap({ name, data, sectionRef }: { name: string; data: LoadedMap; sectionRef: RefObject<HTMLElement | null> }) {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const [province, setProvince] = useState<string | null>(null)
  if (data === 'none') return null

  const map = typeof data === 'string' ? null : data.map
  const cities = map?.cities ?? []
  const provinces = map?.provinces.features.flatMap((p) => p.properties.name?.[language] ?? []) ?? []
  const omitted = map?.omitted?.map((p) => p[language]) ?? []
  const list = new Intl.ListFormat(language)
  const parts = [t(provinces.length > 1 ? 'country.map.divisions' : 'country.map.outline'), ...(cities.length ? [t('country.map.mainCities')] : [])]
  return (
    <section ref={sectionRef} className="country__section country__map">
      <h3 className="country__heading">{t('country.map.title')}</h3>
      <div className="country__map-box" {...(map && { role: 'img', 'aria-label': t('country.map.alt', { name, parts: list.format(parts) }) })}>
        {map && (
          <LazyBoundary>
            <MapCanvas map={map} language={language} onProvince={setProvince} />
          </LazyBoundary>
        )}
        {data === 'failed' && <p className="country__muted">{t('values.failed')}</p>}
      </div>
      {/* Solo para quien señala con el puntero: los mismos nombres están en la lista. */}
      <p className="country__map-name country__muted" aria-hidden="true">
        {province ? <strong>{province}</strong> : provinces.length > 1 && t('country.map.hint')}
      </p>
      <div className="country__map-lists">
        {cities.length > 0 && (
          <details>
            <summary>{t('country.map.cities', { total: cities.length })}</summary>
            <ul>
              {cities.map((c) => (
                <li key={`${c.lon},${c.lat}`}>
                  {c.name[language]}
                  {c.capital && ` (${t('country.map.capital')})`}
                  {c.population !== undefined && (
                    <span className="country__muted">
                      {', '}
                      {t('country.map.population', { value: new Intl.NumberFormat(language).format(c.population) })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}
        {(provinces.length > 1 || omitted.length > 0) && (
          <details>
            <summary>{t('country.map.provinces', { total: provinces.length })}</summary>
            <p>{list.format(provinces.sort(new Intl.Collator(language).compare))}</p>
            {/* Dentro de la lista plegada: si apareciera fuera, movería lo de debajo al llegar los datos. */}
            {omitted.length > 0 && <p className="country__muted">{t('country.map.omitted', { names: list.format(omitted.sort(new Intl.Collator(language).compare)) })}</p>}
          </details>
        )}
      </div>
    </section>
  )
}
