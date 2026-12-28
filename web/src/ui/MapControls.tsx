import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { moveMap, useMovesStore, type Move } from '../map/moves'
import { useAppStore } from '../state/store'
import { focusFallback } from './LoadError'

const ICONS: Record<Move | 'move' | 'pause', string> = {
  zoomIn: 'M12 5v14M5 12h14',
  zoomOut: 'M5 12h14',
  move: 'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3',
  pause: 'M8 5v14M16 5v14',
  rotateLeft: 'M4 4v5h5M4.6 9A8 8 0 1 1 4 13',
  up: 'M12 19V5M6 11l6-6 6 6',
  rotateRight: 'M20 4v5h-5M19.4 9A8 8 0 1 0 20 13',
  left: 'M19 12H5M11 6l-6 6 6 6',
  // Aguja de brújula.
  north: 'M12 3l5 17-5-4-5 4Z',
  right: 'M5 12h14M13 6l6 6-6 6',
  // El mapa visto de frente y tumbado.
  tiltLess: 'M5 5h14v14H5ZM5 12h14M12 5v14',
  down: 'M12 5v14M6 13l6 6 6-6',
  tiltMore: 'M8 7h8l5 10H3ZM5.8 12h12.4M12 7v10',
}
// Tres por fila, con las flechas en cruz.
const PAD: Move[] = ['rotateLeft', 'up', 'rotateRight', 'left', 'north', 'right', 'tiltLess', 'down', 'tiltMore']

const Icon = ({ d }: { d: string }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d={d} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

function MoveButton({ move }: { move: Move }) {
  const { t } = useTranslation()
  const blocked = useMovesStore((s) => s.blocked.split(' ').includes(move))
  const label = t(`map.controls.${move}`)
  // `aria-disabled` y no `disabled`: al llegar al límite pulsándolo, el foco se queda en el botón.
  return (
    <button
      type="button"
      className="map-controls__button"
      aria-label={label}
      title={label}
      aria-disabled={blocked}
      onClick={(e) => !blocked && moveMap(move, e.nativeEvent)}
    >
      <Icon d={ICONS[move]} />
    </button>
  )
}

function PauseButton() {
  const { t } = useTranslation()
  const button = useRef<HTMLButtonElement>(null)
  // Desaparece al parar el giro, también con la rueda o al buscar: si tenía el foco, pasa al mapa.
  useLayoutEffect(() => {
    const el = button.current
    return () => {
      if (el && el === document.activeElement) focusFallback()
    }
  }, [])
  return (
    <button
      ref={button}
      type="button"
      className="map-controls__pause panel"
      onClick={() => {
        // Safari no enfoca los botones al pulsarlos: así el foco queda en el mapa en todos.
        focusFallback()
        useAppStore.getState().markInteraction()
      }}
    >
      <Icon d={ICONS.pause} />
      {t('map.controls.pause')}
    </button>
  )
}

/** Mover el mapa sin gestos (WCAG 2.5.1 y 2.5.7): el zoom, siempre a la vista; el resto, tras un botón. Mientras el globo gira al entrar, también su pausa (2.2.2). */
export function MapControls() {
  const { t } = useTranslation()
  const ready = useMovesStore((s) => s.ready)
  const spinning = useMovesStore((s) => s.spinning)
  const [open, setOpen] = useState(false)
  const padId = useId()
  const root = useRef<HTMLDivElement>(null)
  const focused = useRef(false)
  // Donde un panel abierto necesita el sitio, app.css los oculta: sin la pausa a la vista el globo no sigue girando, y el
  // foco no se queda en un botón que ya no se ve.
  useEffect(() => {
    if (!root.current) return
    const observer = new ResizeObserver(([{ target }]) => {
      if (target.getClientRects().length) return
      if (useMovesStore.getState().spinning) useAppStore.getState().markInteraction()
      if (focused.current && (document.activeElement === document.body || target.contains(document.activeElement))) focusFallback()
      focused.current = false
    })
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [ready])
  if (!ready) return null
  return (
    <div
      ref={root}
      className="map-controls"
      role="group"
      aria-label={t('map.controls.title')}
      onFocus={() => (focused.current = true)}
      onBlur={(e) => {
        // Al ocultarlos, el navegador también avisa: eso no es que el usuario se haya ido.
        if (e.currentTarget.getClientRects().length) focused.current = false
      }}
    >
      <div className="map-controls__panel panel">
        <div className="map-controls__grid">
          <MoveButton move="zoomIn" />
          <MoveButton move="zoomOut" />
          <button
            type="button"
            className="map-controls__button"
            aria-label={t('map.controls.move')}
            title={t('map.controls.move')}
            aria-expanded={open}
            aria-controls={open ? padId : undefined}
            onClick={() => {
              useAppStore.getState().markInteraction()
              setOpen(!open)
            }}
          >
            <Icon d={ICONS.move} />
          </button>
        </div>
        {open && (
          <div id={padId} className="map-controls__grid map-controls__pad" role="group" aria-label={t('map.controls.move')}>
            {PAD.map((move) => (
              <MoveButton key={move} move={move} />
            ))}
          </div>
        )}
      </div>
      {spinning && <PauseButton />}
    </div>
  )
}
