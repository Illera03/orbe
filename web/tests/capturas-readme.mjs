// Capturas del README: `node tests/capturas-readme.mjs`, desde web/. Escribe en docs/img/ la propia app, sin retoques.
// Necesita ffmpeg: a doble densidad, el PNG de 256 colores pesa la mitad y no se nota.
import { execFileSync } from 'node:child_process'
import { mkdirSync, statSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

const MAX_BYTES = 400 * 1024
// Las tres de la tabla tienen el mismo alto: GitHub reparte el ancho según el de cada imagen y así quedan parejas. La de
// 3D lleva más densidad porque el título de su columna, más corto, le quita ancho.
const TABLA = { width: 780, height: 812 }
const CAPTURAS = [
  { nombre: 'escritorio', url: '?indicador=esperanza-vida&pais=ESP&cam=8,24,1.9,0,0', viewport: { width: 1280, height: 800 } },
  { nombre: '3d', url: '?indicador=pib-per-capita-ppa&extrusion=1&cam=20,32,2.5,0,40', viewport: TABLA, hasTouch: true, deviceScaleFactor: 2.35 },
  { nombre: 'migrantes', url: '?capas=migrantes-origen&cam=40,30,1.95,0,0', viewport: TABLA, hasTouch: true },
  { nombre: 'movil', url: '?indicador=esperanza-vida&pais=JPN', viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true },
]

const destino = fileURLToPath(new URL('../../docs/img', import.meta.url))
mkdirSync(destino, { recursive: true })
const servidor = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { port: 0 }, logLevel: 'error' })
await servidor.listen()
const navegador = await chromium.launch()
try {
  for (const { nombre, url, ...opciones } of CAPTURAS) {
    // Movimiento reducido: ni rotación ni vuelos.
    const pagina = await navegador.newPage({ colorScheme: 'dark', locale: 'es-ES', reducedMotion: 'reduce', deviceScaleFactor: 2, ...opciones })
    await pagina.goto(`${servidor.resolvedUrls.local[0]}es/${url}`)
    const listo = url.includes('indicador') ? '[data-choropleth]' : '[data-overlays]'
    await pagina.locator(`#map${listo}`).waitFor({ timeout: 60_000 })
    if (url.includes('pais')) await pagina.locator('.country__plot svg').first().waitFor({ timeout: 60_000 })
    await pagina.evaluate(() => document.fonts.ready)
    await pagina.locator('#map[data-idle]').waitFor({ timeout: 60_000 })
    const path = `${destino}/${nombre}.png`
    const input = await pagina.screenshot({ animations: 'disabled' })
    const paleta = 'split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=sierra2_4a'
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'png_pipe', '-i', '-', '-vf', paleta, '-frames:v', '1', path], { input })
    await pagina.close()
    const bytes = statSync(path).size
    console.log(`${nombre}.png: ${(bytes / 1024).toFixed(0)} KB`)
    if (bytes > MAX_BYTES) {
      console.error(`Pasa de ${MAX_BYTES / 1024} KB`)
      process.exitCode = 1
    }
  }
} finally {
  await navegador.close()
  await servidor.close()
}
