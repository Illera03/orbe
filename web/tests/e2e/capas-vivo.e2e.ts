import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, test } from './mapa'

const json = (ruta: string) => JSON.parse(readFileSync(new URL(ruta, import.meta.url), 'utf8'))
const es = json('../../src/i18n/es.json')
const publicadas = json('../../../data/layers.json')
const viva = publicadas.layers.find((l: { data: { type: string } }) => l.data.type === 'live')
const LENTO = { timeout: 30_000 }
const mapa = (page: Page) => page.locator('#map')
const leyenda = (page: Page) => page.getByRole('region', { name: es.dock.title })
const anuncio = (page: Page) => page.getByRole('status').filter({ hasText: viva.name.es })

/** La fuente en vivo simulada (nada sale a la red real), con un refresco corto. `estado.caida` decide si responde. */
async function simular(page: Page, caida: boolean) {
  const estado = { caida, peticiones: 0 }
  const data = { ...viva.data, refreshSeconds: 2 }
  await page.route('**/data/layers.json', (r) => r.fulfill({ json: { ...publicadas, layers: [{ ...viva, data }] } }))
  await page.route(`${new URL(viva.data.variants[0].url).origin}/**`, (r) => {
    estado.peticiones++
    if (estado.caida) return estado.peticiones % 2 ? r.abort() : r.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' } })
    const punto = { type: 'Feature', properties: { mag: 6, place: 'centro', time: 1_766_000_000_000 }, geometry: { type: 'Point', coordinates: [0, 20, 10] } }
    return r.fulfill({ json: { type: 'FeatureCollection', features: [punto] }, headers: { 'access-control-allow-origin': '*' } })
  })
  return estado
}

test.use({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', reducedMotion: 'reduce' })

test('fuente caída desde el principio: avisa, el resto funciona y la capa vuelve sola', async ({ page }) => {
  const estado = await simular(page, true)
  await page.goto(`./?indicador=esperanza-vida&capas=${viva.id}&pais=BRA&cam=0,20,1.5,0,0`)
  await expect(leyenda(page)).toContainText(es.layers.unavailable, LENTO)
  await expect(anuncio(page)).toHaveCount(1)
  // La coropleta, la ficha y la elección de otro país siguen; no sale el aviso global.
  await expect(mapa(page)).toHaveAttribute('data-choropleth', /^esperanza-vida:/, LENTO)
  await expect(page.getByRole('complementary')).toHaveCount(1)
  const caja = (await mapa(page).boundingBox())!
  await page.mouse.click(caja.x + caja.width / 2, caja.y + caja.height / 2)
  await expect(mapa(page)).toHaveAttribute('data-selected', 'MLI')
  await expect(page.locator('.load-error')).toHaveCount(0)
  await expect(mapa(page)).not.toHaveAttribute('data-overlays')

  await page.getByRole('button', { name: es.layers.title, exact: true }).click()
  await expect(page.getByRole('checkbox', { name: viva.name.es })).toHaveAccessibleDescription(new RegExp(es.layers.unavailable))
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])

  estado.caida = false
  await expect(mapa(page)).toHaveAttribute('data-overlays', `${viva.id}:1`, LENTO)
  await expect(page.getByText(es.layers.unavailable)).toHaveCount(0)
  await expect(anuncio(page)).toHaveCount(0)
})

test('fuente que cae después de cargar: se oculta, la tabla lo dice y todo vuelve al recuperarse', async ({ page }) => {
  const estado = await simular(page, false)
  await page.goto(`./?indicador=esperanza-vida&capas=${viva.id}&cam=0,20,1.5,0,0`)
  await expect(mapa(page)).toHaveAttribute('data-overlays', `${viva.id}:1`, LENTO)
  await expect(leyenda(page)).toContainText(/actualizado a las \d/)

  estado.caida = true
  await expect(leyenda(page)).toContainText(es.layers.unavailable, LENTO)
  await expect(mapa(page)).not.toHaveAttribute('data-overlays', LENTO)
  await expect(mapa(page)).toHaveAttribute('data-choropleth', /^esperanza-vida:/)
  await page.getByRole('button', { name: es.table.open }).click()
  const tabla = page.getByRole('dialog')
  await tabla.getByRole('combobox', { name: es.table.view }).selectOption(viva.id)
  await expect(tabla.getByRole('alert')).toHaveText(es.layers.unavailable)

  // La tabla abierta se rellena con lo que recibe el mapa.
  estado.caida = false
  await expect(tabla.getByRole('row')).toHaveCount(2, LENTO)
  await page.keyboard.press('Escape')
  await expect(mapa(page)).toHaveAttribute('data-overlays', `${viva.id}:1`, LENTO)
  await expect(leyenda(page)).not.toContainText(es.layers.unavailable)
})
