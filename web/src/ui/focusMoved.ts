import { useAppStore } from '../state/store'

let moved = false

/** Si el usuario ha escrito o llevado el foco a otro sitio desde que se eligió el país. */
export const focusMoved = () => moved

/** Lo vigila desde el arranque: la ficha se descarga aparte y puede llegar tarde. Devuelve la función que lo desconecta. */
export function watchFocus(): () => void {
  const onMove = () => {
    moved = true
  }
  document.addEventListener('focusin', onMove)
  document.addEventListener('input', onMove)
  const unsubscribe = useAppStore.subscribe((s, prev) => {
    if (s.selectedCountry !== prev.selectedCountry) moved = false
  })
  return () => {
    document.removeEventListener('focusin', onMove)
    document.removeEventListener('input', onMove)
    unsubscribe()
  }
}
