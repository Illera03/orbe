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

test.describe('cámara con movimiento reducido', () => {
  test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })

  test('tras elegir otro país, atrás devuelve el anterior con su propia cámara', async ({ page }) => {
    const lonDeLaUrl = () => Number(new URL(page.url()).searchParams.get('cam')?.split(',')[0])
    await page.goto('./?cam=0,20,2,0,0')
    await camara(page)
    await page.getByRole('combobox').fill('japon')
    await page.getByRole('option').first().click()
    await expect(page).toHaveURL(/pais=JPN/)
    await expect.poll(lonDeLaUrl, { timeout: 30_000 }).toBeGreaterThan(125)

    await page.getByRole('combobox').fill('nueva zelanda')
    await page.getByRole('option').first().click()
    await expect(page).toHaveURL(/pais=NZL/)
    await expect.poll(lonDeLaUrl, { timeout: 30_000 }).toBeGreaterThan(160)

    await page.goBack()
    await expect(page).toHaveURL(/pais=JPN/)
    // Sin animación, la cámara de Nueva Zelanda se escribía en la entrada de Japón.
    expect(lonDeLaUrl()).toBeLessThan(150)
    expect(lonDeLaUrl()).toBeGreaterThan(125)
  })
})
