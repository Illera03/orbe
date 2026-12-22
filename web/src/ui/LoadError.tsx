import { useTranslation } from 'react-i18next'
import { useAppStore } from '../state/store'

/**
 * Aviso global de error de carga (un indicador o `facts.json`), arriba en el centro bajo la barra. «Reintentar» sube
 * `loadAttempt` y quien descargaba vuelve a pedirlo (`loadData` olvida los fallos). El catálogo tiene el suyo.
 */
export function LoadError() {
  const { t } = useTranslation()
  const failed = useAppStore((s) => s.loadFailed)
  const retry = useAppStore((s) => s.retryLoad)
  if (!failed) return null
  return (
    <div className="load-error panel" role="alert">
      <span>{t('loadError.message')}</span>
      <button type="button" className="load-error__retry" onClick={retry}>
        {t('loadError.retry')}
      </button>
    </div>
  )
}
