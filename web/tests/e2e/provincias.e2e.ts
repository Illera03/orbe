import type { Page } from '@playwright/test'
import { expect, test } from './mapa'

const LENTO = { timeout: 30_000 }
const DIBUJADOS = /^[1-9]\d*,[1-9]\d*$/
/** Cuenta lo que se pide del archivo de provincias. */
function peticiones(page: Page) {
  const vistas: string[] = []
  page.on('request', (r) => r.url().includes('geo/provinces.pmtiles') && vistas.push(r.url()))
  return vistas
}

test.use({ viewport: { width: 1000, height: 640 }, reducedMotion: 'reduce' })

for (const proyeccion of ['globo', 'plano'])
  test(`en ${proyeccion}, las provincias no se piden de lejos y sí al acercarse`, async ({ page }) => {
    const vistas = peticiones(page)
    await page.goto(`./?cam=8,47,3.5,0,0${proyeccion === 'plano' ? '&proyeccion=plano' : ''}`)
    const mapa = page.locator('#map[data-idle]')
    await mapa.waitFor(LENTO)
    expect(vistas).toHaveLength(0)
    await expect(page.locator('#map')).toHaveAttribute('data-limits', '0,0')
    await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('Natural Earth')
    // La tecla «+» de MapLibre acerca un nivel: a z4,5.
    await page.locator('#map canvas').press('+')
    await expect.poll(() => vistas.length, LENTO).toBeGreaterThan(0)
    // Provincias y fronteras, dibujadas.
    await expect(page.locator('#map')).toHaveAttribute('data-limits', DIBUJADOS, LENTO)
  })

for (const vuelve of ['al volver la red', 'al mover el mapa'])
  test(`tras un corte largo, las fronteras vuelven ${vuelve}`, async ({ page }) => {
    let cortes = 0
    await page.route('**/geo/provinces.pmtiles', (r) => (cortes++, r.abort()))
    await page.goto('./?cam=8,47,5.5,0,0&proyeccion=plano')
    // La petición y su repetición.
    await expect.poll(() => cortes, LENTO).toBeGreaterThan(1)
    await page.locator('#map[data-idle]').waitFor(LENTO)
    await expect(page.locator('#map')).toHaveAttribute('data-limits', '0,0')
    await page.unroute('**/geo/provinces.pmtiles')
    if (vuelve === 'al volver la red') await page.evaluate(() => void dispatchEvent(new Event('online')))
    else await page.locator('#map canvas').press('ArrowRight')
    await expect(page.locator('#map')).toHaveAttribute('data-limits', DIBUJADOS, LENTO)
  })
