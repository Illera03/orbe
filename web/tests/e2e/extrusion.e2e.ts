import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from './mapa'

test.use({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', reducedMotion: 'reduce' })

const es = JSON.parse(readFileSync(new URL('../../src/i18n/es.json', import.meta.url), 'utf8'))
const mapa = (page: Page) => page.locator('#map')
const boton = (page: Page) => page.getByRole('button', { name: es.extrusion.label })
const dock = (page: Page) => page.getByRole('region', { name: es.dock.title })
const inclinacion = async (page: Page) => Number((await mapa(page).getAttribute('data-camera'))?.split(',')[3])
const listo = async (page: Page, coropleta: string) => {
  await expect(mapa(page)).toHaveAttribute('data-choropleth', coropleta, { timeout: 30_000 })
  await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
}

/** Cuántos píxeles amarillos (los valores altos de viridis) hay en el cuadro del mapa sobre el horizonte del globo, y uno de en medio. */
const amarillosEnElEspacio = async (page: Page) => {
  const png = (await page.screenshot({ clip: ESPACIO, scale: 'css' })).toString('base64')
  return page.evaluate(async (datos) => {
    const imagen = await createImageBitmap(await (await fetch(`data:image/png;base64,${datos}`)).blob())
    const lienzo = new OffscreenCanvas(imagen.width, imagen.height).getContext('2d')!
    lienzo.drawImage(imagen, 0, 0)
    const { data } = lienzo.getImageData(0, 0, imagen.width, imagen.height)
    const vistos: number[] = []
    for (let i = 0; i < data.length; i += 4) if (data[i] > 150 && data[i + 1] > 140 && data[i + 2] < 90) vistos.push(i / 4)
    const medio = vistos[vistos.length >> 1]
    return { n: vistos.length, x: medio % imagen.width, y: Math.floor(medio / imagen.width) }
  }, png)
}
// China, tras el horizonte: su suelo no se ve, pero elevada asoma por encima de él.
const CAMARA = '100,-20,1.8,0,30'
const ESPACIO = { x: 560, y: 90, width: 160, height: 160 }

test('se activa, se dibuja sobre el horizonte, va en la URL y «atrás» lo deshace', async ({ page }) => {
  await page.goto('./?indicador=poblacion')
  await listo(page, 'poblacion:2025')
  await expect(boton(page)).toHaveAttribute('aria-pressed', 'false')
  await expect(dock(page).locator('.sizes')).toBeVisible()

  await boton(page).click()
  await expect(boton(page)).toHaveAttribute('aria-pressed', 'true')
  await expect(page).toHaveURL(/extrusion=1/)
  await expect(mapa(page)).toHaveAttribute('data-extruded', /^\d{3}$/, { timeout: 30_000 })
  // La cámara se inclina, y la leyenda pasa de tamaños a colores.
  await expect.poll(() => inclinacion(page)).toBe(30)
  await expect(dock(page).locator('.legend__bar')).toBeVisible()
  await expect(dock(page).locator('.sizes')).toHaveCount(0)
  await expect(mapa(page)).not.toHaveAttribute('data-overlays')

  await page.goBack()
  await expect(boton(page)).toHaveAttribute('aria-pressed', 'false')
  await expect(mapa(page)).not.toHaveAttribute('data-extruded', { timeout: 30_000 })
  await expect.poll(() => inclinacion(page)).toBe(0)
  await expect(mapa(page)).toHaveAttribute('data-overlays', /^poblacion:/)
})

test('lo elevado se ve y se elige también fuera del disco', async ({ page }) => {
  await page.goto(`./?indicador=poblacion&cam=${CAMARA}`)
  await listo(page, 'poblacion:2025')
  expect((await amarillosEnElEspacio(page)).n).toBe(0)
  await boton(page).click()
  await expect(mapa(page)).toHaveAttribute('data-extruded', /^\d{3}$/, { timeout: 30_000 })
  await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
  const { n, x, y } = await amarillosEnElEspacio(page)
  expect(n).toBeGreaterThan(500)
  await page.mouse.move(ESPACIO.x + x, ESPACIO.y + y)
  await expect(page.locator('.tooltip')).toContainText(/habitantes/)
  await page.mouse.click(ESPACIO.x + x, ESPACIO.y + y)
  await expect(mapa(page)).toHaveAttribute('data-selected', /^(CHN|IND|BGD)$/)
})

test('con un indicador divergente no eleva nada, lo explica y conserva la preferencia', async ({ page }) => {
  await page.goto('./?indicador=crecimiento-pib&extrusion=1')
  await listo(page, 'crecimiento-pib:2025')
  await expect(mapa(page)).not.toHaveAttribute('data-extruded')
  await expect(boton(page)).toHaveAttribute('aria-disabled', 'true')
  await expect(boton(page)).toHaveAccessibleDescription(es.extrusion.diverging)
  await expect(dock(page)).toContainText(es.extrusion.off)
  // Pulsarlo no lo apaga: enseña por qué.
  await boton(page).click({ force: true })
  await expect(page.locator('.topbar__hint')).toHaveCSS('opacity', '1')
  await expect(page).toHaveURL(/extrusion=1/)

  await page.getByRole('button', { name: 'Producto interior bruto', exact: true }).click()
  await expect(mapa(page)).toHaveAttribute('data-extruded', /^\d{3}$/, { timeout: 30_000 })
  await expect(boton(page)).toHaveAttribute('aria-disabled', 'false')
})

test('oculta lo superpuesto sin borrarlo ni pedir datos en vivo, y al salir lo recupera', async ({ page }) => {
  let peticiones = 0
  await page.route('**/earthquake.usgs.gov/**', (r) => {
    peticiones++
    return r.fulfill({ json: { type: 'FeatureCollection', features: [{ type: 'Feature', id: 'a', properties: { mag: 6, time: 0 }, geometry: { type: 'Point', coordinates: [0, 20, 1] } }] } })
  })
  await page.goto('./?indicador=pib&extrusion=1&capas=terremotos,poblacion')
  await listo(page, 'pib:2025')
  await expect(mapa(page)).toHaveAttribute('data-extruded', /^\d{3}$/)
  await expect(mapa(page)).not.toHaveAttribute('data-overlays')
  await expect(dock(page).locator('.dock__note')).toContainText(/3D: Terremotos.* Población/)
  await expect(page).toHaveURL(/capas=terremotos,poblacion/)
  await page.getByRole('button', { name: new RegExp(`^${es.layers.title}`) }).click()
  await expect(page.getByText(es.extrusion.layerHidden)).toHaveCount(2)
  expect(peticiones).toBe(0)

  await boton(page).click()
  await expect(mapa(page)).toHaveAttribute('data-overlays', /terremotos:1,poblacion:[1-9]/, { timeout: 30_000 })
  expect(peticiones).toBe(1)
  await expect(dock(page).locator('.dock__note')).toHaveCount(0)
})

test('reproduce los años en 3D y sobrevive al tema y a la proyección', async ({ page }) => {
  await page.goto('./?indicador=pib&anio=2022&extrusion=1&cam=20,10,2,0,20')
  await listo(page, 'pib:2022')
  await page.getByRole('button', { name: es.dock.play }).click()
  await listo(page, 'pib:2025')
  await expect(mapa(page)).toHaveAttribute('data-extruded', '186')
  await page.getByRole('button', { name: es.topbar.themes.light }).click()
  await page.getByRole('button', { name: es.topbar.projections.mercator }).click()
  await page.locator('#map[data-idle][data-projection="mercator"]').waitFor({ timeout: 30_000 })
  await expect(boton(page)).toHaveAttribute('aria-pressed', 'true')
  // La cámara ya venía inclinada: se respeta, también al salir.
  expect(await inclinacion(page)).toBe(20)
  await boton(page).click()
  await expect(mapa(page)).not.toHaveAttribute('data-extruded', { timeout: 30_000 })
  await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
  expect(await inclinacion(page)).toBe(20)
})

test('de cerca las alturas bajan, y el puntero acierta con lo que se ve', async ({ page }) => {
  await page.goto('./?indicador=esperanza-vida&extrusion=1&cam=-6.92,36.96,3.97,0,30')
  await listo(page, 'esperanza-vida:2024')
  // Con la altura de lejos, Marruecos taparía aquí el sur de España.
  await page.mouse.move(720, 370)
  await expect(page.locator('.tooltip')).toContainText('España')
})

test('elegir un país mientras se inclina la cámara no la deja a medias', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('./?indicador=pib&cam=0,20,2,0,0')
  await listo(page, 'pib:2025')
  const brasil = page.getByRole('region', { name: es.ranking.title }).getByRole('button', { name: /: Brasil ?,/ })
  await expect(brasil).toBeVisible()
  // En la misma tarea: con dos clics de Playwright la inclinación podría haber acabado ya.
  await brasil.evaluate(async (fila, nombre) => {
    document.querySelector<HTMLButtonElement>(`button[aria-label="${nombre}"]`)!.click()
    await new Promise((listo) => setTimeout(listo, 150))
    ;(fila as HTMLButtonElement).click()
  }, es.extrusion.label)
  await expect(mapa(page)).toHaveAttribute('data-selected', 'BRA')
  await expect.poll(() => new URL(page.url()).searchParams.get('cam'), { timeout: 30_000 }).toMatch(/^-5\d.*,0,30$/)
})
