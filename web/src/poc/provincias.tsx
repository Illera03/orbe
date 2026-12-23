import { createRoot } from 'react-dom/client'
import '../i18n'
import { applyTheme } from '../theme'
import { ProvinciasPoc } from '../map/poc/ProvinciasPoc'

applyTheme('dark')
// Sin StrictMode: montar dos veces el efecto lanzaría dos medidas a la vez.
createRoot(document.getElementById('root')!).render(<ProvinciasPoc />)
