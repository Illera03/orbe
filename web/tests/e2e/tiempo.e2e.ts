import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from './mapa'

// Reproducción del año en el dock (INT-14).
const json = (ruta: string) => JSON.parse(readFileSync(new URL(ruta, import.meta.url), 'utf8'))
const es = json('../../src/i18n/es.json')
const vida = json('../../../data/catalog.json').indicators.find((i: { id: string }) => i.id === 'esperanza-vida')

const controles = (page: Page) => {
  const dock = page.getByRole('region', { name: es.dock.title })
  return {
    play: dock.getByRole('button', { name: es.dock.play }),
    velocidad: dock.getByRole('button', { name: /×$/ }),
    año: dock.getByRole('slider', { name: es.dock.year }),
    estado: dock.getByRole('status'),
  }
}
const historial = (page: Page) => page.evaluate(() => history.length)

test('reproduce a 2×, pausa con Espacio y deja una sola entrada en el historial', async ({ page }) => {
  await page.goto('./?indicador=esperanza-vida&anio=2000')
  await expect(page.locator('#map')).toHaveAttribute('data-choropleth', 'esperanza-vida:2000', { timeout: 30_000 })
  const c = controles(page)
  await c.velocidad.click()
  await expect(c.velocidad).toHaveText('2×')

  await c.play.click()
  await expect(c.play).toHaveAttribute('aria-pressed', 'true')
  // Entrar en modo tiempo crea su propia entrada; desde ahí la reproducción solo reescribe la actual.
  await expect(page).toHaveURL(/modo=tiempo/)
  const antes = await historial(page)
  await expect.poll(async () => Number(await c.año.inputValue()), { timeout: 10_000 }).toBeGreaterThanOrEqual(2002)
  await expect(c.estado).toHaveText('')
  expect(await historial(page)).toBe(antes)

  await c.play.focus()
  await page.keyboard.press(' ')
  await expect(c.play).toHaveAttribute('aria-pressed', 'false')
  const año = await c.año.inputValue()
  expect(Number(año)).toBeGreaterThanOrEqual(2002)
  await expect(c.estado).toHaveText(es.dock.pausedAt.replace('{{year}}', año))
  await expect(page).toHaveURL(new RegExp(`anio=${año}`))
  expect(await historial(page)).toBe(antes + 1)

  // Espacio también reanuda.
  await page.keyboard.press(' ')
  await expect(c.play).toHaveAttribute('aria-pressed', 'true')
  await expect(c.estado).toHaveText('')
})

test('desde el último año vuelve al primero y se para al llegar al final', async ({ page }) => {
  const [primero, último] = vida.years as [number, number]
  await page.goto(`./?indicador=esperanza-vida&modo=tiempo&anio=${último - 1}`)
  await expect(page.locator('#map')).toHaveAttribute('data-choropleth', `esperanza-vida:${último - 1}`, { timeout: 30_000 })
  const c = controles(page)
  // Con modo=tiempo no arranca solo.
  await expect(c.play).toHaveAttribute('aria-pressed', 'false')
  await c.velocidad.click()
  await c.play.click()
  await expect(c.play).toHaveAttribute('aria-pressed', 'false', { timeout: 5_000 })
  await expect(c.año).toHaveValue(String(último))
  await expect(c.estado).toHaveText(es.dock.pausedAt.replace('{{year}}', String(último)))

  await c.play.click()
  await expect(c.play).toHaveAttribute('aria-pressed', 'true')
  expect(Number(await c.año.inputValue())).toBeLessThanOrEqual(primero + 1)
  await c.play.click()
})

// Arranca a 2× desde 2000 y espera a que la reproducción haya avanzado al menos un año.
async function reproducir(page: Page) {
  const c = controles(page)
  if ((await c.velocidad.textContent()) !== '2×') await c.velocidad.click()
  const desde = Number(await c.año.inputValue())
  await c.play.click()
  await expect(c.play).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(async () => Number(await c.año.inputValue()), { timeout: 10_000 }).toBeGreaterThan(desde)
  return c
}

// Tras parar, ni el año ni la URL se mueven (pasan más de dos pasos a 2×).
async function quieto(page: Page, año: string, url: string) {
  await page.waitForTimeout(1_500)
  await expect(controles(page).año).toHaveValue(año)
  expect(page.url()).toBe(url)
}

test('«atrás» durante la reproducción la para sin reescribir la entrada a la que vuelve', async ({ page }) => {
  await page.goto('./?indicador=esperanza-vida&anio=2000')
  await expect(page.locator('#map')).toHaveAttribute('data-choropleth', 'esperanza-vida:2000', { timeout: 30_000 })
  const c = await reproducir(page)
  await page.goBack()
  await expect(c.play).toHaveAttribute('aria-pressed', 'false')
  await expect(page).not.toHaveURL(/modo=tiempo/)
  await expect(page).toHaveURL(/anio=2000/)
  await expect(c.estado).toHaveText(es.dock.pausedAt.replace('{{year}}', '2000'))
  await quieto(page, '2000', page.url())
})

test('«atrás» a otra entrada en modo tiempo también para la reproducción', async ({ page }) => {
  await page.goto('./?indicador=esperanza-vida&anio=2000&modo=tiempo')
  await expect(page.locator('#map')).toHaveAttribute('data-choropleth', 'esperanza-vida:2000', { timeout: 30_000 })
  // Reproducir y pausar deja una entrada; reproducir otra vez y «atrás» vuelve a la de 2000, también en modo tiempo.
  const c = await reproducir(page)
  await c.play.click()
  await expect(c.play).toHaveAttribute('aria-pressed', 'false')
  await reproducir(page)
  await page.goBack()
  await expect(c.play).toHaveAttribute('aria-pressed', 'false')
  await expect(page).toHaveURL(/modo=tiempo/)
  await expect(page).toHaveURL(/anio=2000/)
  await quieto(page, '2000', page.url())
})

test('tocar el deslizador durante la reproducción la para con una sola entrada por gesto', async ({ page }) => {
  await page.goto('./?indicador=esperanza-vida&anio=2000&modo=tiempo')
  await expect(page.locator('#map')).toHaveAttribute('data-choropleth', 'esperanza-vida:2000', { timeout: 30_000 })

  // Con el teclado.
  let c = await reproducir(page)
  let antes = await historial(page)
  await c.año.focus()
  await page.keyboard.press('ArrowRight')
  await expect(c.play).toHaveAttribute('aria-pressed', 'false')
  let año = await c.año.inputValue()
  await expect(page).toHaveURL(new RegExp(`anio=${año}`))
  expect(await historial(page)).toBe(antes + 1)
  await quieto(page, año, page.url())

  // Con el puntero (clic en el centro de la pista).
  c = await reproducir(page)
  antes = await historial(page)
  await c.año.click()
  await expect(c.play).toHaveAttribute('aria-pressed', 'false')
  año = await c.año.inputValue()
  await expect(page).toHaveURL(new RegExp(`anio=${año}`))
  expect(await historial(page)).toBe(antes + 1)
  await quieto(page, año, page.url())
})
