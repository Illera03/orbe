import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { IndicatorMeta } from '../state/data'
import { useAppStore } from '../state/store'
import { PAUSE_EVENT } from './playback'

/** El enlace se suelta tarde: Safari en iOS aún lo lee mientras pregunta si se descarga. */
const REVOKE_MS = 60_000

function download(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), REVOKE_MS)
}

/** Descargas de la ficha de fuente. Lo que crea los ficheros llega con el primer clic. */
export function ExportButtons({ meta }: { meta?: IndicatorMeta }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const statusLine = useRef<HTMLParagraphElement>(null)
  // La ficha se desplaza: el aviso, sobre todo el de error, no debe quedar fuera de la vista.
  useEffect(() => {
    if (status) statusLine.current?.scrollIntoView({ block: 'nearest' })
  }, [status])

  const save = async (create: () => Promise<{ blob: Blob; name: string }>, failed: string) => {
    if (busy) return
    setBusy(true)
    setStatus(t('export.working'))
    try {
      const { blob, name } = await create()
      download(blob, name)
      setStatus(t('export.done', { name }))
    } catch (error) {
      console.error(error)
      setStatus(failed)
    }
    setBusy(false)
  }
  const saveCsv = (indicator: IndicatorMeta) =>
    save(async () => (await import('./export')).exportCsv(indicator, useAppStore.getState().language, t), t('export.csvFailed'))

  const savePng = () => {
    // Al reproducir, el mapa nunca se queda quieto: se exporta el año en que se para.
    dispatchEvent(new Event(PAUSE_EVENT))
    return save(async () => (await import('./export')).exportPng(t), t('export.imageFailed'))
  }

  // `aria-disabled` y no `disabled`, que quitaría el foco del botón.
  return (
    <div className="export">
      <div className="export__buttons" role="group" aria-label={t('export.title')}>
        <button type="button" className="export__button" aria-disabled={busy} onClick={() => void savePng()}>
          {t('export.image')}
        </button>
        {meta && (
          <button type="button" className="export__button" aria-disabled={busy} onClick={() => void saveCsv(meta)}>
            {t('export.data')}
          </button>
        )}
      </div>
      <p ref={statusLine} className="export__status" role="status">
        {status}
      </p>
    </div>
  )
}
