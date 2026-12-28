import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, test } from './mapa'

const json = (ruta: string) => JSON.parse(readFileSync(new URL(ruta, import.meta.url), 'utf8'))
const es = json('../../src/i18n/es.json')
const catalogo = json('../../../data/catalog.json')
const esperanza = catalogo.indicators.find((i: { id: string }) => i.id === 'esperanza-vida')
const LENTO = { timeout: 30_000 }

/** Pulsa el botón y devuelve lo descargado. */
async function descargar(page: Page, boton: string) {
  const descarga = page.waitForEvent('download', LENTO)
  await page.getByRole('button', { name: boton }).click()
  const fichero = await descarga
  const nombre = fichero.suggestedFilename()
  await expect(page.getByText(es.export.done.replace('{{name}}', nombre))).toBeVisible()
  return { nombre, datos: readFileSync(await fichero.path()) }
}

/** Tamaño del PNG y qué parte de él lleva un color vivo (los de la escala; ni el fondo, ni el mar, ni los textos) y el mar de cada tema. */
const mirar = (page: Page, datos: Buffer) =>
  page.evaluate(async (base64) => {
    const imagen = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob())
    const lienzo = document.createElement('canvas')
    lienzo.width = imagen.width
    lienzo.height = imagen.height
    const ctx = lienzo.getContext('2d')!
    ctx.drawImage(imagen, 0, 0)
    const { data } = ctx.getImageData(0, 0, imagen.width, imagen.height)
    let vivos = 0
    const mar = { oscuro: 0, claro: 0 }
    const es = (i: number, rgb: number[]) => rgb.every((c, k) => Math.abs(data[i + k] - c) < 4)
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = data.subarray(i, i + 3)
      if (Math.max(r, g, b) - Math.min(r, g, b) > 60) vivos++
      if (es(i, [12, 27, 51])) mar.oscuro++
      if (es(i, [203, 216, 227])) mar.claro++
    }
    return { ancho: imagen.width, alto: imagen.height, vivos: vivos / (data.length / 4), mar }
  }, datos.toString('base64'))

test.describe('en escritorio', () => {
  test.use({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', reducedMotion: 'reduce' })

  test('el CSV lleva la cabecera y todos los años', { tag: '@esencial' }, async ({ page }) => {
    await page.goto('./?indicador=esperanza-vida')
    const { nombre, datos } = await descargar(page, es.export.data)
    expect(nombre).toBe('orbe-esperanza-vida.csv')
    expect([...datos.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const lineas = datos.toString('utf8').slice(1).trimEnd().split('\r\n')
    expect(lineas).toContain(`# ${es.export.csv.attribution}: ${esperanza.license.attribution}`)
    const filas = lineas.filter((l) => !l.startsWith('#'))
    expect(filas[0]).toBe('iso3,país,año,valor')
    expect(filas).toContainEqual(expect.stringMatching(/^ESP,España,1960,\d+(\.\d+)?$/))
    expect(filas).toContainEqual(expect.stringMatching(/^ESP,España,2024,\d+(\.\d+)?$/))
    expect(filas.length).toBeGreaterThan(10_000)
    const { violations } = await new AxeBuilder({ page }).analyze()
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])
  })

  for (const { vista, url, fichero } of [
    { vista: 'globo', url: './?indicador=esperanza-vida&anio=2000&capas=volcanes', fichero: 'orbe-esperanza-vida-2000.png' },
    { vista: '3D', url: './?indicador=pib-per-capita-ppa&extrusion=1', fichero: /^orbe-pib-per-capita-ppa-\d{4}\.png$/ },
  ])
    test(`el PNG sale con el mapa en ${vista}`, { tag: '@esencial' }, async ({ page }) => {
      await page.goto(url)
      // Sin esperar al mapa: lo hace la propia exportación.
      const { nombre, datos } = await descargar(page, es.export.image)
      expect(nombre).toMatch(fichero)
      const { ancho, alto, vivos } = await mirar(page, datos)
      expect(ancho).toBe(1280 * (await page.evaluate(() => devicePixelRatio)))
      // Encima y debajo del mapa van el título, la leyenda y la atribución.
      expect(alto / ancho).toBeGreaterThan(900 / 1280)
      expect(vivos).toBeGreaterThan(0.05)
    })

  test.describe('con las transiciones entre años', () => {
    test.use({ reducedMotion: 'no-preference' })

    test('durante la reproducción, el PNG la pausa y sale con el año en que se queda', async ({ page }) => {
      await page.goto('./?indicador=esperanza-vida&anio=1990')
      await page.locator('#map[data-choropleth]').waitFor(LENTO)
      const reproducir = page.getByRole('button', { name: es.dock.play })
      const anio = page.getByRole('slider', { name: es.dock.year })
      await reproducir.click()
      await expect(anio).not.toHaveValue('1990')
      const { nombre } = await descargar(page, es.export.image)
      await expect(reproducir).toHaveAttribute('aria-pressed', 'false')
      const parado = await anio.inputValue()
      expect(Number(parado)).toBeLessThan(2024)
      expect(nombre).toBe(`orbe-esperanza-vida-${parado}.png`)
      await expect(page).toHaveURL(new RegExp(`anio=${parado}`))
    })
  })

  test('si se cambia de tema y el estilo tarda, espera al mapa del tema nuevo', async ({ page }) => {
    await page.goto('./?indicador=esperanza-vida&capas=volcanes&cam=0,20,2,0,0')
    await page.locator('#map[data-idle][data-choropleth]').waitFor(LENTO)
    await page.route('https://tiles.openfreemap.org/styles/positron', async (r) => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await r.continue()
    })
    await page.getByRole('button', { name: es.topbar.themes.light }).click()
    const { mar } = await mirar(page, (await descargar(page, es.export.image)).datos)
    expect(mar.oscuro).toBe(0)
    expect(mar.claro).toBeGreaterThan(10_000)
  })

  test('solo cita las capas que han cargado, aunque ahí no tengan nada', async ({ page }) => {
    // En medio del Pacífico, sin ciudades a la vista. Cada capa citada alarga la imagen con su leyenda y su atribución.
    const alto = async (capas: string) => {
      await page.goto(`./?indicador=esperanza-vida&capas=${capas}&cam=-130,-40,3,0,0&proyeccion=plano`)
      return (await mirar(page, (await descargar(page, es.export.image)).datos)).alto
    }
    const sinCiudades = await alto('volcanes')
    expect(await alto('volcanes,ciudades')).toBeGreaterThan(sinCiudades)
    await page.route('**/data/layers/ciudades.pmtiles', (r) => r.abort())
    expect(await alto('volcanes,ciudades')).toBe(sinCiudades)
  })

  test('cambiar de indicador a mitad no repite el fichero ni calla el resultado', async ({ page }) => {
    const ficheros: string[] = []
    page.on('download', (d) => ficheros.push(d.suggestedFilename()))
    await page.route('**/data/indicators/densidad.json', async (r) => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await r.continue()
    })
    await page.goto('./?indicador=esperanza-vida')
    const boton = page.getByRole('button', { name: es.export.image })
    const densidad = catalogo.indicators.find((i: { id: string }) => i.id === 'densidad')
    await expect(boton).toBeVisible()
    await page.evaluate(
      ([imagen, indicador]) => {
        const pulsar = (texto: string) => [...document.querySelectorAll('button')].find((b) => b.textContent!.startsWith(texto))!.click()
        pulsar(imagen)
        pulsar(indicador)
      },
      [es.export.image, densidad.name.es],
    )
    await expect(page.getByText(es.export.working)).toBeVisible()
    await boton.click({ force: true })
    const nombre = `orbe-densidad-${densidad.latestYear}.png`
    await expect(page.getByText(es.export.done.replace('{{name}}', nombre))).toBeVisible(LENTO)
    await expect(boton).toHaveAttribute('aria-disabled', 'false')
    // Margen para que llegase otro.
    await page.waitForTimeout(1500)
    expect(ficheros).toEqual([nombre])
  })

  for (const [falta, ruta] of [
    ['el indicador', '**/data/indicators/esperanza-vida.json'],
    ['el mapa base', 'https://tiles.openfreemap.org/styles/**'],
    ['los países', '**/data/geo/countries.pmtiles'],
  ])
    test(`sin ${falta}, el PNG dice que faltan datos sin agotar la espera`, async ({ page }) => {
      await page.route(ruta, (r) => r.abort())
      await page.goto('./?indicador=esperanza-vida')
      await page.getByRole('button', { name: es.export.image }).click()
      await expect(page.getByText(es.export.failed.data)).toBeVisible({ timeout: 10_000 })
    })

  test('sin WebGL2 dice al momento que no hay mapa', async ({ page }) => {
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, id: string, ...rest: unknown[]) {
        return id === 'webgl2' ? null : original.call(this, id as '2d', ...(rest as []))
      } as typeof original
    })
    await page.goto('./?indicador=esperanza-vida')
    await page.getByRole('button', { name: es.export.image }).click()
    await expect(page.getByText(es.export.failed.map)).toBeVisible({ timeout: 3_000 })
  })

  test('si falla la descarga de los datos, lo dice y se puede repetir', async ({ page }) => {
    await page.route('**/data/geo/countries.json', (r) => r.abort())
    await page.goto('./?indicador=esperanza-vida')
    await page.getByRole('button', { name: es.export.data }).click()
    await expect(page.getByText(es.export.failed.data)).toBeVisible(LENTO)
    await page.unroute('**/data/geo/countries.json')
    expect((await descargar(page, es.export.data)).nombre).toBe('orbe-esperanza-vida.csv')
  })
})

test('en móvil va en la parte desplegada y se toca bien', async ({ browser, baseURL }) => {
  const contexto = await browser.newContext({ baseURL, viewport: { width: 375, height: 740 }, hasTouch: true, locale: 'es-ES', reducedMotion: 'reduce' })
  const page = await contexto.newPage()
  await page.goto('./?indicador=esperanza-vida')
  const boton = page.getByRole('button', { name: es.export.data })
  await expect(page.locator('.source')).toBeVisible()
  await expect(boton).toBeHidden()
  await page.getByRole('button', { name: es.source.source, exact: true }).click()
  await expect(boton).toBeVisible()
  await expect(page.getByRole('button', { name: es.export.image })).toBeVisible()
  expect((await boton.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await contexto.close()
})
