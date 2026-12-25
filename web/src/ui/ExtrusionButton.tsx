import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { canExtrude, useAppStore } from '../state/store'

/**
 * Botón de los países en 3D. Si no se puede, sigue admitiendo el foco (`aria-disabled`) para dar su explicación, que se ve
 * al señalarlo, enfocarlo o pulsarlo; la preferencia (`aria-pressed`) no se pierde.
 */
export function ExtrusionButton() {
  const { t } = useTranslation()
  const meta = useAppStore((s) => s.catalog?.indicators.find((i) => i.id === s.indicatorId))
  const extrusion = useAppStore((s) => s.extrusion)
  const setExtrusion = useAppStore((s) => s.setExtrusion)
  const [shown, setShown] = useState(false)
  const hintId = useId()
  const hint = canExtrude(meta) ? null : t(meta ? 'extrusion.diverging' : 'extrusion.noIndicator')
  return (
    <span className="topbar__extrusion">
      <button
        type="button"
        className="topbar__action"
        aria-label={t('extrusion.label')}
        aria-pressed={extrusion}
        aria-disabled={!!hint}
        aria-describedby={hint ? hintId : undefined}
        title={hint ? undefined : t('extrusion.label')}
        onClick={(e) => {
          if (!hint) return setExtrusion(!extrusion)
          // Safari no enfoca los botones al pulsarlos, y sin foco no llegaría el `blur` que quita la explicación.
          e.currentTarget.focus()
          setShown(true)
        }}
        onBlur={() => setShown(false)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || !shown) return
          e.preventDefault() // un Esc cierra una sola cosa (la ficha escucha en document)
          setShown(false)
        }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          {/* Tres columnas de distinta altura. */}
          <path
            d="M4 20v-6h4v6M10 20V4h4v16M16 20V10h4v10M2 20h20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {hint && (
        <span id={hintId} className="topbar__hint panel" data-shown={shown || undefined}>
          {hint}
        </span>
      )}
    </span>
  )
}
