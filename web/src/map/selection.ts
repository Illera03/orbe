// País seleccionado: clic o toque en el mapa -> `selectedCountry`, y su contorno con feature-state (`countries-selected`).
import type * as maplibregl from 'maplibre-gl'
import { useAppStore } from '../state/store'
import { countryAt, SELECTED_STATE, SOURCE } from './choropleth'

/**
 * Conecta la selección al store. MapLibre solo emite `click` si el puntero apenas se ha movido entre pulsar y soltar,
 * así que arrastrar el globo no selecciona; en el océano no hay país y no cambia nada. Marca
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

  // Si el clic ha dado en un elemento de una capa superpuesta (`defaultPrevented`, de attachOverlays), manda el elemento.
  const onClick = (e: maplibregl.MapMouseEvent) => {
    const a3 = e.defaultPrevented ? null : countryAt(map, e.point)
    if (a3) useAppStore.getState().setSelectedCountry(a3)
  }
  // El país señalado lo publica antes la coropleta, que se conecta primero.
  const canvas = map.getCanvas()
  const onMove = () => (canvas.style.cursor = useAppStore.getState().hoveredCountry ? 'pointer' : '')

  map.on('click', onClick)
  map.on('mousemove', onMove)
  map.on('mouseout', onMove)
  map.on('styledata', sync)
  const unsubscribe = useAppStore.subscribe((s, prev) => {
    if (s.selectedCountry !== prev.selectedCountry) sync()
  })
  sync()
  return () => {
    unsubscribe()
    map.off('click', onClick)
    map.off('mousemove', onMove)
    map.off('mouseout', onMove)
    map.off('styledata', sync)
  }
}
