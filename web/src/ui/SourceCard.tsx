import { useState, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { IndicatorMeta } from '../state/data'
import { useAppStore } from '../state/store'
import { useActiveOverlays, type ActiveOverlay } from './activeOverlays'
import { ExportButtons } from './ExportButtons'
import { yearFormat } from './fields'

/** Fuentes del indicador activo y de todo lo superpuesto; nada sin ninguno. */
export function SourceCard() {
  const meta = useAppStore((s) => s.catalog?.indicators.find((i) => i.id === s.indicatorId))
  const overlays = useActiveOverlays()
  return meta || overlays.length ? <SourceCardView meta={meta} overlays={overlays} /> : null
}

export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
      <span className="visually-hidden"> {t('source.newTab')}</span>
    </a>
  )
}

/** Ids propios: SPDX no tiene uno para el dominio público ni para los términos de una fuente. */
const LICENSE_NAMES = { PD: 'source.publicDomain', 'US-PD': 'source.usPublicDomain', 'GVP-terms': 'source.gvpTerms' } as const

export const licenseName = ({ id }: IndicatorMeta['license'], t: TFunction) =>
  id in LICENSE_NAMES ? t(LICENSE_NAMES[id as keyof typeof LICENSE_NAMES]) : id

/** Enlace a la licencia, con «Uso no comercial» si lo es. También en las fuentes de la ficha de país. */
export function LicenseLink({ license }: { license: IndicatorMeta['license'] }) {
  const { t } = useTranslation()
  return (
    <>
      <ExternalLink href={license.url}>{licenseName(license, t)}</ExternalLink>
      {!license.commercial && <strong className="source__nc">{t('source.nonCommercial')}</strong>}
    </>
  )
}

/**
 * Nombre, fuente, año, unidad y licencia con su atribución y, debajo, lo mismo en breve de cada capa o indicador superpuesto. Nombre, unidad y textos de la fuente salen del catálogo.
 * Escritorio: la ficha va entera y no se pliega. Móvil (app.css): una fila de 44 px con nombre, año y licencia
 * siempre visibles; la fuente y la atribución quedan a un clic con «Fuente» (SPEC, principio 2). Hasta
 * 479 px (el botón de la clasificación ocupa la misma fila), «Fuente» es solo icono y «Quitar indicador» pasa a la ficha desplegada.
 */
function SourceCardView({ meta, overlays }: { meta?: IndicatorMeta; overlays: ActiveOverlay[] }) {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const year = useAppStore((s) => s.year)
  const accessedFormat = new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' })
  const clearIndicator = useAppStore((s) => s.clearIndicator)
  const [expanded, setExpanded] = useState(false)
  const license = meta && <LicenseLink license={meta.license} />

  return (
    <section className="source panel" aria-labelledby="source-title" data-expanded={expanded || undefined}>
      <div className="source__head">
        <h2 id="source-title" className="source__title">
          {meta ? meta.name[language] : t('source.layers')}
        </h2>
        {meta && (
          <p className="source__brief">
            <span>{year}</span>
            <span>{license}</span>
          </p>
        )}
        <button
          type="button"
          className="source__more"
          aria-expanded={expanded}
          aria-controls="source-details"
          onClick={() => setExpanded((x) => !x)}
        >
          <span className="source__more-label">{t('source.source')}</span>
          <svg className="source__chevron" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M6 15l6-6 6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {meta && (
          <button type="button" className="source__clear" aria-label={t('source.clear')} title={t('source.clear')} onClick={clearIndicator}>
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        )}
      </div>
      <div id="source-details" className="source__details">
        {meta && (
          <>
            <dl className="source__facts">
              <div>
                <dt>{t('source.source')}</dt>
                <dd>
                  <ExternalLink href={meta.source.url}>{meta.source.name}</ExternalLink>
                </dd>
              </div>
              <div>
                <dt>{t('source.year')}</dt>
                <dd>{year}</dd>
              </div>
              <div>
                <dt>{t('source.unit')}</dt>
                <dd>{meta.unit[language]}</dd>
              </div>
              <div>
                <dt>{t('source.license')}</dt>
                <dd>{license}</dd>
              </div>
            </dl>
            <p className="source__attribution" lang="en">{meta.license.attribution}</p>
          </>
        )}
        {/* Antes de las capas, que pueden ser muchas y dejarlo fuera de la vista. key: el aviso es del indicador que se exportó. */}
        <ExportButtons key={meta?.id} meta={meta} />
        {overlays.length > 0 && (
          <ul className="source__layers" aria-label={meta && t('source.layers')}>
            {overlays.map((o) => (
              <li key={o.id}>
                <strong>{o.name[language]}</strong>
                {o.year !== undefined && ` · ${t('layers.dataFrom', { year: yearFormat(language)(o.year) })}`}
                {o.year === undefined && o.layer?.source.accessed && ` · ${t('source.accessed', { date: accessedFormat.format(new Date(o.layer.source.accessed)) })}`}
                <br />
                <ExternalLink href={o.source.url}>{o.source.name}</ExternalLink> · <LicenseLink license={o.license} />
                <span className="source__attribution" lang="en">
                  {o.license.attribution}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
