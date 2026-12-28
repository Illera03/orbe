// Imágenes de la marca: `npm run imagen-social`. Escribe en public/ los PNG del icono (desde favicon.svg) y las imágenes
// para redes de cada idioma, sobre la propia app: el globo, las fuentes, los colores y los textos son los suyos.
import { mkdirSync, readFileSync, statSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

const INDICADOR = 'esperanza-vida'
const MAX_BYTES = 300 * 1024
// La ventana es más alta que la imagen: se recorta por abajo y el globo asoma como un horizonte bajo el nombre.
const CAMARA = '20,-4,2.7,0,0'
const VENTANA = { width: 1200, height: 1420 }
const RECORTE = { x: 0, y: 0, width: 1200, height: 630 }

const raiz = fileURLToPath(new URL('..', import.meta.url))
const leer = (ruta) => readFileSync(`${raiz}/${ruta}`, 'utf8')
const { indicators } = JSON.parse(leer('public/data/catalog.json'))
const meta = indicators.find((i) => i.id === INDICADOR)

// Todo cabe en los 630 px centrales, por si la red recorta a un cuadrado.
const CSS = `
  #root *:not(.stage, #map, .maplibregl-canvas-container, canvas) { visibility: hidden !important }
  .social { position: absolute; z-index: 99; left: 285px; width: 630px; text-align: center }
  .social--marca { top: 34px }
  .social__nombre { font: var(--font-weight-strong) 128px/1 var(--font-display); letter-spacing: -0.03em }
  .social__frase { margin-top: 10px; font: var(--font-weight-strong) 42px/1.15 var(--font-display) }
  .social--fuentes { top: 630px; translate: 0 calc(-100% - 14px); box-sizing: border-box; width: 606px; left: 297px; padding: 8px 12px;
    border-radius: var(--radius-md); background: var(--color-bg); font: var(--font-weight-regular) 15px/1.4 var(--font-sans) }
`

const servidor = await createServer({ root: raiz, server: { port: 0 }, logLevel: 'error' })
await servidor.listen()
const base = servidor.resolvedUrls.local[0]
const navegador = await chromium.launch()
try {
  const lienzo = await navegador.newPage()
  const pintar = async (lado, margen, fondo, path) => {
    await lienzo.setViewportSize({ width: lado, height: lado })
    await lienzo.setContent(`<style>body{margin:0;background:${fondo}}svg{display:block;box-sizing:border-box;width:${lado}px;height:${lado}px;padding:${margen}px}</style>${leer('public/favicon.svg')}`)
    await lienzo.screenshot({ path: `${raiz}/public/${path}`, omitBackground: fondo === 'transparent' })
  }
  await pintar(32, 0, 'transparent', 'favicon-32.png')
  // iOS pinta de negro lo transparente: fondo liso, el del tema oscuro.
  const { themes } = await servidor.ssrLoadModule('/src/theme/tokens.ts')
  await pintar(180, 22, themes.dark.color.bg, 'apple-touch-icon.png')

  mkdirSync(`${raiz}/public/social`, { recursive: true })
  for (const idioma of ['es', 'en']) {
    const { app, source } = JSON.parse(leer(`src/i18n/${idioma}.json`))
    // Movimiento reducido: ni rotación ni vuelos.
    const pagina = await navegador.newPage({ viewport: VENTANA, colorScheme: 'dark', reducedMotion: 'reduce', deviceScaleFactor: 2 })
    await pagina.goto(`${base}?indicador=${INDICADOR}&cam=${CAMARA}&idioma=${idioma}`)
    await pagina.locator(`#map[data-choropleth^="${INDICADOR}:"]`).waitFor({ timeout: 60_000 })
    await pagina.addStyleTag({ content: CSS })
    await pagina.evaluate((bloques) => {
      for (const [clase, lineas] of bloques) {
        const bloque = Object.assign(document.createElement('div'), { className: `social social--${clase}` })
        for (const [nombre, texto] of lineas)
          bloque.append(Object.assign(document.createElement('div'), { className: `social__${nombre}`, textContent: texto }))
        document.body.append(bloque)
      }
    }, [
      ['marca', [['nombre', app.title], ['frase', app.tagline]]],
      ['fuentes', [
        ['datos', `${meta.name[idioma]}, ${meta.latestYear}`],
        ['datos', `${source.source}: ${meta.license.attribution}`],
        // Aviso legal con nombres propios, sin traducir, como en el mapa (D31).
        ['mapa', '© OpenStreetMap contributors (openstreetmap.org/copyright)'],
        ['mapa', '© OpenMapTiles · OpenFreeMap · Natural Earth'],
      ]],
    ])
    await pagina.evaluate(() => document.fonts.ready)
    await pagina.locator('#map[data-idle]').waitFor({ timeout: 60_000 })
    const path = `${raiz}/public/social/${idioma}.png`
    // Se captura al doble y se reduce: el borde de los países no lleva antialiasing y a 1x sale dentado.
    const doble = (await pagina.screenshot({ clip: RECORTE })).toString('base64')
    await lienzo.setViewportSize({ width: RECORTE.width, height: RECORTE.height })
    await lienzo.setContent(`<body style="margin:0"><img style="display:block;width:100%" src="data:image/png;base64,${doble}">`)
    await lienzo.locator('img').evaluate((img) => img.decode())
    await lienzo.screenshot({ path })
    await pagina.close()
    const bytes = statSync(path).size
    console.log(`social/${idioma}.png: ${(bytes / 1024).toFixed(0)} KB`)
    if (bytes > MAX_BYTES) {
      console.error(`Pasa de ${MAX_BYTES / 1024} KB`)
      process.exitCode = 1
    }
  }
} finally {
  await navegador.close()
  await servidor.close()
}
