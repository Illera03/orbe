import { Component, Suspense, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppStore } from '../state/store'

/** Donde dejar el foco cuando desaparece lo que lo tenía: la ficha si está abierta y, si no, el mapa. */
export function focusFallback(): void {
  const target = document.getElementById('country-title') ?? document.querySelector<HTMLElement>('#map canvas')
  target?.focus({ preventScroll: true })
}

/**
 * Aviso global de error de carga (un indicador, `facts.json` o un módulo de `lazy()`), arriba en el centro bajo la
 * barra. «Reintentar» sube `loadAttempt` y quien descargaba vuelve a pedirlo (`loadData` olvida los fallos). Si falló
 * un módulo, recarga la página: `lazy()` guarda el rechazo y todo el estado compartible está en la URL.
 * El catálogo tiene su propio aviso.
 */
export function LoadError() {
  const { t } = useTranslation()
  const errors = useAppStore((s) => s.loadErrors)
  const retry = useAppStore((s) => s.retryLoad)
  if (!errors.length) return null
  const onRetry = () => {
    if (errors.includes('chunk')) return location.reload()
    retry()
    // El botón desaparece con el aviso: el foco no debe caer en <body>.
    focusFallback()
  }
  return (
    <div className="load-error panel" role="alert">
      <span>{t('loadError.message')}</span>
      <button type="button" className="load-error__retry" onClick={onRetry}>
        {t('loadError.retry')}
      </button>
    </div>
  )
}

/**
 * Límite de error y Suspense para los componentes de `lazy()`: si su módulo no se descarga (despliegue con hashes
 * nuevos, sin red), no se pinta nada, avisa LoadError y el resto de la app sigue viva.
 */
export class LazyBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch() {
    useAppStore.getState().reportLoadError('chunk')
  }

  render() {
    return this.state.failed ? null : <Suspense>{this.props.children}</Suspense>
  }
}
