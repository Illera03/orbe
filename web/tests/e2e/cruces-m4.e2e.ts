import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, test } from './mapa'

// Cruces de M4 (QA-9): los países en 3D con las capas, sus fichas, la reproducción y el mapa interior.
const es = JSON.parse(readFileSync(new URL('../../src/i18n/es.json', import.meta.url), 'utf8'))
const LENTO = { timeout: 30_000 }
const mapa = (page: Page) => page.locator('#map')
const boton = (page: Page) => page.getByRole('button', { name: es.extrusion.label })
const quieto = (page: Page) => page.locator('#map[data-idle]').waitFor(LENTO)
const elevado = (page: Page) => expect(mapa(page)).toHaveAttribute('data-extruded', /^\d{3}$/, LENTO)

async function axe(page: Page, donde: string) {
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`), donde).toEqual([])
}

test.describe('en escritorio', () => {
  test.use({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', reducedMotion: 'reduce' })

  test('pasar a 3D con la ficha de un volcán la cierra en una sola entrada, y «atrás» la devuelve', async ({ page }) => {
    // Estrómboli, en el centro.
    await page.goto('./?indicador=pib&capas=volcanes&cam=15.213,38.789,5,0,0')
    await expect(mapa(page)).toHaveAttribute('data-overlays', /^volcanes:[1-9]/, LENTO)
    await expect(mapa(page)).toHaveAttribute('data-choropleth', 'pib:2025', LENTO)
    await quieto(page)
    const { x, y, width, height } = (await mapa(page).boundingBox())!
    await page.mouse.click(x + width / 2, y + height / 2)
    const ficha = page.getByRole('complementary').filter({ has: page.getByRole('heading', { name: 'Stromboli' }) })
    await expect(ficha).toContainText('924')
    await expect(ficha).toContainText(es.source.nonCommercial)

    const entradas = await page.evaluate(() => history.length)
    await boton(page).click()
    await elevado(page)
    await expect(ficha).toHaveCount(0)
    expect(await page.evaluate(() => history.length)).toBe(entradas + 1)
    await page.goBack()
    await expect(ficha).toBeVisible()
    await expect(mapa(page)).toHaveAttribute('data-overlays', /^volcanes:[1-9]/, LENTO)
    await page.goForward()
    await elevado(page)
    await expect(ficha).toHaveCount(0)
  })

  test('de 3D a un indicador divergente vuelven las capas, y «atrás» vuelve a elevar', async ({ page }) => {
    await page.goto('./?indicador=pib&extrusion=1&capas=volcanes&cam=10,30,2.5,0,30')
    await elevado(page)
    await page.getByRole('button', { name: 'Crecimiento del PIB', exact: true }).click()
    await expect(mapa(page)).toHaveAttribute('data-choropleth', 'crecimiento-pib:2025', LENTO)
    await expect(mapa(page)).not.toHaveAttribute('data-extruded')
    await expect(mapa(page)).toHaveAttribute('data-overlays', /^volcanes:[1-9]/, LENTO)
    await expect(mapa(page)).toHaveAttribute('data-camera', /,0\.0000$/)
    await page.goBack()
    await expect(mapa(page)).toHaveAttribute('data-choropleth', 'pib:2025', LENTO)
    await elevado(page)
    await expect(mapa(page)).toHaveAttribute('data-camera', /,30\.0000$/)
    await expect(mapa(page)).not.toHaveAttribute('data-overlays')
  })

  test('salir de 3D a mitad de la reproducción no la corta ni deja países elevados', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('./?indicador=pib&anio=2021&extrusion=1&capas=volcanes&cam=10,30,2.5,0,30')
    await elevado(page)
    await page.getByRole('button', { name: es.dock.play }).click()
    await expect(page).toHaveURL(/anio=2022/, LENTO)
    await boton(page).click()
    await expect(mapa(page)).toHaveAttribute('data-choropleth', 'pib:2025', LENTO)
    await expect(mapa(page)).not.toHaveAttribute('data-extruded')
    await expect(mapa(page)).toHaveAttribute('data-overlays', /^volcanes:[1-9]/, LENTO)
  })
})

for (const colorScheme of ['dark', 'light'] as const)
  for (const [donde, viewport] of Object.entries({ escritorio: { width: 1280, height: 800 }, móvil: { width: 375, height: 812 } }))
    test.describe(`axe, ${colorScheme}, ${donde}`, () => {
      test.use({ viewport, colorScheme, reducedMotion: 'reduce', hasTouch: donde === 'móvil' })

      test('sin errores en 3D con el mapa interior abierto, y con las capas a la vista', async ({ page }) => {
        await page.goto('./?indicador=pib&capas=volcanes,migrantes-origen&pais=ESP&extrusion=1')
        await elevado(page)
        const interior = page.locator('.country__map')
        await interior.scrollIntoViewIfNeeded()
        await expect(interior.locator('path[aria-label]')).toHaveCount(52, LENTO)
        for (const lista of await interior.locator('summary').all()) await lista.press('Enter')
        await expect(interior.locator('details[open]')).toHaveCount(2)
        await axe(page, 'en 3D con la ficha')
        await boton(page).click()
        await expect(mapa(page)).toHaveAttribute('data-overlays', /volcanes:/, LENTO)
        if (donde === 'escritorio') await page.getByRole('button', { name: new RegExp(`^${es.layers.title}`) }).click()
        await axe(page, 'con las capas')
      })
    })
