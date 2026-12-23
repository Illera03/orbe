import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../i18n'
import { ExtrusionPoc } from '../map/poc/ExtrusionPoc'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ExtrusionPoc />
  </StrictMode>,
)
