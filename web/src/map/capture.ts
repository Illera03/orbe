// Imagen del mapa tal como se ve, para exportarla.
import type * as maplibregl from 'maplibre-gl'
import { isExtruded, useAppStore, type AppState } from '../state/store'
import { activeOverlays, type ActiveOverlay } from '../ui/activeOverlays'
import { getActiveMap } from './globe'
import { overlaySource, useOverlayStore } from './overlays'
import { sourceFailed } from './pmtiles'

/** Lo superpuesto que se ve en el mapa: nada en 3D, ni las capas cuya descarga falló. */
export function visibleOverlays(state: AppState): ActiveOverlay[] {
  const { failed } = useOverlayStore.getState()
  const map = getActiveMap()
  // De los fallos de las teselas no se entera `failed`.
  const noTiles = ({ id, layer }: ActiveOverlay) =>
    !!map && layer?.data.type === 'pmtiles' && sourceFailed(map, overlaySource(id), layer.data.sourceLayer)
  return isExtruded(state) ? [] : activeOverlays(state).filter((o) => !failed.includes(o.id) && !noTiles(o))
}

const mainOf = (s: AppState) => s.catalog?.indicators.find((i) => i.id === s.indicatorId)

/** Si ya se sabe que el mapa no va a llegar a verse como dice el store: falta el estilo, el indicador o los países. */
function hasFailed(map: maplibregl.Map): boolean {
  const s = useAppStore.getState()
  const main = mainOf(s)
  const { styleFailed, choroplethFailed } = map.getContainer().dataset
  return styleFailed !== undefined || (!!main && (choroplethFailed === `${main.id}:${s.year}` || sourceFailed(map, 'countries', 'countries')))
}

/** Si el mapa está quieto y ya ha dibujado el tema, el indicador, el año y las capas del store (marcas de `#map`, ver GlobeMap). */
function isSettled({ idle, mapTheme, choropleth, overlays = '' }: DOMStringMap): boolean {
  const s = useAppStore.getState()
  const main = mainOf(s)
  const drawn = overlays.split(',').map((o) => o.split(':')[0])
  const expected = visibleOverlays(s).map((o) => o.id)
  if (main?.layer === 'bubbles' && !isExtruded(s)) expected.push(main.id)
  return (
    idle !== undefined && mapTheme === s.theme && choropleth === (main && `${main.id}:${s.year}`) && expected.every((id) => drawn.includes(id))
  )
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
 * con el store aún como en la imagen.
 * Rechaza con `cause` `map` sin mapa y `busy` si en `timeout` ms no se queda quieto; sin ella, en cuanto se sabe que
 * falta algo por descargar.
 */
export function captureMap(timeout = 20_000): Promise<Capture> {
  const map = getActiveMap()
  if (!map) return Promise.reject(new Error('No hay mapa que capturar', { cause: 'map' }))
  if (hasFailed(map)) return Promise.reject(new Error('Al mapa le faltan datos'))
  const el = map.getContainer()
  // Exportar también es una interacción: para la rotación de entrada, con la que nunca se quedaría quieto.
  useAppStore.getState().markInteraction()
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer)
      clearInterval(watch)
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
      if (hasFailed(map) || !isSettled(el.dataset)) return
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
      reject(new Error('El mapa no se ha quedado quieto', { cause: 'busy' }))
    }, timeout)
    const watch = setInterval(() => {
      if (!hasFailed(map)) return
      finish()
      reject(new Error('Al mapa le faltan datos'))
    }, 200)
    map.on('idle', onIdle)
    map.on('render', onRender)
    map.triggerRepaint()
  })
}
