/** Velocidades de reproducción; 1× es un año por segundo. */
export const SPEEDS = [0.5, 1, 2] as const
export type Speed = (typeof SPEEDS)[number]

export const stepMs = (speed: Speed) => 1000 / speed

/** Velocidad siguiente del selector, en ciclo. */
export const nextSpeed = (speed: Speed): Speed => SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]

/** Año desde el que arranca la reproducción: desde el último vuelve al primero. */
export const startYear = (year: number, [first, last]: readonly [number, number]) => (year >= last ? first : year)

/**
 * Avanza un año cada `stepMs(speed)` y llama a `onEnd` al llegar al último. Devuelve la función que lo para; no
 * escribe el historial (el año va por replaceState y quien pausa llama a `commitYear`).
 */
export function play(opts: {
  speed: Speed
  last: number
  getYear: () => number
  setYear: (year: number) => void
  onEnd: () => void
}): () => void {
  const id = setInterval(() => {
    const year = opts.getYear() + 1
    opts.setYear(year)
    if (year >= opts.last) opts.onEnd()
  }, stepMs(opts.speed))
  return () => clearInterval(id)
}

/** Evento de `window` con el que otra parte de la interfaz pide pausar la reproducción, cuyo estado es del Dock. */
export const PAUSE_EVENT = 'orbe:pause'
