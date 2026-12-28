import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { BASE, seo } from './seo'

export default defineConfig({
  base: BASE,
  plugins: [react(), seo()],
})
