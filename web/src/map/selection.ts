// País seleccionado: clic o toque en el mapa -> `selectedCountry`, y su contorno con feature-state (`countries-selected`).
import type * as maplibregl from 'maplibre-gl'
import { useAppStore } from '../state/store'
import { FILL_LAYER, onMapSurface, SELECTED_STATE, SOURCE } from './choropleth'

/**
 * Conecta la selección al store. MapLibre solo emite `click` si el puntero apenas se ha movido entre pulsar y soltar,
 * así que arrastrar el globo no selecciona; el océano no tiene país en `FILL_LAYER` y no cambia nada. Marca
 * `data-selected="<a3>"` en `el` (e2e). Devuelve la función que lo desconecta.
 */
export function attachSelection(map: maplibregl.Map, el: HTMLElement): () => void {
  let marked: string | null = null
  const ready = () => !!map.style?._loaded && !!map.getSource(SOURCE.source)

  const sync = () => {
    const selected = useAppStore.getState().selectedCountry
    if (selected) el.dataset.selected = selected
    else delete el.dataset.selected
    if (!ready()) return
    if (marked && marked !== selected) map.removeFeatureState({ ...SOURCE, id: marked }, SELECTED_STATE)
    // Un cambio de tema puede borrar el feature-state: se comprueba antes de escribirlo.
    if (selected && !map.getFeatureState({ ...SOURCE, id: selected })[SELECTED_STATE])
      map.setFeatureState({ ...SOURCE, id: selected }, { [SELECTED_STATE]: true })
    marked = selected
  }

  // Fuera del disco del globo MapLibre aún devuelve el país del horizonte bajo el puntero: ahí no hay país. Si el clic ha dado
  // en un elemento de una capa superpuesta (`defaultPrevented`, de attachOverlays), manda el elemento.
  const onClick = (e: maplibregl.MapLayerMouseEvent) => {
    const a3 = e.features?.[0]?.id
    if (typeof a3 === 'string' && !e.defaultPrevented && onMapSurface(map, e.point)) useAppStore.getState().setSelectedCountry(a3)
  }
  const canvas = map.getCanvas()
  const onMove = (e: maplibregl.MapLayerMouseEvent) => (canvas.style.cursor = onMapSurface(map, e.point) ? 'pointer' : '')
  const onLeave = () => (canvas.style.cursor = '')

  map.on('click', FILL_LAYER, onClick)
  map.on('mousemove', FILL_LAYER, onMove)
  map.on('mouseleave', FILL_LAYER, onLeave)
  map.on('styledata', sync)
  const unsubscribe = useAppStore.subscribe((s, prev) => {
    if (s.selectedCountry !== prev.selectedCountry) sync()
  })
  sync()
  return () => {
    unsubscribe()
    map.off('click', FILL_LAYER, onClick)
    map.off('mousemove', FILL_LAYER, onMove)
    map.off('mouseleave', FILL_LAYER, onLeave)
    map.off('styledata', sync)
  }
}
