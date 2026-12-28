import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, test } from './mapa'

const json = (ruta: string) => JSON.parse(readFileSync(new URL(ruta, import.meta.url), 'utf8'))
const es = json('../../src/i18n/es.json')
const en = json('../../src/i18n/en.json')
const tarjetas: { id: string; url: string; question: { es: string; en: string } }[] = json('../../src/config/featured.json')
// Una con cámara y otra sin ella.
const co2 = tarjetas.find((t) => t.id === 'co2')!
const vida = tarjetas.find((t) => t.id === 'vida')!
const LENTO = { timeout: 30_000 }

const grupo = (page: Page, textos = es) => page.getByRole('region', { name: textos.featured.title })
const entradas = (page: Page) => page.evaluate(() => history.length)
/** Con el catálogo y las capas cargados, el clic no recarga: las capas son lo último que llega. */
const cargada = async (page: Page, consulta = './') => {
  const capas = page.waitForResponse('**/data/layers.json')
  await page.goto(consulta)
  await (await capas).finished()
  await expect(page.getByRole('button', { name: es.layers.title, exact: true }).or(page.getByRole('button', { name: es.catalog.title })).first()).toBeVisible()
  await page.evaluate(() => Object.assign(window, { sinRecargar: true }))
}

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])
}

test.describe('tarjetas destacadas en escritorio', () => {
  test.use({ viewport: { width: 1280, height: 800 }, locale: 'es-ES', colorScheme: 'light' })

  test('una tarjeta aplica su estado sin recargar, en una entrada, y «atrás» las devuelve', { tag: '@esencial' }, async ({ page }) => {
    await cargada(page)
    await expect(grupo(page).getByRole('link')).toHaveCount(tarjetas.length)
    const antes = await entradas(page)
    const enlace = grupo(page).getByRole('link', { name: co2.question.es })
    await expect(enlace).toHaveAttribute('href', `/orbe/es/${co2.url}`)
    await enlace.focus()
    await page.keyboard.press('Enter')

    await expect(page.locator('#map')).toHaveAttribute('data-choropleth', /^co2-per-capita:/, LENTO)
    await expect(grupo(page)).toHaveCount(0)
    await expect(page.locator('#map canvas')).toBeFocused()
    await expect(page).toHaveURL(/indicador=co2-per-capita&cam=75,30,1\.7,0,0&idioma=es$/)
    expect(await entradas(page)).toBe(antes + 1)
    expect(await page.evaluate(() => 'sinRecargar' in window)).toBe(true)
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    await page.goBack()
    await expect(grupo(page)).toBeVisible()
    await expect(page).toHaveURL(/\/orbe\/\?(cam=[^&]+&)?idioma=es$/)
    // También vuelven al quitar el indicador a mano.
    await page.goForward()
    await page.getByRole('button', { name: es.source.clear }).click()
    await expect(grupo(page)).toBeVisible()
  })

  test('sin capas cargadas navega como un enlace', async ({ page }) => {
    await page.route('**/data/layers.json', (r) => r.abort())
    await page.goto('./')
    await grupo(page).getByRole('link', { name: vida.question.es }).click()
    await expect(page.locator('#map')).toHaveAttribute('data-choropleth', /^esperanza-vida:/, LENTO)
  })

  for (const [que, consulta] of [['indicador', '?indicador=esperanza-vida'], ['país', '?pais=ESP'], ['capa', '?capas=rios']])
    test(`no salen, ni un instante, con ${que} en la URL`, async ({ page }) => {
      await page.addInitScript(() => {
        new MutationObserver(() => document.querySelector('.featured') && Object.assign(window, { vistas: true })).observe(document, { subtree: true, childList: true })
      })
      await cargada(page, `./${consulta}`)
      expect(await page.evaluate(() => 'vistas' in window)).toBe(false)
    })
})

test.describe('la rotación', () => {
  test.use({ viewport: { width: 1280, height: 800 }, locale: 'es-ES', reducedMotion: 'no-preference', girar: true })

  test('se para al elegir una tarjeta sin cámara', async ({ page }) => {
    await cargada(page)
    await expect(page.locator('#map')).toHaveAttribute('data-spinning', '')
    await grupo(page).getByRole('link', { name: vida.question.es }).click()
    await expect(page.locator('#map')).not.toHaveAttribute('data-spinning')
    await expect(page).toHaveURL(/indicador=esperanza-vida/)
  })
})

for (const colorScheme of ['dark', 'light'] as const)
  test.describe(`tarjetas destacadas en móvil, ${colorScheme}`, () => {
    test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, locale: 'en-US', colorScheme })

    test('tira que se desplaza sin desbordar la página ni tapar la atribución; axe', async ({ page }) => {
      await page.goto('./')
      const enlaces = grupo(page, en).getByRole('link')
      await expect(enlaces).toHaveCount(tarjetas.length)
      await expect(enlaces.first().locator('img')).toHaveAttribute('src', new RegExp(`${tarjetas[0].id}-${colorScheme}\\.webp$`))
      for (const caja of await Promise.all((await enlaces.all()).map((e) => e.boundingBox()))) expect(caja!.height).toBeGreaterThanOrEqual(44)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
      const [tira, atribucion, fila] = await Promise.all(
        ['.featured', '.maplibregl-ctrl-attrib', '.catalog'].map(async (s) => (await page.locator(s).boundingBox())!),
      )
      expect(tira.y + tira.height).toBeLessThanOrEqual(atribucion.y)
      expect(fila.y + fila.height).toBeLessThanOrEqual(tira.y)
      await axe(page)

      const ultima = enlaces.last()
      await ultima.scrollIntoViewIfNeeded()
      await expect(ultima).toBeInViewport({ ratio: 1 })
      // La hoja del catálogo las oculta.
      await page.getByRole('button', { name: en.catalog.title }).click()
      await expect(grupo(page, en)).toHaveCount(0)
    })
  })

for (const width of [320, 375])
  test.describe(`tarjetas destacadas con teclado a ${width} px`, () => {
    test.use({ viewport: { width, height: 700 }, isMobile: true, hasTouch: true, locale: 'es-ES' })

    test('la tarjeta enfocada se ve entera, hacia delante y hacia atrás', async ({ page, browserName }) => {
      // WebKit en macOS solo lleva el Tab a botones y enlaces con Alt.
      const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
      await page.goto('./')
      const enlaces = grupo(page).getByRole('link')
      await expect(enlaces).toHaveCount(tarjetas.length)
      const entera = async (i: number) => {
        await expect(enlaces.nth(i)).toBeFocused()
        await expect(enlaces.nth(i)).toBeInViewport({ ratio: 1 })
      }
      await page.getByRole('button', { name: es.catalog.title }).focus()
      for (let i = 0; i < tarjetas.length; i++) {
        await page.keyboard.press(tab)
        await entera(i)
      }
      for (let i = tarjetas.length - 2; i >= 0; i--) {
        await page.keyboard.press(`Shift+${tab}`)
        await entera(i)
      }
    })
  })

for (const colorScheme of ['dark', 'light'] as const)
  test.describe(`axe en escritorio, ${colorScheme}`, () => {
    test.use({ viewport: { width: 1280, height: 800 }, locale: 'es-ES', colorScheme })

    test('sin violaciones', async ({ page }) => {
      await cargada(page)
      await expect(grupo(page)).toBeVisible()
      await axe(page)
    })
  })
