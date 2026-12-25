import { useOverlayStore } from '../map/overlays'
import { useAppStore } from '../state/store'

/**
 * Una sola ficha a la vez, en el mismo sitio: elegir un elemento cierra la del país (con su entrada en el historial, para
 * que «atrás» la recupere) y elegir un país, la del elemento. Un flujo solo la tapa: sin el país elegido dejaría de
 * verse, y al cerrarlo vuelve la ficha del país. Devuelve la función que lo desconecta.
 */
export function keepOneCard(): () => void {
  const offFeature = useOverlayStore.subscribe((s, prev) => {
    if (s.selected && !s.selected.flow && s.selected !== prev.selected && useAppStore.getState().selectedCountry)
      useAppStore.getState().setSelectedCountry(null)
  })
  const offCountry = useAppStore.subscribe((s, prev) => {
    if (s.selectedCountry && s.selectedCountry !== prev.selectedCountry && useOverlayStore.getState().selected)
      useOverlayStore.setState({ selected: null })
  })
  return () => {
    offFeature()
    offCountry()
  }
}
