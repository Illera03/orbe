let updates = 0
/** Lo llama la coropleta en cada tanda de feature-state; el contador de `?fps=1` las muestra por segundo. */
export const countFeatureStateUpdate = () => {
  updates++
}

/** Cuenta fotogramas (y tandas de feature-state) por ventanas de un segundo; `now` en milisegundos. */
export function createFpsCounter(onFps: (fps: number, updatesPerSecond: number) => void) {
  let start = -1
  let frames = 0
  let seen = 0
  return (now: number) => {
    if (start < 0) {
      start = now
      seen = updates
      return
    }
    frames++
    const elapsed = now - start
    if (elapsed >= 1000) {
      onFps(Math.round((frames * 1000) / elapsed), Math.round(((updates - seen) * 1000) / elapsed))
      start = now
      frames = 0
      seen = updates
    }
  }
}

/** Mide los fps de la página con requestAnimationFrame hasta que se llama a la función devuelta. */
export function watchFps(onFps: (fps: number, updatesPerSecond: number) => void): () => void {
  const tick = createFpsCounter(onFps)
  let id = 0
  const frame = (now: number) => {
    tick(now)
    id = requestAnimationFrame(frame)
  }
  id = requestAnimationFrame(frame)
  return () => cancelAnimationFrame(id)
}
