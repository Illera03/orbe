import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from './mapa'

const json = (ruta: string) => JSON.parse(readFileSync(new URL(ruta, import.meta.url), 'utf8'))
const es = json('../../src/i18n/es.json')
const en = json('../../src/i18n/en.json')

async function sinErroresAxe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])
}

const ficha = (page: Page, nombre: RegExp) => page.getByRole('complementary', { name: nombre })

/**
 * Pulsa el mapa en `punto` hasta que haya país y, tras el vuelo, pulsa el centro del hueco libre (`libre`): si el país
 * quedó encuadrado fuera del panel o por encima de la hoja, ahí sigue estando el mismo país.
 */
async function elegirEnMapa(page: Page, pulsar: (x: number, y: number) => Promise<void>, libre: { x: number; y: number }) {
  await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
  const m = (await page.locator('#map').boundingBox())!
  await pulsar(m.x + m.width / 2, m.y + m.height / 2)
  await expect(page.locator('#map')).toHaveAttribute('data-selected', /^[A-Z]{3}$/)
  const a3 = (await page.locator('#map').getAttribute('data-selected'))!
  await expect(page.getByRole('complementary')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`pais=${a3}`))
  await expect.poll(async () => Number((await page.locator('#map[data-idle]').getAttribute('data-camera'))!.split(',')[2]), {
    timeout: 30_000,
  }).toBeGreaterThan(2.5)
  await pulsar(libre.x, libre.y)
  await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
  await expect(page.locator('#map')).toHaveAttribute('data-selected', a3)
}

test.describe('ficha de país en escritorio', () => {
  test.use({ viewport: { width: 1280, height: 800 }, locale: 'es-ES' })

  test('se abre con `pais` en la URL, con bandera y nombre local, y Esc la cierra', async ({ page }) => {
    await page.goto('./?pais=ESP&idioma=es&indicador=esperanza-vida')
    const panel = ficha(page, /^(Reino de )?España$/)
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('heading', { level: 2 })).toBeFocused()
    await expect(panel.locator('p[lang="es"]')).toHaveText('España')
    await expect.poll(() => panel.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    // Sustituye a la clasificación mientras está abierta (D53).
    await expect(page.getByRole('region', { name: es.ranking.title })).toBeHidden()
    await sinErroresAxe(page)

    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(page).not.toHaveURL(/pais=/)
    await expect(page.getByRole('region', { name: es.ranking.title })).toBeVisible()
  })

  test('un clic en el mapa la abre y el país queda encuadrado fuera del panel', async ({ page }) => {
    await page.goto('./?idioma=es')
    // Relleno simétrico del encuadre (countryPadding): el centro libre es el del lienzo en x; en y, entre barra y pie.
    await elegirEnMapa(page, (x, y) => page.mouse.click(x, y), { x: 640, y: (88 + 800 - 32) / 2 })
  })

  test('el buscador la abre y el botón de cerrar devuelve el foco', async ({ page }) => {
    await page.goto('./?idioma=en')
    const caja = page.getByRole('combobox', { name: en.search.label })
    await caja.fill('japan')
    await expect(page.getByRole('option').first()).toHaveText('Japan')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    const panel = ficha(page, /^Japan$/)
    await expect(panel).toBeVisible()
    await expect(panel.locator('p[lang="ja"]')).toHaveText('日本')
    await expect(page).toHaveURL(/pais=JPN/)
    await panel.getByRole('button', { name: en.country.close }).click()
    await expect(panel).toHaveCount(0)
    await expect(caja).toBeFocused()
  })

  test('si falla facts.json, aviso global con reintento', async ({ page }) => {
    await page.route('**/data/countries/facts.json', (r) => r.fulfill({ status: 500 }))
    await page.goto('./?pais=ESP&idioma=es')
    const aviso = page.getByRole('alert').filter({ hasText: es.loadError.message })
    await expect(aviso).toBeVisible()
    await page.unroute('**/data/countries/facts.json')
    await aviso.getByRole('button', { name: es.loadError.retry }).click()
    await expect(ficha(page, /^(Reino de )?España$/)).toBeVisible()
    await expect(page.getByText(es.loadError.message)).toHaveCount(0)
  })
})

test.describe('ficha de país en móvil', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, locale: 'es-ES' })

  test('un toque en el mapa la abre y el país queda por encima de la hoja', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'Playwright no emula isMobile en WebKit de escritorio')
    await page.goto('./?idioma=es')
    // Hueco libre: entre la barra (88 px) y la hoja a media altura más su margen (406 + 16 px).
    await elegirEnMapa(page, (x, y) => page.touchscreen.tap(x, y), { x: 375 / 2, y: (88 + 812 - 406 - 16) / 2 })
  })

  test('hoja inferior con asa de tres posiciones por botón y teclado', async ({ page }) => {
    await page.goto('./?pais=ESP&idioma=es&indicador=esperanza-vida')
    const panel = ficha(page, /^(Reino de )?España$/)
    await expect(panel).toBeVisible()
    await expect(panel).toHaveAttribute('data-snap', 'half')
    // Oculta catálogo y clasificación.
    await expect(page.getByRole('region', { name: es.ranking.title })).toBeHidden()
    await expect(page.locator('.sidebar')).toBeHidden()
    const caja = (await panel.boundingBox())!
    expect(caja.y + caja.height).toBeLessThanOrEqual(812)
    await sinErroresAxe(page)

    // Teclado: Intro como botón y flechas. (WebKit no enfoca los botones al pulsarlos.)
    await panel.getByRole('button', { name: es.country.sheet.full }).focus()
    await page.keyboard.press('Enter')
    await expect(panel).toHaveAttribute('data-snap', 'full')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(panel).toHaveAttribute('data-snap', 'peek')
    // Toque: de asomada a media.
    await panel.getByRole('button', { name: es.country.sheet.half }).tap()
    await expect(panel).toHaveAttribute('data-snap', 'half')
    // Gesto: arrastrar el asa hacia arriba la lleva a la posición más cercana, la casi completa.
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
    const asa = (await panel.getByRole('button', { name: es.country.sheet.full }).boundingBox())!
    await page.mouse.move(asa.x + asa.width / 2, asa.y + asa.height / 2)
    await page.mouse.down()
    await page.mouse.move(asa.x + asa.width / 2, asa.y - 300, { steps: 10 })
    await page.mouse.up()
    await expect(panel).toHaveAttribute('data-snap', 'full')
  })
})
