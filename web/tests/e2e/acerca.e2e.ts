import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from './mapa'

const json = (f: string) => JSON.parse(readFileSync(new URL(`../../src/i18n/${f}.json`, import.meta.url), 'utf8'))
const app = { es: json('es'), en: json('en') }
const textos = { es: json('about.es'), en: json('about.en') }

test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })

for (const movil of [false, true])
  test(`ir y volver con «atrás» conserva la vista, ${movil ? 'móvil' : 'escritorio'}`, { tag: '@esencial' }, async ({ page }) => {
    if (movil) await page.setViewportSize({ width: 320, height: 640 })
    // En móvil la ficha del país taparía el catálogo.
    await page.goto(`./en/?indicador=esperanza-vida&anio=2000&capas=rios${movil ? '' : '&pais=ESP'}`)
    await expect(page.locator('#map')).toHaveAttribute('data-choropleth', /^esperanza-vida:/, { timeout: 30_000 })
    await expect(page.locator('#map')).toHaveAttribute('data-idle', '', { timeout: 30_000 })
    if (movil) await page.getByRole('button', { name: app.en.catalog.title }).click()
    const enlace = page.getByRole('link', { name: app.en.catalog.about })
    await expect(enlace).toBeInViewport({ ratio: 1 })
    if (movil) expect((await enlace.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    const antes = page.url()
    await enlace.click()
    await expect(page).toHaveURL(/\/orbe\/en\/about\/$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(textos.en.title)
    await page.goBack()
    await expect(page).toHaveURL(antes)
    await expect(page.locator('#map')).toHaveAttribute('data-choropleth', /^esperanza-vida:2000/, { timeout: 30_000 })
  })

test('cambia de idioma y vuelve al atlas en ese idioma, sin pedir nada a otros servidores', { tag: '@esencial' }, async ({ page, baseURL }) => {
  const ajenas: string[] = []
  const anotar = (r: { url(): string; resourceType(): string }) => {
    if (!r.url().startsWith(baseURL!) || r.resourceType() === 'script') ajenas.push(r.url())
  }
  page.on('request', anotar)
  await page.goto('./es/acerca/')
  await page.getByRole('link', { name: textos.es.language }).click()
  await expect(page).toHaveURL(/\/orbe\/en\/about\/$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  expect(await page.evaluate(async () => (await document.fonts.ready) && [...document.fonts].map((f) => f.status))).not.toContain('error')
  expect(ajenas).toEqual([])
  page.off('request', anotar)
  await page.getByRole('link', { name: textos.en.home }).click()
  await expect(page).toHaveURL(/\/orbe\/en\/(\?|$)/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
})

for (const tema of ['dark', 'light'] as const)
  test.describe(tema, () => {
    // El tema guardado manda sobre el del sistema.
    test.use({ colorScheme: tema === 'dark' ? 'light' : 'dark' })

    test(`tema guardado ${tema}: sin violaciones de axe ni desbordes a 320 px`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('orbe.theme', t), tema)
      for (const [ruta, width] of [['./es/acerca/', 1280], ['./en/about/', 320]] as const) {
        await page.setViewportSize({ width, height: 800 })
        await page.goto(ruta)
        await expect(page.locator('html')).toHaveCSS('color-scheme', tema)
        for (const resumen of await page.locator('summary').all()) await resumen.click()
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
        const { violations } = await new AxeBuilder({ page }).analyze()
        expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])
      }
    })
  })

test.describe('sin JavaScript', () => {
  test.use({ javaScriptEnabled: false, colorScheme: 'light' })

  test('se lee entera, con el tema del sistema', async ({ page }) => {
    await page.goto('./es/acerca/')
    await expect(page.locator('html')).toHaveCSS('color-scheme', 'light')
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(
      ['sources', 'borders', 'limits', 'privacy', 'code'].map((s) => textos.es[s].title),
    )
    await page.locator('summary').first().click()
    await expect(page.locator('details[open] li').first()).toBeVisible()
  })
})
