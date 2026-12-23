// Mide web/poc/provincias.html con red simulada (alrededor de un minuto) e imprime una tabla Markdown.
// Uso: node web/poc/medir-provincias.mjs [URL base]   p. ej. https://illera03.github.io/orbe/ (por defecto, vite preview)
import process from 'node:process'
import { chromium, devices } from '@playwright/test'

const base = (process.argv[2] ?? 'http://localhost:4173/orbe/').replace(/\/?$/, '/')
const kbps = (n) => (n * 1000) / 8
const PERFILES = {
  'escritorio sin límite': { down: -1, latency: 0, device: devices['Desktop Chrome'] },
  '4G (9 Mbps, 170 ms)': { down: kbps(9000), latency: 170, device: devices['Pixel 7'] },
  '3G rápido (1,6 Mbps, 150 ms)': { down: kbps(1600), latency: 150, device: devices['Pixel 7'] },
}
const TOMAS = 3 // por rangos, y se queda la mediana; la descarga entera se mide una vez

const browser = await chromium.launch({
  channel: 'chromium', // el modo sin ventana completo usa la GPU; sin ella las teselas tardan segundos (D21)
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
})

async function perfil([nombre, { down, latency, device }]) {
  const page = await (await browser.newContext({ ...device, locale: 'es-ES' })).newPage()
  // La página vacía el resultado al empezar cada medida y bloquea los controles hasta que termina.
  const medida = async (file, ranges) => {
    const h = await page.waitForFunction(() => {
      const r = JSON.parse(document.querySelector('[data-result]')?.dataset.result ?? '{}')
      return r.error || r.kb !== undefined ? r : null
    }, null, { timeout: 120_000 })
    const r = await h.jsonValue()
    if (r.error || r.file !== file || r.ranges !== ranges) throw new Error(`${nombre}: ${JSON.stringify(r)}`)
    return r
  }
  const fila = (tomas) => {
    const r = tomas.sort((a, b) => a.firstTile - b.firstTile)[tomas.length >> 1]
    return [nombre, r.file, r.whole ? 'fichero entero' : 'rangos', r.header, r.firstTile, r.allTiles, r.kb, r.requests]
  }
  const [poligonos, lineas] = ['provincias-poligonos', 'provincias-lineas']
  await page.goto(`${base}poc/provincias.html`)
  await medida(poligonos, 'normal')
  // El mapa base ya está cargado: el límite solo afecta a las provincias.
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false, latency, downloadThroughput: down, uploadThroughput: down,
  })
  const filas = []
  // Cambiar un selector ya lanza una medida; este orden no repite ninguna descarga entera.
  for (const file of [poligonos, lineas]) {
    const tomas = []
    if (file === lineas) {
      await page.selectOption('[name=file]', file)
      tomas.push(await medida(file, 'normal'))
    }
    while (tomas.length < TOMAS) {
      await page.locator('main button').click()
      tomas.push(await medida(file, 'normal'))
    }
    filas.push(fila(tomas))
  }
  await page.selectOption('[name=ranges]', 'broken')
  filas.push(fila([await medida(lineas, 'broken')]))
  await page.selectOption('[name=file]', poligonos)
  filas.push(fila([await medida(poligonos, 'broken')]))
  await page.context().close()
  return filas
}

try {
  const [escritorio, ...moviles] = Object.entries(PERFILES)
  // Escritorio solo, para que nada compita por la GPU; los móviles esperan sobre todo a la red y van a la vez.
  const filas = [...(await perfil(escritorio)), ...(await Promise.all(moviles.map(perfil))).flat()]
  console.log(`${base} · ${new Date().toISOString()}\n`)
  console.log('| Red | Fichero | Descarga | Cabecera ms | Primera tesela ms | Vista completa ms | KB | Peticiones |')
  console.log('|---|---|---|--:|--:|--:|--:|--:|')
  for (const f of filas) console.log(`| ${f.join(' | ')} |`)
} finally {
  await browser.close()
}
