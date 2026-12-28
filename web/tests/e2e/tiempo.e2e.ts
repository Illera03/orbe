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

/**
 * Carga el mapa y congela el reloj de la página (fixture `page.clock`): la reproducción solo avanza con `pasos`, así que
 * el año no depende de lo que tarde el equipo. Sin fotogramas entre pasos, tampoco se satura con WebGL por software.
 */
async function cargar(page: Page, consulta: string, año: number) {
  await page.clock.install()
  await page.goto(`./?indicador=esperanza-vida&anio=${año}${consulta}`)
  await expect(page.locator('#map')).toHaveAttribute('data-choropleth', `esperanza-vida:${año}`, { timeout: 30_000 })
  // Con margen: el reloj sigue corriendo hasta que llega la orden y pauseAt no puede ir hacia atrás.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 60_000)
  const c = controles(page)
  await c.velocidad.click()
  await expect(c.velocidad).toHaveText('2×')
  return c
}

/** Avanza el reloj `n` intervalos de la reproducción a 2× (medio segundo cada uno). */
async function pasos(page: Page, n: number) {
  for (let i = 0; i < n; i++) await page.clock.fastForward(500)
}

async function reproducir(page: Page) {
  const c = controles(page)
  const desde = Number(await c.año.inputValue())
  await c.play.click()
  await expect(c.play).toHaveAttribute('aria-pressed', 'true')
  await pasos(page, 2)
  await expect(c.año).toHaveValue(String(desde + 2))
}

// Tras parar, ni el año ni la URL se mueven aunque pasen más pasos.
async function quieto(page: Page, año: string) {
  const url = page.url()
  await pasos(page, 3)
  await expect(controles(page).año).toHaveValue(año)
  expect(page.url()).toBe(url)
}

test('reproduce a 2×, pausa con Espacio y deja una sola entrada en el historial', { tag: '@esencial' }, async ({ page }) => {
  const c = await cargar(page, '', 2000)

  await c.play.click()
  await expect(c.play).toHaveAttribute('aria-pressed', 'true')
  // Entrar en modo tiempo crea su propia entrada; desde ahí la reproducción solo reescribe la actual.
  await expect(page).toHaveURL(/modo=tiempo/)
  const antes = await historial(page)
  await pasos(page, 2)
  await expect(c.año).toHaveValue('2002')
  await expect(c.estado).toHaveText('')
  expect(await historial(page)).toBe(antes)

  await c.play.focus()
  await page.keyboard.press(' ')
  await expect(c.play).toHaveAttribute('aria-pressed', 'false')
  await expect(c.estado).toHaveText(es.dock.pausedAt.replace('{{year}}', '2002'))
  await expect(page).toHaveURL(/anio=2002/)
  expect(await historial(page)).toBe(antes + 1)

  // Espacio también reanuda.
  await page.keyboard.press(' ')
  await expect(c.play).toHaveAttribute('aria-pressed', 'true')
  await expect(c.estado).toHaveText('')
})

test('desde el último año vuelve al primero y se para al llegar al final', async ({ page }) => {
  const [primero, último] = vida.years as [number, number]
  const c = await cargar(page, '&modo=tiempo', último - 1)
  // Con modo=tiempo no arranca solo.
  await expect(c.play).toHaveAttribute('aria-pressed', 'false')
  await c.play.click()
  await expect(c.play).toHaveAttribute('aria-pressed', 'true')
  await pasos(page, 1)
  await expect(c.play).toHaveAttribute('aria-pressed', 'false')
  await expect(c.año).toHaveValue(String(último))
  await expect(c.estado).toHaveText(es.dock.pausedAt.replace('{{year}}', String(último)))

  await c.play.click()
  await expect(c.play).toHaveAttribute('aria-pressed', 'true')
  await expect(c.año).toHaveValue(String(primero))
  await pasos(page, 1)
  await expect(c.año).toHaveValue(String(primero + 1))
})

test('«atrás» durante la reproducción la para sin reescribir la entrada a la que vuelve', async ({ page }) => {
  const c = await cargar(page, '', 2000)
  await reproducir(page)
  await page.goBack()
  await expect(c.play).toHaveAttribute('aria-pressed', 'false')
  await expect(page).not.toHaveURL(/modo=tiempo/)
  await expect(page).toHaveURL(/anio=2000/)
  await expect(c.estado).toHaveText(es.dock.pausedAt.replace('{{year}}', '2000'))
  await quieto(page, '2000')
})

test('«atrás» a otra entrada en modo tiempo también para la reproducción', async ({ page }) => {
  const c = await cargar(page, '&modo=tiempo', 2000)
  // Reproducir y pausar deja una entrada; reproducir otra vez y «atrás» vuelve a la de 2000, también en modo tiempo.
  await reproducir(page)
  await c.play.click()
  await expect(c.play).toHaveAttribute('aria-pressed', 'false')
  await reproducir(page)
  await page.goBack()
  await expect(c.play).toHaveAttribute('aria-pressed', 'false')
  await expect(page).toHaveURL(/modo=tiempo/)
  await expect(page).toHaveURL(/anio=2000/)
  await quieto(page, '2000')
})

test('tocar el deslizador durante la reproducción la para con una sola entrada por gesto', async ({ page }) => {
  const c = await cargar(page, '&modo=tiempo', 2000)

  // Con el teclado.
  await reproducir(page)
  let antes = await historial(page)
  await c.año.focus()
  await page.keyboard.press('ArrowRight')
  await expect(c.play).toHaveAttribute('aria-pressed', 'false')
  await expect(c.año).toHaveValue('2003')
  await expect(page).toHaveURL(/anio=2003/)
  expect(await historial(page)).toBe(antes + 1)
  await quieto(page, '2003')

  // Con el puntero (clic en el centro de la pista).
  await reproducir(page)
  antes = await historial(page)
  await c.año.click()
  await expect(c.play).toHaveAttribute('aria-pressed', 'false')
  const año = await c.año.inputValue()
  await expect(page).toHaveURL(new RegExp(`anio=${año}`))
  expect(await historial(page)).toBe(antes + 1)
  await quieto(page, año)
})

test.describe('móvil apaisado', () => {
  test.use({ viewport: { width: 667, height: 375 }, isMobile: true, hasTouch: true })

  test('abrir el catálogo o la clasificación les deja el sitio de la leyenda y pausa', async ({ page }) => {
    await page.goto('./?indicador=esperanza-vida&anio=1960')
    const { play } = controles(page)
    for (const [boton, filas, minimo] of [['.catalog__toggle', '.catalog__option', 1], ['.ranking__toggle', '.ranking__row', 3]] as const) {
      await play.click()
      await expect(play).toHaveAttribute('aria-pressed', 'true')
      await page.locator(boton).click()
      await expect(page.locator('.dock')).toBeHidden()
      await expect(page.locator('.year__button').first()).toHaveAttribute('aria-pressed', 'false')
      await expect(page.locator(boton)).toBeFocused()
      await expect(page.locator(filas).nth(minimo - 1)).toBeInViewport({ ratio: 1 })
      await page.keyboard.press('Escape')
      await expect(page.locator(boton)).toBeFocused()
      await expect(play).toHaveAttribute('aria-pressed', 'false')
    }

    // En vertical caben los dos: al girar el móvil, el deslizador no se quita mientras tenga el foco.
    await page.setViewportSize({ width: 375, height: 812 })
    await page.locator('.catalog__toggle').click()
    const { año } = controles(page)
    await año.focus()
    await page.setViewportSize({ width: 667, height: 375 })
    await expect(año).toBeFocused()
    await expect(año).toBeVisible()
  })
})
