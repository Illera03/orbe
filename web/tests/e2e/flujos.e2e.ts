import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, test } from './mapa'

const json = (ruta: string) => JSON.parse(readFileSync(new URL(ruta, import.meta.url), 'utf8'))
const es = json('../../src/i18n/es.json')
const capa = json('../../../data/layers.json').layers.find((l: { kind: string }) => l.kind === 'flows')
const LENTO = { timeout: 30_000 }

// El arco de Argelia a Francia pasa por el centro de la vista, en el Mediterráneo; el último no toca Francia.
const FLUJOS = [['BRA', 'NGA', 5_000_000], ['DZA', 'FRA', 3_000_000], ['ESP', 'DEU', 2_000_000]]
const MEDIO = [2.7, 37.05]
const ARCO = 'Argelia → Francia'

async function abrir(page: Page, consulta: string, [lon, lat] = MEDIO) {
  await page.route(`**/data/${capa.data.file}`, (r) => r.fulfill({ json: FLUJOS }))
  await page.goto(`./?capas=${capa.id}&cam=${lon},${lat},2.5,0,0${consulta}`)
  await expect(page.locator('#map')).toHaveAttribute('data-overlays', new RegExp(`${capa.id}:[1-9]`), LENTO)
  await page.locator('#map[data-idle]').waitFor(LENTO)
  const caja = (await page.locator('#map').boundingBox())!
  return { x: caja.x + caja.width / 2, y: caja.y + caja.height / 2 }
}

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])
}

test.describe('flujos en escritorio', () => {
  test.use({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', reducedMotion: 'reduce' })

  for (const proyeccion of ['globo', 'plano'])
    test(`en ${proyeccion}: tooltip del arco, y al reproducir el tiempo no cambian`, async ({ page }) => {
      const { x, y } = await abrir(page, `&indicador=esperanza-vida&anio=2000&proyeccion=${proyeccion}`)
      await expect(page.locator('#map')).toHaveAttribute('data-choropleth', 'esperanza-vida:2000', LENTO)
      const vistos = await page.locator('#map').getAttribute('data-overlays')
      await page.mouse.move(x, y)
      for (const texto of [ARCO, '3.000.000']) await expect(page.locator('.tooltip')).toContainText(texto)

      const dock = page.getByRole('region', { name: es.dock.title })
      const play = dock.getByRole('button', { name: es.dock.play })
      await play.click()
      await expect(dock.getByRole('slider', { name: es.dock.year })).not.toHaveValue('2000', LENTO)
      await play.click()
      await page.locator('#map[data-idle]').waitFor(LENTO)
      await expect(page.locator('#map')).toHaveAttribute('data-overlays', vistos!)
      for (const texto of ['datos de 2024', 'Los 50 mayores del mundo']) await expect(dock).toContainText(texto)
      await page.mouse.move(x, y)
      await expect(page.locator('.tooltip')).toContainText(ARCO)
    })

  test('con país: su ficha vuelve al cerrar la del arco, que sigue a la vista, y la tabla dice lo mismo', async ({ page }) => {
    const { x, y } = await abrir(page, '&pais=FRA')
    await expect(page.getByRole('region', { name: es.dock.legend })).toContainText('Hasta 15 con destino en el país elegido')
    const pais = page.getByRole('complementary', { name: /Franc/ }).filter({ has: page.locator('.country__handle') })
    await expect(pais).toHaveCount(1)
    await page.mouse.click(x, y)
    const arco = page.getByRole('complementary', { name: ARCO })
    await expect(arco).toContainText('3.000.000')
    await expect(arco.getByRole('heading')).toBeFocused()
    await expect(page.getByRole('complementary')).toHaveCount(1)
    await expect(page.locator('#map')).toHaveAttribute('data-selected', 'FRA')
    await expect(page).toHaveURL(/pais=FRA/)
    await axe(page)

    await page.keyboard.press('Escape')
    await expect(arco).toHaveCount(0)
    await expect(pais).toHaveCount(1)
    await page.goBack()
    await expect(arco).toBeVisible()
    await page.goBack()
    await expect(arco).toHaveCount(0)
    await expect(pais).toHaveCount(1)
    await expect(page.locator('#map')).toHaveAttribute('data-selected', 'FRA')

    await page.getByRole('button', { name: es.table.open }).click()
    const tabla = page.getByRole('dialog')
    await expect(tabla.getByRole('columnheader')).toHaveText([es.layers.origin, es.layers.destination, capa.fields[0].label.es])
    await expect(tabla.getByRole('row')).toHaveCount(2)
    await expect(tabla.getByRole('row').nth(1)).toHaveText('ArgeliaFrancia3.000.000')
    await axe(page)
  })

  test('sin datos de un país, la leyenda lo dice', async ({ page }) => {
    await page.route(`**/data/${capa.data.file}`, (r) => r.fulfill({ json: FLUJOS }))
    await page.goto(`./?capas=${capa.id}&pais=XKX`)
    const leyenda = page.getByRole('region', { name: es.dock.legend })
    await expect(leyenda).toContainText(es.layers.flowsNone, LENTO)
    await expect(leyenda).not.toContainText('Hasta 15')
  })
})

test.describe('flujos: toques', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' })

  test('en tierra, a un lado del arco se elige el país, en una sola entrada del historial', async ({ page }) => {
    // 150 px por encima del centro, para no caer en la hoja: el arco sobre el norte de Argelia, a unos 32° N.
    const centro = await abrir(page, '&pais=FRA&proyeccion=plano', [2.7, 15])
    const [x, y] = [centro.x, centro.y - 150]
    const arco = page.getByRole('complementary', { name: ARCO })
    const entradas = () => page.evaluate(() => history.length)
    await page.touchscreen.tap(x, y)
    await expect(arco).toBeVisible()
    const antes = await entradas()
    // Dentro del margen táctil del arco, pero sobre Argelia y fuera de lo que se dibuja; lejos del otro toque, para que no sea un doble toque.
    await page.touchscreen.tap(x + 11, y + 40)
    await expect(page.locator('#map')).toHaveAttribute('data-selected', 'DZA')
    await expect(arco).toHaveCount(0)
    expect(await entradas()).toBe(antes + 1)
    await page.goBack()
    await expect(arco).toBeVisible()
    await expect(page.locator('#map')).toHaveAttribute('data-selected', 'FRA')
  })
})

test.describe('flujos en móvil', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, colorScheme: 'light', reducedMotion: 'reduce' })

  test('tocar un arco cambia la ficha del país por la suya, y cerrarla la devuelve', async ({ page }) => {
    // Con el centro en 20° N, el medio del arco queda 157 px más arriba, por encima de la hoja del país.
    const { x, y } = await abrir(page, '&pais=FRA&proyeccion=plano', [MEDIO[0], 20])
    await page.touchscreen.tap(x, y - 157)
    const arco = page.getByRole('complementary', { name: ARCO })
    await expect(arco).toBeVisible()
    await expect(page.getByRole('complementary')).toHaveCount(1)
    await arco.getByRole('button', { name: es.country.close }).click()
    await expect(arco).toHaveCount(0)
    await expect(page.locator('.country')).toBeVisible()
    await expect(page.locator('#map')).toHaveAttribute('data-selected', 'FRA')
  })
})
