import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from './mapa'

// Recorridos de M3 (QA-7): enlace compartido con todos los parámetros y navegación por el historial.
const json = (ruta: string) => JSON.parse(readFileSync(new URL(ruta, import.meta.url), 'utf8'))
const textos = { es: json('../../src/i18n/es.json'), en: json('../../src/i18n/en.json') }
const indicador = (id: string) => json('../../../data/catalog.json').indicators.find((i: { id: string }) => i.id === id)
const vida = indicador('esperanza-vida')
const poblacion = indicador('poblacion')

// Movimiento reducido: los vuelos acaban al instante y nada depende de los fotogramas que dé el equipo.
test.use({ viewport: { width: 1280, height: 800 }, locale: 'es-ES', reducedMotion: 'reduce' })

const LENTO = { timeout: 30_000 }
const entradas = (page: Page) => page.evaluate(() => history.length)
const titulo = (lng: 'es' | 'en') => `${textos[lng].app.title} · ${textos[lng].app.tagline}`

test('un enlace con todos los parámetros reproduce la vista sin tocar la URL', async ({ page }) => {
  const en = textos.en
  // Entradas del historial antes de que arranque la app.
  await page.addInitScript(() => Object.assign(window, { alEntrar: history.length }))
  const consulta = '?indicador=esperanza-vida&anio=1990&modo=tiempo&cam=139.5,36,4,10,20&pais=JPN&idioma=en&proyeccion=plano'
  await page.goto(`./${consulta}`)

  const mapa = page.locator('#map')
  await expect(mapa).toHaveAttribute('data-choropleth', 'esperanza-vida:1990', LENTO)
  await expect(mapa).toHaveAttribute('data-idle', '', LENTO)
  await expect(mapa).toHaveAttribute('data-projection', 'mercator')
  await expect(mapa).toHaveAttribute('data-camera', '139.5000,36.0000,4.0000,20.0000')
  await expect(mapa).toHaveAttribute('data-selected', 'JPN')

  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page).toHaveTitle(titulo('en'))
  const pulsado = (grupo: string, boton: string) =>
    expect(page.getByRole('group', { name: grupo }).getByRole('button', { name: boton, exact: true })).toHaveAttribute('aria-pressed', 'true')
  await pulsado(en.topbar.language, en.topbar.languageCodes.en)
  await pulsado(en.topbar.projection, en.topbar.projections.mercator)
  await expect(page.getByRole('button', { name: vida.name.en, exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('slider', { name: en.dock.year })).toHaveValue('1990')
  // El enlace abre el modo tiempo en pausa.
  await expect(page.getByRole('button', { name: en.dock.play })).toHaveAttribute('aria-pressed', 'false')

  const ficha = page.getByRole('complementary', { name: 'Japan' })
  await expect(ficha.locator('.country__active')).toContainText(`${vida.unit.en} in 1990`)
  await expect(ficha.locator('.country__plot svg')).toHaveCount(3, LENTO)
  // La ficha en español ya pasa axe en ficha.e2e.ts.
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])

  expect(new URL(page.url()).search).toBe(consulta)
  expect(await entradas(page)).toBe(await page.evaluate(() => (window as unknown as { alEntrar: number }).alEntrar))
})

test('atrás y adelante por indicador, país, año e idioma devuelven cada estado', { tag: '@esencial' }, async ({ page }) => {
  await page.goto('./?indicador=poblacion&cam=0,20,2,0,0&idioma=es')
  const mapa = page.locator('#map')
  const año = page.locator('.year__slider')

  interface Estado {
    coropleta: string
    pais: string | null
    lng: 'es' | 'en'
  }
  async function comprobar({ coropleta, pais, lng }: Estado) {
    await expect(mapa).toHaveAttribute('data-choropleth', coropleta, LENTO)
    await expect(año).toHaveValue(coropleta.split(':')[1])
    await expect(page.locator('html')).toHaveAttribute('lang', lng)
    await expect(page).toHaveTitle(titulo(lng))
    if (!pais) {
      await expect(mapa).not.toHaveAttribute('data-selected')
      return expect(page.getByRole('complementary')).toHaveCount(0)
    }
    await expect(mapa).toHaveAttribute('data-selected', pais)
    const nombre = new Intl.DisplayNames([lng], { type: 'region' }).of('JP')!
    await expect(page.getByRole('complementary', { name: nombre })).toBeVisible()
  }

  const estados: (Estado & { url: string })[] = []
  let largo = 0
  /** Comprueba el estado al que se acaba de llegar, que es una sola entrada más, y lo apunta con su URL. */
  async function apuntar(estado: Estado) {
    await comprobar(estado)
    if (estados.length) expect(await entradas(page)).toBe(largo + 1)
    largo = await entradas(page)
    estados.push({ ...estado, url: page.url() })
  }

  const ultimo = `esperanza-vida:${vida.latestYear}`
  const primero = `esperanza-vida:${vida.years[0]}`
  await apuntar({ coropleta: `poblacion:${poblacion.latestYear}`, pais: null, lng: 'es' })

  await page.getByRole('button', { name: vida.name.es, exact: true }).click()
  await apuntar({ coropleta: ultimo, pais: null, lng: 'es' })

  await page.getByRole('combobox', { name: textos.es.search.label }).fill('japon')
  await expect(page.getByRole('option').first()).toHaveText('Japón')
  await page.keyboard.press('Enter')
  // La cámara del encuadre se escribe en la entrada del país, sin crear otra.
  await expect.poll(() => Number(new URL(page.url()).searchParams.get('cam')?.split(',')[0]), LENTO).toBeGreaterThan(125)
  await apuntar({ coropleta: ultimo, pais: 'JPN', lng: 'es' })

  // Arrastre del último año al primero.
  const pista = (await año.boundingBox())!
  const y = pista.y + pista.height / 2
  await page.mouse.move(pista.x + pista.width - 2, y)
  await page.mouse.down()
  for (const parte of [0.7, 0.3, 0]) await page.mouse.move(pista.x + 2 + (pista.width - 4) * parte, y)
  await page.mouse.up()
  await apuntar({ coropleta: primero, pais: 'JPN', lng: 'es' })

  await page.getByRole('button', { name: textos.es.topbar.languageCodes.en, exact: true }).click()
  await apuntar({ coropleta: primero, pais: 'JPN', lng: 'en' })

  const volver = async (estado: Estado & { url: string }) => {
    await comprobar(estado)
    // Con su cámara: la URL entera es la de entonces.
    await expect(page).toHaveURL(estado.url)
  }
  for (const estado of estados.slice(0, -1).reverse()) {
    await page.goBack()
    await volver(estado)
  }
  for (const estado of estados.slice(1)) {
    await page.goForward()
    await volver(estado)
  }
  expect(await entradas(page)).toBe(largo)
})
