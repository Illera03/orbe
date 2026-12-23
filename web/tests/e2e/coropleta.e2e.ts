import { readFileSync } from 'node:fs'
import { expect, test } from './mapa'

const es = JSON.parse(readFileSync(new URL('../../src/i18n/es.json', import.meta.url), 'utf8'))

test('si fallan los datos del indicador, «Reintentar» vuelve a pintar la coropleta', async ({ page }) => {
  const DATOS = '**/data/indicators/esperanza-vida.json'
  await page.route(DATOS, (r) => r.fulfill({ status: 500 }))
  await page.goto('./?indicador=esperanza-vida&idioma=es')
  const aviso = page.getByRole('alert').filter({ hasText: es.loadError.message })
  await expect(aviso).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('#map')).not.toHaveAttribute('data-choropleth')
  await page.unroute(DATOS)
  await aviso.getByRole('button', { name: es.loadError.retry }).click()
  await expect(page.locator('#map[data-choropleth]')).toBeAttached({ timeout: 30_000 })
  await expect(aviso).toHaveCount(0)
})
