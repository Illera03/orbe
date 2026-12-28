// Imagen del mapa tal como se ve, para exportarla.
import { isExtruded, useAppStore, type AppState } from '../state/store'
import { activeOverlays, type ActiveOverlay } from '../ui/activeOverlays'
import { getActiveMap } from './globe'
import { useOverlayStore } from './overlays'

/** Lo superpuesto que se ve en el mapa: nada en 3D, ni las capas cuya descarga falló. */
export function visibleOverlays(state: AppState): ActiveOverlay[] {
  const { failed } = useOverlayStore.getState()
  return isExtruded(state) ? [] : activeOverlays(state).filter(({ id }) => !failed.includes(id))
}

/** Si el mapa está quieto y ya ha dibujado el indicador, el año y las capas del store (marcas de `#map`, ver GlobeMap). */
function isSettled({ idle, choropleth, overlays = '' }: DOMStringMap): boolean {
  const s = useAppStore.getState()
  const main = s.catalog?.indicators.find((i) => i.id === s.indicatorId)
  const drawn = overlays.split(',').map((o) => o.split(':')[0])
  const expected = visibleOverlays(s).map((o) => o.id)
  if (main?.layer === 'bubbles' && !isExtruded(s)) expected.push(main.id)
  return idle !== undefined && choropleth === (main && `${main.id}:${s.year}`) && expected.every((id) => drawn.includes(id))
}

export interface Capture {
  /** Copia del lienzo, transparente fuera del globo. */
  image: HTMLCanvasElement
  /** Tamaño en px CSS. */
  width: number
  height: number
}

/**
 * Copia el lienzo del mapa cuando está quieto. Se lee dentro de `render`, con lo recién pintado aún en el búfer: así no
 * hace falta `preserveDrawingBuffer`, que costaría fotogramas siempre. Quien espera la promesa sigue en el mismo turno,
 * con el store aún como en la imagen. Rechaza sin mapa o si en `timeout` ms no se queda quieto (p. ej. al reproducir).
 */
export function captureMap(timeout = 20_000): Promise<Capture> {
  const map = getActiveMap()
  if (!map) return Promise.reject(new Error('No hay mapa que capturar'))
  const el = map.getContainer()
  // Exportar también es una interacción: para la rotación de entrada, con la que nunca se quedaría quieto.
  useAppStore.getState().markInteraction()
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer)
      map.off('idle', onIdle)
      map.off('render', onRender)
    }
    // Los fotogramas intermedios no valen: solo el que se pide desde `idle`, si nada ha cambiado desde entonces.
    let asked = false
    // En una microtarea: la coropleta pone su marca en este mismo `idle`, y puede escucharlo después.
    const onIdle = () =>
      queueMicrotask(() => {
        if (!isSettled(el.dataset)) return
        asked = true
        map.triggerRepaint()
      })
    const onRender = () => {
      if (!asked) return
      asked = false
      if (!isSettled(el.dataset)) return
      finish()
      const source = map.getCanvas()
      const image = document.createElement('canvas')
      image.width = source.width
      image.height = source.height
      image.getContext('2d')!.drawImage(source, 0, 0)
      resolve({ image, width: el.clientWidth, height: el.clientHeight })
    }
    const timer = setTimeout(() => {
      finish()
      reject(new Error('El mapa no se ha quedado quieto'))
    }, timeout)
    map.on('idle', onIdle)
    map.on('render', onRender)
    map.triggerRepaint()
  })
}
