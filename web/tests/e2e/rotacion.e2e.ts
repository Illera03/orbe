import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, pararRotacion, test } from './mapa'

const es = JSON.parse(readFileSync(new URL('../../src/i18n/es.json', import.meta.url), 'utf8'))
const mapa = (page: Page) => page.locator('#map')

/** Deja el globo girando y con fotogramas de sobra: el giro no espera a las teselas ni a la red. */
async function entrar(page: Page) {
  await page.goto('./')
  await expect(mapa(page)).toHaveAttribute('data-spinning', '')
  await page.evaluate(async () => {
    for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame)
  })
}

/** Longitud del centro con el mapa en reposo; la de partida es 0 (`createMap`). */
async function longitud(page: Page) {
  const quieto = page.locator('#map[data-idle]')
  return Number((await quieto.getAttribute('data-camera', { timeout: 30_000 }))!.split(',')[0])
}

/** Sigue donde estaba un segundo después: `data-camera` se reescribe en cada reposo y falta `data-idle` si se mueve. */
async function quieta(page: Page) {
  const antes = await longitud(page)
  await page.waitForTimeout(1000)
  expect(await longitud(page)).toBe(antes)
}

test.describe('rotación de entrada', () => {
  test.use({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', reducedMotion: 'no-preference', girar: true })

  test('se para del todo al arrastrar', async ({ page }) => {
    await entrar(page)
    await page.mouse.move(640, 400)
    await page.mouse.down()
    await page.mouse.move(600, 380, { steps: 5 })
    await page.mouse.up()
    await expect(mapa(page)).not.toHaveAttribute('data-spinning')
    // Tras la inercia del arrastre, quieto: no vuelve a girar.
    await quieta(page)
  })

  test('gira al entrar y se para con una tecla sobre el mapa', async ({ page }) => {
    await entrar(page)
    await pararRotacion(page)
    expect(await longitud(page)).toBeGreaterThan(0)
  })

  test('se para al buscar', async ({ page }) => {
    await page.goto('./')
    await expect(mapa(page)).toHaveAttribute('data-spinning', '')
    const caja = page.getByRole('combobox', { name: es.search.label })
    await caja.focus()
    // `fill` enfoca y luego pide al navegador que inserte el texto; WebKit perdió una vez esa orden y la página no
    // recibió nada (#149). Aquí el texto entra en un solo paso; la escritura del buscador la prueba buscador.e2e.ts.
    await caja.evaluate((el) => {
      // El setter del prototipo: con `el.value =` React no ve el cambio.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, 'japon')
      el.dispatchEvent(new InputEvent('input', { bubbles: true }))
    })
    await expect(caja).toHaveValue('japon')
    await page.getByRole('option', { name: 'Japón' }).click()
    await expect(mapa(page)).not.toHaveAttribute('data-spinning')
  })

  test('se para con el botón de plano', async ({ page }) => {
    await entrar(page)
    await page.getByRole('group', { name: es.topbar.projection }).getByRole('button', { name: es.topbar.projections.mercator }).click()
    await expect(mapa(page)).not.toHaveAttribute('data-spinning')
  })
})

test.describe('con movimiento reducido', () => {
  test.use({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', reducedMotion: 'reduce', girar: true })

  test('no gira', async ({ page }) => {
    await page.goto('./')
    await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
    await expect(page.locator('#map')).not.toHaveAttribute('data-spinning')
    expect(await longitud(page)).toBe(0)
    await quieta(page)
  })
})

test.describe('contador de fps', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('solo con ?fps=1, y mide', async ({ page }) => {
    await page.goto('./')
    await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
    await expect(page.locator('.fps-meter')).toHaveCount(0)
    await page.goto('./?fps=1')
    const contador = page.locator('.fps-meter')
    await expect(contador).toBeVisible()
    await expect(contador).toHaveAttribute('data-fps', /^\d+$/, { timeout: 5_000 })
    await expect(contador).toHaveText(/^\d+ fps · \d+ act\.\/s$/)
  })

  // Enlace de la medida en móvil (D42). `?indicador=` lo lee initIndicator desde la interfaz (INT-4).
  test('convive con la coropleta, no tapa la barra y no repinta el mapa', async ({ page }) => {
    // Cuenta las llamadas de dibujo de WebGL: con el mapa quieto no debe haber ninguna aunque el contador mida.
    await page.addInitScript(() => {
      const w = window as unknown as { draws: number }
      w.draws = 0
      for (const name of ['drawElements', 'drawArrays'] as const) {
        const proto = WebGL2RenderingContext.prototype as unknown as Record<string, (...a: unknown[]) => void>
        const original = proto[name]
        proto[name] = function (this: unknown, ...args: unknown[]) {
          w.draws++
          return original.apply(this, args)
        }
      }
    })
    await page.goto('./?fps=1&indicador=esperanza-vida')
    await expect(page.locator('#map')).toHaveAttribute('data-choropleth', /^esperanza-vida:\d{4}$/, { timeout: 30_000 })
    await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
    const contador = page.locator('.fps-meter')
    await expect(contador).toHaveAttribute('data-fps', /^\d+$/, { timeout: 5_000 })

    const caja = (await contador.boundingBox())!
    const barra = (await page.locator('.topbar').boundingBox())!
    expect(caja.y).toBeGreaterThanOrEqual(barra.y + barra.height)
    expect(caja.x).toBeGreaterThan(375 / 2)

    const draws = () => page.evaluate(() => (window as unknown as { draws: number }).draws)
    const antes = await draws()
    expect(antes).toBeGreaterThan(0)
    await page.waitForTimeout(2000)
    expect(await draws()).toBe(antes)
  })
})
