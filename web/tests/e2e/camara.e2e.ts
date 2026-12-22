import type { Page } from '@playwright/test'
import { expect, test } from './mapa'

// Cámara que el mapa deja en `data-camera` («lng,lat,zoom,inclinación») al quedarse quieto.
async function camara(page: Page): Promise<number[]> {
  return (await page.locator('#map[data-idle]').getAttribute('data-camera', { timeout: 30_000 }))!.split(',').map(Number)
}

test.describe('cámara', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('la cámara de la URL se aplica al cargar, sin rotación de entrada', async ({ page }) => {
    await page.goto('./?cam=139.5,36,4,0,0')
    const [lon, lat, zoom] = await camara(page)
    expect(lon).toBeCloseTo(139.5, 1)
    expect(lat).toBeCloseTo(36, 1)
    expect(zoom).toBeCloseTo(4, 1)
    await expect(page.locator('#map')).not.toHaveAttribute('data-spinning')
  })

  test('un enlace con país y sin cámara lo encuadra', async ({ page }) => {
    await page.goto('./?pais=AUS')
    await expect.poll(async () => (await camara(page))[0], { timeout: 30_000 }).toBeGreaterThan(120)
    await expect(page.locator('#map')).toHaveAttribute('data-selected', 'AUS')
  })

  test('seleccionar vuela al país, publica la cámara al acabar y atrás la devuelve', async ({ page }) => {
    test.slow()
    await page.goto('./?cam=0,20,2,0,0')
    await camara(page)
    await page.getByRole('combobox').fill('japon')
    await page.getByRole('option').first().click()
    await expect(page).toHaveURL(/pais=JPN/)
    // Al acabar el vuelo la URL lleva la cámara nueva, sobre Japón.
    await expect.poll(() => Number(new URL(page.url()).searchParams.get('cam')?.split(',')[0]), { timeout: 30_000 }).toBeGreaterThan(125)
    const [lon] = await camara(page)
    expect(lon).toBeGreaterThan(125)

    await page.goBack()
    await expect(page.locator('#map')).not.toHaveAttribute('data-selected')
    await expect.poll(async () => (await camara(page))[0], { timeout: 30_000 }).toBeCloseTo(0, 1)
  })
})

test.describe('cámara en móvil', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('un enlace a Rusia la encuadra sobre la hoja, sin el zoom de globo recortado al ecuador', async ({ page }) => {
    await page.goto('./?pais=RUS')
    // Antes de MAPA-11 quedaba en 104.94,0,0.72: el vuelo salía con la proyección aún en Mercator.
    await expect.poll(() => new URL(page.url()).searchParams.get('cam'), { timeout: 30_000 }).toBeTruthy()
    const [lon, lat, zoom] = await camara(page)
    expect(lon).toBeCloseTo(104.94, 0)
    expect(lat).toBeGreaterThan(5)
    expect(zoom).toBeGreaterThan(1)
  })
})
