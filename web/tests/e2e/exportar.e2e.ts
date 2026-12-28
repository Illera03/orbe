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

/** Tamaño del PNG y qué parte de él lleva un color vivo (los de la escala; ni el fondo, ni el mar, ni los textos). */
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
    for (let i = 0; i < data.length; i += 4) if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > 60) vivos++
    return { ancho: imagen.width, alto: imagen.height, vivos: vivos / (data.length / 4) }
  }, datos.toString('base64'))

test.describe('en escritorio', () => {
  test.use({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', reducedMotion: 'reduce' })

  test('el CSV lleva la cabecera y todos los años', async ({ page }) => {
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
    test(`el PNG sale con el mapa en ${vista}`, async ({ page }) => {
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

  test('si falla la descarga de los datos, lo dice y se puede repetir', async ({ page }) => {
    await page.route('**/data/geo/countries.json', (r) => r.abort())
    await page.goto('./?indicador=esperanza-vida')
    await page.getByRole('button', { name: es.export.data }).click()
    await expect(page.getByText(es.export.csvFailed)).toBeVisible(LENTO)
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
