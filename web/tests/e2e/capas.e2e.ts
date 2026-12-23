import type { Page } from '@playwright/test'
import { expect, test } from './mapa'

test.use({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', reducedMotion: 'reduce' })

const sismo = (id: string, mag: number | null, lng: number, lat: number) => ({
  type: 'Feature',
  id,
  properties: { mag, place: id, time: 1_766_000_000_000 },
  geometry: { type: 'Point', coordinates: [lng, lat, 10] },
})
// Uno en el centro de la vista (Argelia), otro en el Atlántico y otro en las antípodas, en la cara oculta.
const SISMOS = [sismo('centro', 6, 0, 20), sismo('mar', 5, -35, 20), sismo('detras', 7, 179, -20)]

/** El USGS simulado: nada sale a la red real. */
const simular = (page: Page) =>
  page.route('https://earthquake.usgs.gov/**', (r) =>
    r.fulfill({ json: { type: 'FeatureCollection', features: SISMOS }, headers: { 'access-control-allow-origin': '*' } }),
  )

test('los terremotos se ven, mandan sobre el país y desaparecen al quitar la capa', async ({ page }) => {
  await simular(page)
  await page.goto('./?capas=terremotos&cam=0,20,1.5,0,0')
  const mapa = page.locator('#map')
  // Los dos de la cara visible; el de detrás no cuenta.
  await expect(mapa).toHaveAttribute('data-overlays', 'terremotos:2', { timeout: 30_000 })
  await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })

  const caja = (await mapa.boundingBox())!
  const centro = { x: caja.x + caja.width / 2, y: caja.y + caja.height / 2 }
  await page.mouse.click(centro.x, centro.y)
  await expect(page.locator('#map canvas')).toHaveClass(/map__canvas--hit/)
  await expect(mapa).not.toHaveAttribute('data-selected')
  // Al lado del punto, el clic vuelve a ser del país.
  await page.mouse.click(centro.x + 60, centro.y)
  await expect(mapa).toHaveAttribute('data-selected', /^[A-Z]{3}$/)

  // Quitarla navegando dentro de la página: la interfaz de capas aún no existe.
  await page.evaluate(() => {
    history.pushState(null, '', location.pathname)
    dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect(mapa).not.toHaveAttribute('data-overlays', { timeout: 30_000 })
})
