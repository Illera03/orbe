import type { Page } from '@playwright/test'
import { expect, test } from './mapa'

// Cámara que el mapa deja en `data-camera` («lng,lat,zoom,inclinación») al quedarse quieto.
async function camara(page: Page): Promise<number[]> {
  return (await page.locator('#map[data-idle]').getAttribute('data-camera', { timeout: 30_000 }))!.split(',').map(Number)
}

/** Elige en el buscador la primera opción para `consulta`, que debe ser `nombre`. */
async function elegir(page: Page, consulta: string, nombre: string) {
  // WebKit pierde a veces la orden de escribir (#149): se repite, como en ficha.e2e.ts.
  await expect(async () => {
    await page.getByRole('combobox').fill(consulta)
    await expect(page.getByRole('option').first()).toHaveText(nombre, { timeout: 5_000 })
  }).toPass()
  await page.getByRole('option').first().click()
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
    await elegir(page, 'japon', 'Japón')
    await expect(page).toHaveURL(/pais=JPN/)
    // Al acabar el vuelo la URL lleva la cámara nueva, sobre Japón.
    await expect.poll(() => Number(new URL(page.url()).searchParams.get('cam')?.split(',')[0]), { timeout: 30_000 }).toBeGreaterThan(125)
    const [lon] = await camara(page)
    expect(lon).toBeGreaterThan(125)

    await page.goBack()
    await expect(page.locator('#map')).not.toHaveAttribute('data-selected')
    await expect.poll(async () => (await camara(page))[0], { timeout: 30_000 }).toBeCloseTo(0, 1)
  })

  test('si el usuario arrastra el mapa antes de que llegue el encuadre del enlace, se queda con su cámara', async ({ page }) => {
    // Retrasa countries.json: el vuelo de ?pais= llega después del arrastre.
    let soltar = () => {}
    const pendiente = new Promise<void>((r) => (soltar = r))
    await page.route(/geo\/countries\.json/, async (route) => {
      await pendiente
      await route.continue()
    })
    // El mapa pide countries.json para volar en cuanto tiene el estilo: a partir de ahí ya responde al arrastre.
    const pedido = page.waitForRequest(/geo\/countries\.json/)
    await page.goto('./?pais=RUS')
    await pedido
    const m = (await page.locator('#map canvas').boundingBox())!
    await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2)
    await page.mouse.down()
    await page.mouse.move(m.x + m.width / 2 + 200, m.y + m.height / 2, { steps: 8 })
    await page.mouse.up()
    const respuesta = page.waitForResponse(/geo\/countries\.json/)
    soltar()
    await respuesta
    // Más que la duración del vuelo (1,2 s): si hubiera volado, ya estaría sobre Rusia.
    await page.waitForTimeout(2500)
    const [lon] = await camara(page)
    // Arrastrar a la derecha lleva la vista al oeste del meridiano 0, lejos de Rusia.
    expect(lon).toBeLessThan(0)
    await expect(page.locator('#map')).toHaveAttribute('data-selected', 'RUS')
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

test.describe('cámara con movimiento reducido', () => {
  test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })

  test('tras elegir otro país, atrás devuelve el anterior con su propia cámara', async ({ page }) => {
    const lonDeLaUrl = () => Number(new URL(page.url()).searchParams.get('cam')?.split(',')[0])
    await page.goto('./?cam=0,20,2,0,0')
    await camara(page)
    await elegir(page, 'japon', 'Japón')
    await expect(page).toHaveURL(/pais=JPN/)
    await expect.poll(lonDeLaUrl, { timeout: 30_000 }).toBeGreaterThan(125)

    await elegir(page, 'nueva zelanda', 'Nueva Zelanda')
    await expect(page).toHaveURL(/pais=NZL/)
    await expect.poll(lonDeLaUrl, { timeout: 30_000 }).toBeGreaterThan(160)

    await page.goBack()
    await expect(page).toHaveURL(/pais=JPN/)
    // Sin animación, la cámara de Nueva Zelanda se escribía en la entrada de Japón.
    expect(lonDeLaUrl()).toBeLessThan(150)
    expect(lonDeLaUrl()).toBeGreaterThan(125)
  })
})
