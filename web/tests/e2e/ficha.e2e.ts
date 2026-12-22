import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from './mapa'

const json = (ruta: string) => JSON.parse(readFileSync(new URL(ruta, import.meta.url), 'utf8'))
const es = json('../../src/i18n/es.json')
const en = json('../../src/i18n/en.json')
const poblacion = json('../../../data/catalog.json').indicators.find((i: { id: string }) => i.id === 'poblacion')

async function sinErroresAxe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])
}

const ficha = (page: Page, nombre: RegExp) => page.getByRole('complementary', { name: nombre })

/**
 * Pulsa el mapa en `punto` hasta que haya país y, tras el vuelo, pulsa el centro del hueco libre (`libre`): si el país
 * quedó encuadrado fuera del panel o por encima de la hoja, ahí sigue estando el mismo país.
 */
async function elegirEnMapa(page: Page, pulsar: (x: number, y: number) => Promise<void>, libre: { x: number; y: number }) {
  await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
  const m = (await page.locator('#map').boundingBox())!
  await pulsar(m.x + m.width / 2, m.y + m.height / 2)
  await expect(page.locator('#map')).toHaveAttribute('data-selected', /^[A-Z]{3}$/)
  const a3 = (await page.locator('#map').getAttribute('data-selected'))!
  await expect(page.getByRole('complementary')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`pais=${a3}`))
  await expect.poll(async () => Number((await page.locator('#map[data-idle]').getAttribute('data-camera'))!.split(',')[2]), {
    timeout: 30_000,
  }).toBeGreaterThan(2.5)
  await pulsar(libre.x, libre.y)
  await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
  await expect(page.locator('#map')).toHaveAttribute('data-selected', a3)
}

/** Elige en el buscador la primera opción para `consulta`, que debe ser `nombre`. */
async function buscar(page: Page, consulta: string, nombre: string, etiqueta = es.search.label) {
  const caja = page.getByRole('combobox', { name: etiqueta })
  await caja.fill(consulta)
  await expect(page.getByRole('option').first()).toHaveText(nombre)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  return caja
}

const camara = async (page: Page) =>
  (await page.locator('#map[data-idle]').getAttribute('data-camera', { timeout: 30_000 }))!.split(',').map(Number)

test.describe('ficha de país en escritorio', () => {
  test.use({ viewport: { width: 1280, height: 800 }, locale: 'es-ES' })

  test('se abre con `pais` en la URL, con bandera y nombre local, y Esc la cierra', async ({ page }) => {
    await page.goto('./?pais=ESP&idioma=es&indicador=esperanza-vida')
    const panel = ficha(page, /^(Reino de )?España$/)
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('heading', { level: 2 })).toBeFocused()
    await expect(panel.locator('p[lang="es"]')).toHaveText('España')
    await expect.poll(() => panel.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    // Sustituye a la clasificación mientras está abierta (D53).
    await expect(page.getByRole('region', { name: es.ranking.title })).toBeHidden()
    await sinErroresAxe(page)

    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(page).not.toHaveURL(/pais=/)
    await expect(page.getByRole('region', { name: es.ranking.title })).toBeVisible()
    // Abierta por enlace no hay origen: el foco va al mapa, no a <body>.
    await expect(page.locator('#map canvas')).toBeFocused()
  })

  test('Esc la cierra con el foco en el mapa o en body, y un Esc cierra una sola cosa', async ({ page }) => {
    await page.goto('./?pais=ESP&idioma=es&indicador=esperanza-vida')
    const panel = page.getByRole('complementary')
    await expect(panel).toBeVisible()
    await page.locator('#map canvas').focus()
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)

    await page.goto('./?pais=ESP&idioma=es&indicador=esperanza-vida')
    await expect(panel).toBeVisible()
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)

    // Buscador: el primer Esc cierra la lista, el segundo vacía el campo y solo el tercero cierra la ficha.
    await page.goto('./?pais=ESP&idioma=es&indicador=esperanza-vida')
    await expect(panel).toBeVisible()
    const caja = page.getByRole('combobox', { name: es.search.label })
    await caja.fill('fra')
    await expect(caja).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Escape')
    await expect(caja).toHaveAttribute('aria-expanded', 'false')
    await expect(panel).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(caja).toHaveValue('')
    await expect(panel).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)

    // Diálogo de la tabla y panel del catálogo: su Esc no cierra además la ficha.
    await page.goto('./?pais=ESP&idioma=es&indicador=esperanza-vida')
    await expect(panel).toBeVisible()
    await page.getByRole('button', { name: es.table.open }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(panel).toBeVisible()
    const catalogo = page.getByRole('button', { name: es.catalog.title })
    await expect(catalogo).toHaveAttribute('aria-expanded', 'true')
    await catalogo.focus()
    await page.keyboard.press('Escape')
    await expect(catalogo).toHaveAttribute('aria-expanded', 'false')
    await expect(panel).toBeVisible()
  })

  test('Esc desde el deslizador o el buscador cierra la ficha sin quitarles el foco', async ({ page }) => {
    await page.goto('./?pais=ESP&idioma=es&indicador=esperanza-vida')
    const panel = page.getByRole('complementary')
    await expect(panel).toBeVisible()
    const año = page.getByRole('slider', { name: es.dock.year })
    await año.focus()
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    // El foco se mueve (si se mueve) en el fotograma siguiente: se espera uno antes de comprobarlo.
    await page.evaluate(() => new Promise(requestAnimationFrame))
    await expect(año).toBeFocused()

    await buscar(page, 'japon', 'Japón')
    await expect(panel).toBeVisible()
    const caja = page.getByRole('combobox', { name: es.search.label })
    await caja.focus()
    await page.keyboard.press('Escape') // vacía el campo
    await page.keyboard.press('Escape') // cierra la ficha
    await expect(panel).toHaveCount(0)
    await page.evaluate(() => new Promise(requestAnimationFrame))
    await expect(caja).toBeFocused()
  })

  test('un fallo al pintar la ficha no es un error de carga y no bloquea otra ficha ni Esc', async ({ page }) => {
    // Dato mal formado: un objeto donde va un texto hace fallar el render de la ficha de España.
    await page.route('**/data/countries/facts.json', async (r) => {
      const json = await (await r.fetch()).json()
      json.countries.ESP.officialName = { es: { roto: true }, en: { roto: true } }
      await r.fulfill({ json })
    })
    await page.goto('./?pais=ESP&idioma=es&indicador=esperanza-vida')
    await expect(page.getByRole('slider', { name: es.dock.year })).toBeVisible()
    await expect(page.getByRole('complementary')).toHaveCount(0)
    await expect(page.getByText(es.loadError.message)).toHaveCount(0)
    await page.locator('#map canvas').focus()
    await page.keyboard.press('Escape')
    await expect(page).not.toHaveURL(/pais=/)
    await buscar(page, 'francia', 'Francia')
    await expect(page.getByRole('complementary')).toBeVisible()
  })

  test('si falla countries.json, el aviso no lo borra el indicador que sí carga', async ({ page }) => {
    await page.route('**/data/geo/countries.json', (r) => r.fulfill({ status: 500 }))
    await page.goto('./?indicador=esperanza-vida&idioma=es')
    await expect(page.locator('.legend__bar')).toBeVisible()
    await expect(page.getByRole('alert').filter({ hasText: es.loadError.message })).toBeVisible()
  })

  test('`?pais=XXX` se limpia sin dejar una entrada que atrape «atrás»', async ({ page }) => {
    await page.goto('./?idioma=en')
    await expect(page.getByRole('button', { name: en.catalog.title })).toBeVisible()
    await page.goto('./?pais=XXX&idioma=es')
    await expect(page).not.toHaveURL(/pais=/)
    await expect(page.getByRole('complementary')).toHaveCount(0)
    await page.goBack()
    await expect(page).toHaveURL(/idioma=en/)
  })

  test('si no se descarga el chunk de la ficha, el mapa sigue y «Reintentar» recarga', async ({ page }) => {
    await page.route('**/assets/CountrySheet-*.js', (r) => r.fulfill({ status: 404 }))
    await page.goto('./?pais=ESP&idioma=es')
    const aviso = page.getByRole('alert').filter({ hasText: es.loadError.message })
    await expect(aviso).toBeVisible()
    await expect(page.locator('#map canvas')).toBeVisible()
    await expect(page.getByRole('combobox', { name: es.search.label })).toBeVisible()
    await page.unroute('**/assets/CountrySheet-*.js')
    await aviso.getByRole('button', { name: es.loadError.retry }).click()
    await expect(ficha(page, /^(Reino de )?España$/)).toBeVisible()
    await expect(page).toHaveURL(/pais=ESP/)
  })

  test('el nombre se anuncia al resolverse y al cambiar de país sin mover el foco del buscador', async ({ page }) => {
    await page.goto('./?pais=ESP&idioma=es')
    const estado = page.getByRole('complementary').getByRole('status')
    await expect(estado).toHaveText(/^(Reino de )?España$/)
    await expect(page.getByRole('status').filter({ hasText: /España/ })).toHaveCount(1)
    const caja = await buscar(page, 'francia', 'Francia')
    await expect(estado).toHaveText(/^(República Francesa|Francia)$/)
    await expect(caja).toBeFocused()
    // Al volver a abrir, el encabezado enfocado ya nace con el nombre: la región viva no lo repite.
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('complementary')).toHaveCount(0)
    await buscar(page, 'japon', 'Japón')
    await expect(page.getByRole('complementary').getByRole('heading', { level: 2 })).toBeFocused()
    await expect(page.getByRole('complementary').getByRole('heading', { level: 2 })).toHaveText('Japón')
    await expect(estado).toHaveText('')
  })

  test('volver a elegir el mismo país recentra la cámara', async ({ page }) => {
    await page.goto('./?idioma=es')
    await buscar(page, 'japon', 'Japón')
    await expect.poll(async () => (await camara(page))[0], { timeout: 30_000 }).toBeGreaterThan(125)
    await expect.poll(async () => (await camara(page))[2], { timeout: 30_000 }).toBeGreaterThan(3)
    const [encuadre] = await camara(page)
    const m = (await page.locator('#map').boundingBox())!
    await page.mouse.move(m.x + 600, m.y + 400)
    await page.mouse.down()
    await page.mouse.move(m.x + 350, m.y + 400, { steps: 8 })
    await page.mouse.up()
    await expect.poll(async () => Math.abs((await camara(page))[0] - encuadre), { timeout: 30_000 }).toBeGreaterThan(2)
    await buscar(page, 'japon', 'Japón')
    await expect.poll(async () => Math.abs((await camara(page))[0] - encuadre), { timeout: 30_000 }).toBeLessThan(0.5)
  })

  test('el aviso de error desaparece al pasar a un indicador que carga bien', async ({ page }) => {
    await page.route('**/data/indicators/esperanza-vida.json', (r) => r.fulfill({ status: 500 }))
    await page.goto('./?indicador=esperanza-vida&idioma=es')
    const aviso = page.getByRole('alert').filter({ hasText: es.loadError.message })
    await expect(aviso).toBeVisible()
    await page.getByRole('button', { name: poblacion.name.es, exact: true }).click()
    await expect(page.getByRole('slider', { name: es.dock.year })).toBeVisible()
    await expect(aviso).toHaveCount(0)
  })

  test('un clic en el mapa la abre y el país queda encuadrado fuera del panel', async ({ page }) => {
    await page.goto('./?idioma=es')
    // Relleno simétrico del encuadre (countryPadding): el centro libre es el del lienzo en x; en y, entre barra y pie.
    await elegirEnMapa(page, (x, y) => page.mouse.click(x, y), { x: 640, y: (88 + 800 - 32) / 2 })
  })

  test('el buscador la abre y el botón de cerrar devuelve el foco', async ({ page }) => {
    await page.goto('./?idioma=en')
    const caja = page.getByRole('combobox', { name: en.search.label })
    await caja.fill('japan')
    await expect(page.getByRole('option').first()).toHaveText('Japan')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    const panel = ficha(page, /^Japan$/)
    await expect(panel).toBeVisible()
    await expect(panel.locator('p[lang="ja"]')).toHaveText('日本')
    await expect(page).toHaveURL(/pais=JPN/)
    await panel.getByRole('button', { name: en.country.close }).click()
    await expect(panel).toHaveCount(0)
    await expect(caja).toBeFocused()
  })

  test('si falla facts.json, aviso global con reintento', async ({ page }) => {
    await page.route('**/data/countries/facts.json', (r) => r.fulfill({ status: 500 }))
    await page.goto('./?pais=ESP&idioma=es')
    const aviso = page.getByRole('alert').filter({ hasText: es.loadError.message })
    await expect(aviso).toBeVisible()
    await page.unroute('**/data/countries/facts.json')
    await aviso.getByRole('button', { name: es.loadError.retry }).click()
    await expect(ficha(page, /^(Reino de )?España$/)).toBeVisible()
    await expect(page.getByText(es.loadError.message)).toHaveCount(0)
    // El botón desaparece con el aviso: el foco pasa a la ficha, no a <body>.
    await expect(page.getByRole('complementary').getByRole('heading', { level: 2 })).toBeFocused()
  })
})

test.describe('ficha de país en móvil', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, locale: 'es-ES' })

  test('un toque en el mapa la abre y el país queda por encima de la hoja', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'Playwright no emula isMobile en WebKit de escritorio')
    await page.goto('./?idioma=es')
    // Hueco libre: entre la barra (88 px) y la hoja a media altura más su margen (406 + 16 px).
    await elegirEnMapa(page, (x, y) => page.touchscreen.tap(x, y), { x: 375 / 2, y: (88 + 812 - 406 - 16) / 2 })
  })

  test('abrir la ficha durante la reproducción la pausa (el dock queda oculto)', async ({ page }) => {
    await page.goto('./?indicador=esperanza-vida&anio=1960&idioma=es')
    const play = page.getByRole('button', { name: es.dock.play })
    await play.click()
    await expect(play).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: es.search.open }).click()
    await buscar(page, 'japon', 'Japón')
    await expect(page.getByRole('complementary')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(play).toHaveAttribute('aria-pressed', 'false')
  })

  test('hoja inferior con asa de tres posiciones por botón y teclado', async ({ page }) => {
    await page.goto('./?pais=ESP&idioma=es&indicador=esperanza-vida')
    const panel = ficha(page, /^(Reino de )?España$/)
    await expect(panel).toBeVisible()
    await expect(panel).toHaveAttribute('data-snap', 'half')
    // Oculta catálogo y clasificación.
    await expect(page.getByRole('region', { name: es.ranking.title })).toBeHidden()
    await expect(page.locator('.sidebar')).toBeHidden()
    const caja = (await panel.boundingBox())!
    expect(caja.y + caja.height).toBeLessThanOrEqual(812)
    await sinErroresAxe(page)

    // Teclado: Intro como botón y flechas. (WebKit no enfoca los botones al pulsarlos.)
    await panel.getByRole('button', { name: es.country.sheet.full }).focus()
    await page.keyboard.press('Enter')
    await expect(panel).toHaveAttribute('data-snap', 'full')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(panel).toHaveAttribute('data-snap', 'peek')
    // Toque: de asomada a media.
    await panel.getByRole('button', { name: es.country.sheet.half }).tap()
    await expect(panel).toHaveAttribute('data-snap', 'half')
    // Gesto: arrastrar el asa hacia arriba la lleva a la posición más cercana, la casi completa.
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
    const asa = (await panel.getByRole('button', { name: es.country.sheet.full }).boundingBox())!
    await page.mouse.move(asa.x + asa.width / 2, asa.y + asa.height / 2)
    await page.mouse.down()
    await page.mouse.move(asa.x + asa.width / 2, asa.y - 300, { steps: 10 })
    await page.mouse.up()
    await expect(panel).toHaveAttribute('data-snap', 'full')
  })
})
