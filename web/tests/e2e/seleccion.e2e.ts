import type { Page } from '@playwright/test'
import { expect, test } from './mapa'

const mapa = async (page: Page) => (await page.locator('#map').boundingBox())!

test.describe('selección de país en escritorio', () => {
  // MapLibre no aplica inercia con movimiento reducido: sin esto, según el ritmo de los eventos, el globo seguía girando
  // al soltar (hasta 50° de longitud) y el centro acababa en el mar.
  test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })

  test('arrastrar o pulsar fuera de un país no selecciona; un clic en un país sí', async ({ page }) => {
    await page.goto('./')
    await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
    const m = await mapa(page)
    const centro = { x: m.x + m.width / 2, y: m.y + m.height / 2 }

    // Arrastre que empieza y acaba sobre tierra (la cámara inicial mira a lon 0, lat 20: el Sáhara).
    await page.mouse.move(centro.x, centro.y)
    await page.mouse.down()
    await page.mouse.move(centro.x + 60, centro.y, { steps: 5 })
    await page.mouse.move(centro.x, centro.y, { steps: 5 })
    await page.mouse.up()
    await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
    await expect(page.locator('#map')).not.toHaveAttribute('data-selected')

    // Fuera del globo no hay país.
    await page.mouse.click(m.x + m.width - 20, centro.y)
    await expect(page.locator('#map')).not.toHaveAttribute('data-selected')

    // MapLibre decide el `mouseenter` con cada `mousemove`: se insiste por si el primero llega con el mapa aún pintando.
    let paso = 0
    await expect
      .poll(async () => {
        await page.mouse.move(centro.x + (paso++ % 2), centro.y)
        return page.locator('#map canvas').evaluate((c) => getComputedStyle(c).cursor)
      })
      .toBe('pointer')
    await page.mouse.click(centro.x, centro.y)
    await expect(page.locator('#map')).toHaveAttribute('data-selected', /^[A-Z]{3}$/)
    await expect(page).toHaveURL(/[?&]pais=[A-Z]{3}/)
  })
})

test.describe('selección de país en táctil', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('un toque selecciona el país y no abre el tooltip', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'Playwright no emula isMobile en WebKit de escritorio')
    await page.goto('./?indicador=esperanza-vida')
    await page.locator('#map[data-choropleth]').waitFor({ timeout: 30_000 })
    await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
    const m = await mapa(page)
    await page.touchscreen.tap(m.x + m.width / 2, m.y + m.height / 2)
    await expect(page.locator('#map')).toHaveAttribute('data-selected', /^[A-Z]{3}$/)
    await expect(page.locator('.tooltip')).toHaveCount(0)
  })
})
