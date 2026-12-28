import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from './mapa'

const json = (lng: string) => JSON.parse(readFileSync(new URL(`../../src/i18n/${lng}.json`, import.meta.url), 'utf8'))
const textos = { es: json('es'), en: json('en') }
const titulo = (lng: 'es' | 'en') => `${textos[lng].app.title} · ${textos[lng].app.tagline}`

test.use({ viewport: { width: 1280, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' })

test('/es/: manda sobre el navegador, carga todo desde la base y el cambio de idioma va en la ruta', async ({ page }) => {
  const relativas: string[] = []
  page.on('request', (r) => {
    if (/\/orbe\/(es|en)\/./.test(new URL(r.url()).pathname)) relativas.push(r.url())
  })
  await page.goto('./es/?indicador=esperanza-vida&pais=ESP&capas=rios')
  const html = page.locator('html')
  await expect(html).toHaveAttribute('lang', 'es')
  await expect(page).toHaveTitle(titulo('es'))
  await expect(page.locator('#map')).toHaveAttribute('data-choropleth', /^esperanza-vida:/, { timeout: 30_000 })
  await expect(page.locator('#map')).toHaveAttribute('data-idle', '', { timeout: 30_000 })
  await expect(page.getByRole('complementary').locator('img').first()).toHaveJSProperty('complete', true)
  const antes = await page.evaluate(() => Object.assign(window, { sinRecargar: true }) && history.length)
  const enEspañol = page.url()
  expect(enEspañol).not.toContain('idioma=')

  await page.getByRole('button', { name: 'EN', exact: true }).click()
  await expect(page).toHaveURL(enEspañol.replace('/es/', '/en/'))
  await expect(html).toHaveAttribute('lang', 'en')
  await expect(page).toHaveTitle(titulo('en'))
  expect(await page.evaluate(() => 'sinRecargar' in window && history.length)).toBe(antes + 1)

  await page.goBack()
  await expect(page).toHaveURL(enEspañol)
  await expect(html).toHaveAttribute('lang', 'es')
  expect(relativas).toEqual([])
})

test('la raíz no redirige y un enlace antiguo con idioma sigue valiendo; las tarjetas llevan a la ruta del idioma', async ({ page }) => {
  await page.goto('./?idioma=es')
  await expect(page.locator('html')).toHaveAttribute('lang', 'es')
  await expect(page.locator('.featured__card').first()).toHaveAttribute('href', /^\/orbe\/es\/\?(?!.*idioma=)/)
  await expect(page).toHaveURL(/\/orbe\/\?(cam=[^&]+&)?idioma=es$/)
})

for (const colorScheme of ['dark', 'light'] as const)
  test.describe(`404, ${colorScheme}`, () => {
    test.use({ colorScheme })

    test('en el idioma del navegador, con enlace a la portada y sin violaciones de axe', async ({ page }) => {
      await page.goto('./404.html')
      await expect(page.getByRole('heading')).toHaveText(textos.en.notFound.title)
      await expect(page.locator('html')).toHaveAttribute('lang', 'en')
      const { violations } = await new AxeBuilder({ page }).analyze()
      expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])
      await page.getByRole('link', { name: textos.en.notFound.home }).click()
      await expect(page).toHaveURL(/\/orbe\/en\//)
    })
  })

test('404 desde una ruta profunda en español', async ({ page }) => {
  // Pages sirve el 404 en la propia dirección que falta.
  await page.route('**/orbe/es/no/existe.html', async (r) => r.fulfill({ response: await page.request.get('./404.html'), status: 404 }))
  await page.goto('./es/no/existe.html')
  await expect(page.getByRole('heading')).toHaveText(textos.es.notFound.title)
})

test.describe('sin JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  test('el 404 enseña los dos idiomas', async ({ page }) => {
    await page.goto('./404.html')
    await expect(page.getByRole('link')).toHaveText([textos.es.notFound.home, textos.en.notFound.home])
  })
})
