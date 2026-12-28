import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { canExtrude, useAppStore } from '../state/store'

/**
 * Botón de los países en 3D. Si no se puede, sigue admitiendo el foco (`aria-disabled`) para dar su explicación, que se ve
 * al señalarlo, enfocarlo o pulsarlo, y que Esc quita hasta la próxima vez (WCAG 1.4.13); la preferencia (`aria-pressed`) no se pierde.
 */
export function ExtrusionButton() {
  const { t } = useTranslation()
  const meta = useAppStore((s) => s.catalog?.indicators.find((i) => i.id === s.indicatorId))
  const extrusion = useAppStore((s) => s.extrusion)
  const setExtrusion = useAppStore((s) => s.setExtrusion)
  const [shown, setShown] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const hintId = useId()
  const hintBox = useRef<HTMLSpanElement>(null)
  const hint = canExtrude(meta) ? null : t(meta ? 'extrusion.diverging' : 'extrusion.noIndicator')
  // En la ventana, porque al señalarlo el foco está en otro sitio, y antes que nadie: un Esc cierra una sola cosa.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Si se ve lo decide app.css (puntero o foco).
      if (e.key !== 'Escape' || !hintBox.current || getComputedStyle(hintBox.current).opacity === '0' || document.querySelector('dialog[open]')) return
      e.preventDefault()
      e.stopPropagation()
      setShown(false)
      setDismissed(true)
    }
    addEventListener('keydown', onKeyDown, true)
    return () => removeEventListener('keydown', onKeyDown, true)
  }, [])
  return (
    <span className="topbar__extrusion" onPointerEnter={() => setDismissed(false)}>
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
          setDismissed(false)
        }}
        onFocus={() => setDismissed(false)}
        onBlur={() => setShown(false)}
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
        <span ref={hintBox} id={hintId} className="topbar__hint panel" data-shown={shown || undefined} data-dismissed={dismissed || undefined}>
          {hint}
        </span>
      )}
    </span>
  )
}
