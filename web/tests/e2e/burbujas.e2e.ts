import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from './mapa'

test.use({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', reducedMotion: 'reduce' })

const es = JSON.parse(readFileSync(new URL('../../src/i18n/es.json', import.meta.url), 'utf8'))
const catalogo = JSON.parse(readFileSync(new URL('../../../data/catalog.json', import.meta.url), 'utf8'))
const paises = JSON.parse(readFileSync(new URL('../../../data/geo/countries.json', import.meta.url), 'utf8'))

/** Población en burbujas, sin depender de cómo esté publicada en el catálogo. */
const enBurbujas = (page: Page) =>
  page.route('**/data/catalog.json', (r) =>
    r.fulfill({
      json: {
        ...catalogo,
        indicators: catalogo.indicators.map((i: { id: string }) => (i.id === 'poblacion' ? { ...i, layer: 'bubbles' } : i)),
      },
    }),
  )

const mapa = (page: Page) => page.locator('#map')
const centro = async (page: Page) => {
  const caja = (await mapa(page).boundingBox())!
  return { x: caja.x + caja.width / 2, y: caja.y + caja.height / 2 }
}

test('como principal, tocar la burbuja en el mar elige su país', async ({ page }) => {
  await enBurbujas(page)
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
})

test('superpuesta sigue a la coropleta, sobrevive al tema y se retira', async ({ page }) => {
  await enBurbujas(page)
  await page.goto('./?indicador=esperanza-vida&anio=1990&capas=poblacion&cam=79,22,2,0,0')
  await expect(mapa(page)).toHaveAttribute('data-overlays', /^poblacion:[1-9]\d+$/, { timeout: 30_000 })
  await expect(mapa(page)).toHaveAttribute('data-choropleth', 'esperanza-vida:1990', { timeout: 30_000 })
  await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })

  await page.getByRole('button', { name: es.topbar.themes.light }).click()
  await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
  await expect(mapa(page)).toHaveAttribute('data-overlays', /^poblacion:[1-9]\d+$/)
  const { x, y } = await centro(page)
  await page.mouse.click(x, y)
  await expect(mapa(page)).toHaveAttribute('data-selected', 'IND')

  await page.evaluate(() => {
    history.pushState(null, '', `${location.pathname}?indicador=esperanza-vida&anio=1990`)
    dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect(mapa(page)).not.toHaveAttribute('data-overlays', { timeout: 30_000 })
  await expect(mapa(page)).toHaveAttribute('data-choropleth', 'esperanza-vida:1990')
})
