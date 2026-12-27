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
  expect((await boton.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await contexto.close()
})
