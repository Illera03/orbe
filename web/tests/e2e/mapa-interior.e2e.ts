import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, test } from './mapa'

const json = (ruta: string) => JSON.parse(readFileSync(new URL(ruta, import.meta.url), 'utf8'))
const es = json('../../src/i18n/es.json')
const fuentes = json('../../../data/countries/map.json').sources
const LENTO = { timeout: 20_000 }

test.beforeEach(async ({ page }) => {
  test.setTimeout(60_000)
  // El mapa base no hace falta aquí.
  await page.route('**/tiles.openfreemap.org/**', (r) => r.abort())
})

const seccion = (page: Page) => page.locator('.country__map')
const provincia = (page: Page, nombre: string) => seccion(page).locator(`path[aria-label="${nombre}"]`)
const aviso = (page: Page) => page.getByRole('alert').filter({ hasText: es.loadError.message })

/** Trazos con superficie: un SVG vacío o con todo fuera del marco no cuenta como dibujo. */
async function comprobarDibujo(page: Page, provincias: number) {
  const svg = seccion(page).locator('svg')
  await expect(svg).toBeVisible(LENTO)
  const visibles = await svg.evaluate((el) => {
    const marco = el.getBoundingClientRect()
    return [...el.querySelectorAll('path[aria-label]')].filter((p) => {
      const c = p.getBoundingClientRect()
      return c.width > 0 && c.height > 0 && c.left >= marco.left && c.right <= marco.right && c.top >= marco.top && c.bottom <= marco.bottom
    }).length
  })
  expect(visibles).toBe(provincias)
}

/** Ningún nombre de ciudad cortado por el marco ni encima de otro. */
async function comprobarEtiquetas(page: Page) {
  const { marco, cajas } = await seccion(page)
    .locator('svg')
    .evaluate((el) => {
      const caja = (e: Element) => {
        const { left, right, top, bottom } = e.getBoundingClientRect()
        return { texto: e.textContent, left, right, top, bottom }
      }
      return { marco: caja(el), cajas: [...el.querySelectorAll('text')].map(caja) }
    })
  expect(cajas.length).toBeGreaterThan(3)
  for (const [i, a] of cajas.entries()) {
    expect(a.left >= marco.left - 1 && a.right <= marco.right + 1, `${a.texto} cortada`).toBe(true)
    // Las cajas de texto incluyen aire arriba y abajo: se descuentan 2 px.
    for (const b of cajas.slice(i + 1))
      expect(a.left < b.right && b.left < a.right && a.top + 2 < b.bottom - 2 && b.top + 2 < a.bottom - 2, `${a.texto} pisa ${b.texto}`).toBe(false)
  }
}

async function sinErroresAxe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).include('.country').analyze()
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])
}

test.describe('mapa interior en escritorio', () => {
  test.use({ viewport: { width: 1280, height: 800 }, locale: 'es-ES' })

  test('dibuja provincias y ciudades, dice la provincia señalada y tiene alternativa en texto', async ({ page }) => {
    let soltar = () => {}
    const espera = new Promise<void>((r) => (soltar = r))
    await page.route('**/data/countries/map/ESP.json', async (r) => {
      await espera
      await r.continue()
    })
    await page.goto('./?pais=ESP&idioma=es')
    await expect(seccion(page)).toBeVisible(LENTO)
    // Lo que se mide es la llegada de los datos, no la de la fuente.
    await page.evaluate(() => document.fonts.ready)
    const antes = (await seccion(page).boundingBox())!.height
    soltar()
    await comprobarDibujo(page, 52)
    expect(Math.abs((await seccion(page).boundingBox())!.height - antes)).toBeLessThan(1)
    await comprobarEtiquetas(page)

    await provincia(page, 'Badajoz').hover()
    await expect(seccion(page).locator('.country__map-name')).toHaveText('Badajoz')
    await page.locator('#country-title').hover()
    await expect(seccion(page).locator('.country__map-name')).toHaveText(es.country.map.hint)

    await expect(seccion(page).getByRole('img', { name: /^España: mapa con / })).toBeVisible()
    const ciudades = seccion(page).locator('summary').first()
    await ciudades.focus()
    await page.keyboard.press('Enter')
    await expect(seccion(page).getByRole('listitem')).toHaveCount(10)
    await expect(seccion(page).getByRole('listitem').first()).toHaveText(/^Madrid \(capital\), población: 3\.\d{3}\.\d{3}$/)
    await sinErroresAxe(page)
    await page.locator('.country__sources summary').click()
    for (const { license } of fuentes) await expect(page.locator('.country__sources')).toContainText(license.attribution)
  })

  test('el mapa de un país lento no aparece en la ficha del siguiente', async ({ page }) => {
    let soltar = () => {}
    const espera = new Promise<void>((r) => (soltar = r))
    await page.route('**/data/countries/map/ESP.json', async (r) => {
      await espera
      await r.continue()
    })
    const pedido = page.waitForRequest('**/data/countries/map/ESP.json')
    await page.goto('./?pais=ESP&idioma=es')
    await pedido
    await page.getByRole('combobox', { name: es.search.label }).fill('francia')
    await expect(page.getByRole('option').first()).toHaveText('Francia')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(seccion(page).locator('text', { hasText: 'París' })).toBeVisible(LENTO)
    const llegada = page.waitForResponse('**/data/countries/map/ESP.json')
    soltar()
    await (await llegada).finished()
    await page.evaluate(() => new Promise(requestAnimationFrame))
    await expect(seccion(page).getByRole('img', { name: /^Francia: / })).toBeVisible()
    await expect(seccion(page).locator('text', { hasText: 'Madrid' })).toHaveCount(0)
  })

  test('si falla, el resto sigue y «Reintentar» lo recupera; sin fichero no hay sección ni aviso', async ({ page }) => {
    await page.route('**/data/countries/map/ESP.json', (r) => r.fulfill({ status: 500 }))
    await page.goto('./?pais=ESP&idioma=es')
    await expect(aviso(page)).toBeVisible(LENTO)
    await expect(page.locator('.country__facts')).toContainText('Madrid')
    await expect(seccion(page)).toContainText(es.values.failed)
    await page.unroute('**/data/countries/map/ESP.json')
    await aviso(page).getByRole('button', { name: es.loadError.retry }).click()
    await comprobarDibujo(page, 52)
    await expect(aviso(page)).toHaveCount(0)

    await page.route('**/data/countries/map/FRA.json', (r) => r.fulfill({ status: 404 }))
    await page.goto('./?pais=FRA&idioma=es')
    await expect(page.locator('.country__plot svg').first()).toBeAttached(LENTO)
    await expect(seccion(page)).toHaveCount(0)
    await expect(aviso(page)).toHaveCount(0)
  })
})

test.describe('mapa interior en móvil', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, locale: 'es-ES', colorScheme: 'light' })

  test('Rusia se dibuja entera, sin etiquetas cortadas, y un toque dice la zona', async ({ page }) => {
    const pedidos: string[] = []
    page.on('request', (r) => r.url().includes('/countries/map/') && pedidos.push(r.url()))
    await page.goto('./?pais=RUS&idioma=es')
    await seccion(page).scrollIntoViewIfNeeded()
    await comprobarDibujo(page, 85)
    await comprobarEtiquetas(page)
    expect(pedidos).toHaveLength(1)
    await page.locator('.country__handle').press('ArrowUp')
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
    await provincia(page, 'Krasnoyarsk').tap()
    await expect(seccion(page).locator('.country__map-name')).toHaveText('Krasnoyarsk')
    await sinErroresAxe(page)
  })
})
