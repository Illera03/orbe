import { Component, lazy, Suspense, type ComponentType, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppStore } from '../state/store'

/** Donde dejar el foco cuando desaparece lo que lo tenía: la ficha (de país o de un elemento) si está abierta y, si no, el mapa. */
export function focusFallback(): void {
  const target = document.querySelector<HTMLElement>('#country-title, #feature-title') ?? document.querySelector<HTMLElement>('#map canvas')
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

class ChunkLoadError extends Error {}

/** `lazy()` cuyo fallo de descarga se distingue de un fallo al pintar: solo el primero es un error de carga. */
export function lazyChunk<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  return lazy(() =>
    load().catch((cause: unknown) => {
      throw new ChunkLoadError('chunk', { cause })
    }),
  )
}

/**
 * Límite de error y Suspense para los componentes de `lazyChunk()`: si algo falla no se pinta nada y el resto de la
 * app sigue viva. Si fue la descarga del módulo (despliegue con hashes nuevos, sin red), avisa LoadError. Vuelve a
 * intentarlo al cambiar `resetKey` (otro país).
 */
export class LazyBoundary extends Component<
  { children: ReactNode; resetKey?: string | null },
  { failed: boolean; key?: string | null }
> {
  state = { failed: false, key: this.props.resetKey }

  static getDerivedStateFromProps(props: { resetKey?: string | null }, state: { key?: string | null }) {
    return props.resetKey === state.key ? null : { failed: false, key: props.resetKey }
  }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    if (error instanceof ChunkLoadError) useAppStore.getState().reportLoadError('chunk')
  }

  render() {
    return this.state.failed ? null : <Suspense>{this.props.children}</Suspense>
  }
}
