import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOverlayStore } from '../map/overlays'
import { useAppStore } from '../state/store'
import { useActiveOverlays, type ActiveOverlay } from './activeOverlays'
import { FeatureRows } from './FeatureCard'
import { describeFeature } from './fields'
import { numberFormat } from './rankingOrder'
import { useIndicatorValues } from './useIndicatorValues'

/** Separación entre el puntero y el tooltip, en píxeles. */
const GAP = 16

/**
 * Tooltip del elemento de una capa bajo el puntero (`hovered`), según sus `fields`, o, si no hay, del país
 * (`hoveredCountry`) con el indicador activo y los superpuestos: valor con unidad y año, o «Sin dato». Sigue al puntero sin salirse de la ventana y no captura eventos.
 * Es solo visual (`aria-hidden`): la clasificación da lo mismo a teclado y lector de pantalla.
 * Esc lo quita hasta que el puntero se mueva (WCAG 1.4.13), sin gastar esa pulsación: también cierra lo que toque.
 * En táctil no aparece (el toque emula un `mousemove`): el toque selecciona el país y la ficha muestra el valor.
 */
export function Tooltip() {
  const { t } = useTranslation()
  const language = useAppStore((s) => s.language)
  const feature = useOverlayStore((s) => s.hovered)
  const layer = useAppStore((s) => s.layers?.find((l) => l.id === feature?.layer))
  const hovered = useAppStore((s) => s.hoveredCountry)
  const indicators = useActiveOverlays().filter((o) => o.meta)
  const main = useIndicatorValues()
  // Sin principal, los países salen de cualquiera de los superpuestos.
  const { countries } = useIndicatorValues(indicators[0])
  const box = useRef<HTMLDivElement>(null)
  const pointer = useRef({ x: 0, y: 0 })
  const [hidden, setHidden] = useState(false)

  // Abajo a la derecha del puntero; si no cabe, al otro lado.
  const place = useCallback(() => {
    const el = box.current
    if (!el) return
    const { x, y } = pointer.current
    const { width, height } = el.getBoundingClientRect()
    const left = x + GAP + width > innerWidth ? Math.max(0, x - GAP - width) : x + GAP
    const top = y + GAP + height > innerHeight ? Math.max(0, y - GAP - height) : y + GAP
    el.style.transform = `translate(${left}px, ${top}px)`
  }, [])

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      pointer.current = { x: e.clientX, y: e.clientY }
      setHidden(e.pointerType === 'touch')
      place()
    }
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && setHidden(true)
    // Un toque rápido puede no dar `pointermove`; `pointerdown` llega siempre antes del `mousemove` emulado.
    addEventListener('pointermove', onMove, { passive: true })
    addEventListener('pointerdown', onMove, { passive: true })
    addEventListener('keydown', onKeyDown)
    return () => {
      removeEventListener('pointermove', onMove)
      removeEventListener('pointerdown', onMove)
      removeEventListener('keydown', onKeyDown)
    }
  }, [place])
  // Al cambiar el contenido cambia el tamaño: se vuelve a colocar antes de pintar.
  useLayoutEffect(place)

  if (hidden) return null
  if (feature && layer) {
    const { title, rows } = describeFeature(layer, feature.properties, language, t)
    return (
      <div ref={box} className="tooltip tooltip--feature panel" aria-hidden="true">
        <strong lang={title?.lang}>{title?.text ?? layer.name[language]}</strong>
        <FeatureRows rows={rows} />
      </div>
    )
  }
  const country = hovered ? (main.countries ?? countries)?.find((c) => c.a3 === hovered) : undefined
  // Si el principal no ha cargado, su línea falta (`Value`) y los superpuestos siguen.
  if (!country || (main.meta && !main.values && !indicators.length)) return null

  return (
    <div ref={box} className="tooltip panel" aria-hidden="true">
      <strong className="tooltip__name">{country.name}</strong>
      {main.meta && <Value of={main} a3={country.a3} />}
      {indicators.map((o) => (
        <OverlayValue key={o.id} overlay={o} a3={country.a3} />
      ))}
    </div>
  )
}

function OverlayValue({ overlay, a3 }: { overlay: ActiveOverlay; a3: string }) {
  const data = useIndicatorValues(overlay)
  return <Value of={data} a3={a3} name={overlay.name[data.language]} />
}

/** Valor de un país; `name`, en los superpuestos, dice de qué indicador es. */
function Value({ of: { meta, year, language, values }, a3, name }: { of: ReturnType<typeof useIndicatorValues>; a3: string; name?: string }) {
  const { t } = useTranslation()
  if (!meta || !values) return null
  const value = values.get(a3)
  return (
    <span className="tooltip__value">
      {name && `${name}: `}
      {value == null
        ? t('values.noData')
        : t('values.withUnit', { value: numberFormat(language, meta.decimals).format(value), unit: meta.unit[language] })}{' '}
      <span className="tooltip__year">{t('values.inYear', { year })}</span>
    </span>
  )
}
