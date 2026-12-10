import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { watchFps } from './fps'

/** Con `?fps=1` en la URL se ve el contador de fps (para medir en un móvil real, #10). */
export const fpsRequested = () => new URLSearchParams(location.search).get('fps') === '1'

/** Contador de fps y de tandas de feature-state por segundo; solo se monta (y solo mide) con `?fps=1`. */
export function FpsMeter() {
  const { t } = useTranslation()
  const [m, setM] = useState<{ fps: number; updates: number } | null>(null)
  useEffect(() => watchFps((fps, updates) => setM({ fps, updates })), [])
  return (
    <p className="fps-meter" data-fps={m?.fps} data-updates={m?.updates}>
      {t('map.fps', { fps: m?.fps ?? '…', updates: m?.updates ?? '…' })}
    </p>
  )
}
