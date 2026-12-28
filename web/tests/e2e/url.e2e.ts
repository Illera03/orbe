import { expect, test } from './mapa'

test.use({ viewport: { width: 1280, height: 800 }, locale: 'es-ES' })

test('arrastre del año: una entrada; atrás vuelve', async ({ page }) => {
  await page.goto('./?fps=0&indicador=poblacion&anio=1960')
  const slider = page.locator('.year__slider')
  await expect(slider).toHaveValue('1960')
  const len = await page.evaluate(() => history.length)
  const box = (await slider.boundingBox())!
  await page.mouse.move(box.x + 2, box.y + box.height / 2)
  await page.mouse.down()
  for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + (box.width * i) / 10, box.y + box.height / 2)
  await page.mouse.up()
  await expect(page).toHaveURL(/indicador=poblacion&idioma=es&fps=0$/)
  expect(await page.evaluate(() => history.length)).toBe(len + 1)
  await page.goBack()
  await expect(slider).toHaveValue('1960')
  await expect(page).toHaveURL(/anio=1960/)
  await page.getByRole('button', { name: 'EN', exact: true }).click()
  await expect(page).toHaveURL(/\/orbe\/en\/\?indicador=poblacion&anio=1960&fps=0$/)
  await page.goBack()
  await expect(page.locator('html')).toHaveAttribute('lang', 'es')
})

test.describe('navegador en inglés', () => {
  test.use({ locale: 'en-US' })

  test('un enlace con idioma=es se abre en español', async ({ page }) => {
    await page.goto('./?fps=0&indicador=poblacion&idioma=es')
    await expect(page.locator('html')).toHaveAttribute('lang', 'es')
    await expect(page).toHaveURL(/idioma=es/)
  })
})
