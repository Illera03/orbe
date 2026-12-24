import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from './mapa'

test.use({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', reducedMotion: 'reduce' })

const es = JSON.parse(readFileSync(new URL('../../src/i18n/es.json', import.meta.url), 'utf8'))
const paises = JSON.parse(readFileSync(new URL('../../../data/geo/countries.json', import.meta.url), 'utf8'))

const mapa = (page: Page) => page.locator('#map')
const centro = async (page: Page) => {
  const caja = (await mapa(page).boundingBox())!
  return { x: caja.x + caja.width / 2, y: caja.y + caja.height / 2 }
}

test('como principal, tocar la burbuja en el mar elige su país', async ({ page }) => {
  const [lon, lat] = paises.find((p: { a3: string }) => p.a3 === 'PHL').point
  const ir = async (indicador: string) => {
    await page.goto(`./?indicador=${indicador}&anio=2000&proyeccion=plano&cam=${lon},${lat},1.5,0,0`)
    await expect(mapa(page)).toHaveAttribute('data-choropleth', `${indicador}:2000`, { timeout: 30_000 })
    await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
    const { x, y } = await centro(page)
    // Mar de Joló, a 7 px del punto de Filipinas: su burbuja mide unos 17 de diámetro.
    await page.mouse.click(x - 7, y)
  }
  // Sin burbujas, ahí no hay país.
  await ir('esperanza-vida')
  await expect(mapa(page)).not.toHaveAttribute('data-selected')
  await ir('poblacion')
  await expect(mapa(page)).toHaveAttribute('data-overlays', /^poblacion:[1-9]\d+$/)
  await expect(mapa(page)).toHaveAttribute('data-selected', 'PHL')
  // Leyenda de tamaños, sin la barra de color.
  const dock = page.getByRole('region', { name: es.dock.title })
  await expect(dock).toContainText('500 M')
  await expect(dock).toContainText(es.values.noData)
  await expect(dock.locator('.legend__bar')).toHaveCount(0)
})

for (const donde of ['capas', 'indicador'])
  test(`si countries.json falla, «Reintentar» trae las burbujas (${donde})`, async ({ page }) => {
    let fallar = true
    await page.route('**/data/geo/countries.json', (r) => (fallar ? r.fulfill({ status: 500 }) : r.continue()))
    await page.goto(`./?${donde}=poblacion&cam=79,22,2,0,0`)
    const aviso = page.getByRole('alert').filter({ hasText: es.loadError.message })
    await expect(aviso).toBeVisible({ timeout: 30_000 })
    if (donde === 'capas') {
      const leyenda = page.getByRole('region', { name: es.dock.legend })
      await expect(leyenda).toContainText(es.values.failed)
      await expect(leyenda).not.toContainText('500 M')
    }
    fallar = false
    await aviso.getByRole('button', { name: es.loadError.retry }).click()
    await expect(mapa(page)).toHaveAttribute('data-overlays', /^poblacion:[1-9]\d+$/, { timeout: 30_000 })
    await expect(aviso).toHaveCount(0)
    await expect(page.locator('.dock')).toContainText('500 M')
  })

test('si falla el principal, el tooltip del país conserva el superpuesto', async ({ page }) => {
  await page.route('**/data/indicators/esperanza-vida.json', (r) => r.fulfill({ status: 500 }))
  await page.goto('./?indicador=esperanza-vida&anio=1990&capas=poblacion&cam=79,22,2,0,0')
  await expect(mapa(page)).toHaveAttribute('data-overlays', /^poblacion:[1-9]\d+$/, { timeout: 30_000 })
  await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
  const { x, y } = await centro(page)
  await page.mouse.move(x, y)
  await expect(page.locator('.tooltip')).toHaveText(/^IndiaPoblación: .* habitantes en 1990$/)
})

test('superpuesta sigue a la coropleta, sobrevive al tema y se retira', async ({ page }) => {
  await page.goto('./?indicador=esperanza-vida&anio=1990&capas=poblacion&cam=79,22,2,0,0')
  await expect(mapa(page)).toHaveAttribute('data-overlays', /^poblacion:[1-9]\d+$/, { timeout: 30_000 })
  await expect(mapa(page)).toHaveAttribute('data-choropleth', 'esperanza-vida:1990', { timeout: 30_000 })
  await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
  // El tooltip del país da los dos valores.
  const { x, y } = await centro(page)
  await page.mouse.move(x, y)
  await expect(page.locator('.tooltip')).toContainText('India')
  await expect(page.locator('.tooltip')).toContainText(/en 1990Población: .* habitantes en 1990/)

  await page.getByRole('button', { name: es.topbar.themes.light }).click()
  await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
  await expect(mapa(page)).toHaveAttribute('data-overlays', /^poblacion:[1-9]\d+$/)
  await page.mouse.click(x, y)
  await expect(mapa(page)).toHaveAttribute('data-selected', 'IND')

  await page.evaluate(() => {
    history.pushState(null, '', `${location.pathname}?indicador=esperanza-vida&anio=1990`)
    dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect(mapa(page)).not.toHaveAttribute('data-overlays', { timeout: 30_000 })
  await expect(mapa(page)).toHaveAttribute('data-choropleth', 'esperanza-vida:1990')
})
