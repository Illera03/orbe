import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { axeWcag, expect, test } from './mapa'

const json = (ruta: string) => JSON.parse(readFileSync(new URL(ruta, import.meta.url), 'utf8'))
const es = json('../../src/i18n/es.json')
const en = json('../../src/i18n/en.json')
const publicadas = json('../../../data/layers.json')
const terremotos = publicadas.layers.find((l: { id: string }) => l.id === 'terremotos')
const LENTO = { timeout: 30_000 }

const sismo = (id: string, mag: number | null, lng: number, lat: number) => ({
  type: 'Feature',
  id,
  properties: { mag, place: id, time: 1_766_000_000_000 },
  geometry: { type: 'Point', coordinates: [lng, lat, 10] },
})
// Uno en el centro de la vista (Argelia), otro en el Atlántico y otro en las antípodas, en la cara oculta.
const SISMOS = [sismo('centro', 6, 0, 20), sismo('mar', 5, -35, 20), sismo('detras', 7, 179, -20)]

/** El USGS simulado: nada sale a la red real. */
const simular = (page: Page) =>
  page.route('https://earthquake.usgs.gov/**', (r) =>
    r.fulfill({ json: { type: 'FeatureCollection', features: SISMOS }, headers: { 'access-control-allow-origin': '*' } }),
  )

async function axe(page: Page) {
  const { violations } = await axeWcag(page).analyze()
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])
}

const mapa = (page: Page) => page.locator('#map')
async function centro(page: Page) {
  await page.locator('#map[data-idle]').waitFor(LENTO)
  const caja = (await mapa(page).boundingBox())!
  return { x: caja.x + caja.width / 2, y: caja.y + caja.height / 2 }
}

test.describe('capas en escritorio', () => {
  test.use({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', reducedMotion: 'reduce' })

  test('se activan en el panel, con su variante, leyenda y fuente, y se quitan', { tag: '@esencial' }, async ({ page, browserName }) => {
    await simular(page)
    await page.goto('./?cam=0,20,1.5,0,0')
    await page.getByRole('button', { name: es.layers.title, exact: true }).click()
    const casilla = page.getByRole('checkbox', { name: terremotos.name.es })
    await casilla.check()
    // Los dos de la cara visible; el de detrás no cuenta.
    await expect(mapa(page)).toHaveAttribute('data-overlays', 'terremotos:2', LENTO)
    await expect(page).toHaveURL(/capas=terremotos(&|$)/)

    await page.getByRole('combobox', { name: es.layers.variant.replace('{{name}}', terremotos.name.es) }).selectOption('semana')
    await expect(page).toHaveURL(/capas=terremotos:semana/)
    const leyenda = page.getByRole('region', { name: es.dock.legend })
    await expect(leyenda).toContainText('Última semana')
    await expect(leyenda).toContainText('≥ 8')
    const fuentes = page.getByRole('region', { name: es.source.layers })
    await expect(fuentes.getByRole('link', { name: es.source.usPublicDomain })).toHaveAttribute('href', terremotos.license.url)
    await expect(fuentes).toContainText(terremotos.license.attribution)
    // Firefox 159 se cierra (SIGSEGV) cuando axe analiza esta vista; sin axe no. Chromium y WebKit sí la comprueban.
    if (browserName !== 'firefox') await axe(page)

    await casilla.uncheck()
    await expect(mapa(page)).not.toHaveAttribute('data-overlays', LENTO)
    await expect(leyenda).toHaveCount(0)
  })

  test('con cinco capas la leyenda deja ver el globo y se recorre con teclado', async ({ page }) => {
    await simular(page)
    await page.goto('./?indicador=esperanza-vida&capas=terremotos,migrantes-origen,ciudades,patrimonio,volcanes&cam=0,20,1.5,0,0')
    await expect(mapa(page)).toHaveAttribute('data-overlays', /volcanes:/, LENTO)
    const dock = page.getByRole('region', { name: es.dock.title })
    const lista = dock.getByRole('list')
    await expect(lista.getByRole('listitem')).toHaveCount(5)
    await expect(lista).toContainText('≥ 8')
    expect((await dock.boundingBox())!.height / 800).toBeLessThan(0.32)
    await lista.focus()
    await expect(lista).toBeFocused()
    await axe(page)
  })

  test('un punto manda sobre el país, y sus fichas se sustituyen', async ({ page }) => {
    await simular(page)
    // Con cámara en la URL, el país no se encuadra y el punto queda en el centro.
    await page.goto('./?capas=terremotos&pais=MLI&cam=0,20,1.5,0,0')
    await expect(mapa(page)).toHaveAttribute('data-overlays', 'terremotos:2', LENTO)
    const { x, y } = await centro(page)
    await page.mouse.move(x, y)
    await expect(page.locator('.tooltip')).toContainText('centro')

    await expect(page.getByRole('complementary')).toHaveCount(1)
    await page.mouse.click(x, y)
    const ficha = page.getByRole('complementary', { name: 'centro' })
    await expect(ficha).toContainText('6,0')
    await expect(mapa(page)).not.toHaveAttribute('data-selected')
    await expect(page.getByRole('complementary')).toHaveCount(1)
    await expect(ficha.getByRole('heading')).toBeFocused()
    await axe(page)

    await page.keyboard.press('Escape')
    await expect(ficha).toHaveCount(0)
    await expect(page.locator('#map canvas')).toBeFocused()

    // Cerrarla es una entrada más, como en la de país: «atrás» la vuelve a abrir y otro «atrás» recupera la del país.
    await page.goBack()
    await expect(ficha).toBeVisible()
    await page.goBack()
    await expect(mapa(page)).toHaveAttribute('data-selected', 'MLI')
    await expect(ficha).toHaveCount(0)
    await expect(page.getByRole('complementary')).toHaveCount(1)

    // Al lado del punto, el clic es del país y cierra la ficha del punto.
    await page.mouse.click(x, y)
    await expect(ficha).toBeVisible()
    await page.mouse.click(x + 60, y)
    await expect(mapa(page)).toHaveAttribute('data-selected', /^[A-Z]{3}$/)
    await expect(ficha).toHaveCount(0)
  })

  test('«Reintentar» con la ficha de un punto abierta deja el foco en ella', async ({ page }) => {
    await simular(page)
    await page.route('**/data/indicators/esperanza-vida.json', (r) => r.fulfill({ status: 500 }))
    await page.goto('./?indicador=esperanza-vida&capas=terremotos&cam=0,20,1.5,0,0')
    await expect(mapa(page)).toHaveAttribute('data-overlays', 'terremotos:2', LENTO)
    const { x, y } = await centro(page)
    await page.mouse.click(x, y)
    const titulo = page.getByRole('complementary', { name: 'centro' }).getByRole('heading')
    await expect(titulo).toBeFocused()
    await page.getByRole('alert').getByRole('button', { name: es.loadError.retry }).click()
    await expect(titulo).toBeFocused()
  })

  test('si las capas no cargan, avisa al abrir el panel y «Reintentar» las trae', async ({ page }) => {
    let fallar = true
    await page.route('**/data/layers.json', (r) => (fallar ? r.fulfill({ status: 500 }) : r.continue()))
    await page.goto('./')
    const aviso = page.getByRole('alert').filter({ hasText: es.loadError.message })
    const capas = page.getByRole('button', { name: es.layers.title, exact: true })
    await expect(capas).toBeVisible()
    await expect(aviso).toHaveCount(0)
    await capas.click()
    await expect(aviso).toBeVisible()
    fallar = false
    await aviso.getByRole('button', { name: es.loadError.retry }).click()
    await expect(page.getByRole('checkbox', { name: terremotos.name.es })).toBeVisible()
    await expect(aviso).toHaveCount(0)
  })

  test('contrato: una capa añadida solo como datos sale en toda la interfaz', async ({ page }) => {
    const faros = {
      id: 'faros',
      name: { es: 'Faros', en: 'Lighthouses' },
      description: { es: 'Faros en servicio.', en: 'Lighthouses in service.' },
      kind: 'points',
      year: 2024,
      data: { type: 'geojson', file: 'layers/faros.json' },
      style: { color: 'heritage', icon: 'M2 22L12 2L22 22Z', size: { property: 'alto', domain: [10, 90], range: [12, 32] } },
      fields: [
        { property: 'alto', label: { es: 'Altura', en: 'Height' }, format: 'number', decimals: 1, unit: { es: 'm', en: 'm' } },
        { property: { es: 'nombre', en: 'name' }, label: { es: 'Nombre', en: 'Name' }, format: 'text', title: true },
        { property: 'obra', label: { es: 'Construcción', en: 'Built' }, format: 'year' },
      ],
      source: { name: 'Registro de faros', url: 'https://ejemplo.test/faros', accessed: '2026-12-01' },
      license: { id: 'CC0-1.0', url: 'https://ejemplo.test/cc0', attribution: 'Registro de faros, CC0', commercial: true },
    }
    const rutas = {
      ...faros,
      id: 'rutas',
      name: { es: 'Rutas', en: 'Routes' },
      kind: 'lines',
      data: { type: 'pmtiles', file: 'geo/countries.pmtiles', sourceLayer: 'countries' },
      style: { color: 'river' },
      fields: [{ property: 'ISO_A3', label: { es: 'Nombre', en: 'Name' }, format: 'text', title: true }],
    }
    await page.route('**/data/layers.json', (r) => r.fulfill({ json: { ...publicadas, layers: [...publicadas.layers, faros, rutas] } }))
    await page.route('**/data/layers/faros.json', (r) =>
      r.fulfill({
        json: {
          type: 'FeatureCollection',
          features: [
            { type: 'Feature', properties: { nombre: 'Torre', name: 'Tower', alto: 55, obra: -20 }, geometry: { type: 'Point', coordinates: [0, 20] } },
            { type: 'Feature', properties: { nombre: 'Cabo', name: 'Cape', alto: null, obra: 1890 }, geometry: { type: 'Point', coordinates: [-35, 20] } },
          ],
        },
      }),
    )
    await page.goto('./?cam=0,20,1.5,0,0&idioma=en')
    await page.getByRole('button', { name: en.layers.title, exact: true }).click()
    await page.getByRole('checkbox', { name: 'Routes' }).check()
    await page.getByRole('checkbox', { name: 'Lighthouses' }).check()
    await expect(mapa(page)).toHaveAttribute('data-overlays', /faros:2/, LENTO)

    const leyenda = page.getByRole('region', { name: en.dock.legend })
    for (const texto of ['Lighthouses', '2024 data', 'Height', '≤ 10', '≥ 90']) await expect(leyenda).toContainText(texto)
    const fuentes = page.getByRole('region', { name: en.source.layers })
    await expect(fuentes.getByRole('link', { name: 'Registro de faros' }).first()).toHaveAttribute('href', faros.source.url)

    const { x, y } = await centro(page)
    await page.mouse.move(x, y)
    for (const texto of ['Tower', '55.0 m', '20 BC']) await expect(page.locator('.tooltip')).toContainText(texto)

    await page.getByRole('button', { name: en.table.open }).click()
    const dialogo = page.getByRole('dialog')
    await dialogo.getByRole('combobox', { name: en.table.view }).selectOption('faros')
    await expect(dialogo.getByRole('columnheader')).toHaveText(['Name', 'Height', 'Built'])
    await expect(dialogo.getByRole('row').nth(2)).toHaveText(`Cape${en.values.noData}1890`)
    await axe(page)
    await dialogo.getByRole('combobox', { name: en.table.view }).selectOption('rutas')
    // De teselas: lo que enseña el mapa, por nombre si la capa no tiene tamaño.
    await expect(dialogo.getByRole('columnheader')).toHaveText(['Name'])
    await expect(dialogo.getByRole('rowheader', { name: 'DZA' })).toHaveCount(1)
  })
})

test.describe('capas en móvil', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, colorScheme: 'light', reducedMotion: 'reduce' })

  test('leyenda en una fila que se despliega, fuentes a un toque y ficha que no se tapa con la del país', async ({ page }) => {
    await simular(page)
    await page.goto('./?indicador=esperanza-vida&capas=terremotos,poblacion&cam=0,20,1.5,0,0')
    await expect(mapa(page)).toHaveAttribute('data-overlays', /^terremotos:1,poblacion:\d+$/, LENTO)
    const dock = page.getByRole('region', { name: es.dock.title })
    expect((await dock.boundingBox())!.height / 812).toBeLessThan(0.16)
    const desplegar = dock.getByRole('button', { name: /^Capas: / })
    expect((await desplegar.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await desplegar.click()
    await expect(dock).toContainText('≥ 8')
    await expect(dock).toContainText('500 M')
    await axe(page)
    await desplegar.click()

    await page.getByRole('button', { name: es.source.source, exact: true }).click()
    await expect(page.getByRole('link', { name: es.source.usPublicDomain })).toBeVisible()
    await page.getByRole('button', { name: es.source.source, exact: true }).click()

    // Con la ficha del país a media pantalla, el punto queda por encima de ella.
    await page.goto('./?indicador=esperanza-vida&capas=terremotos&pais=MLI&cam=0,-10,1.5,0,0')
    await expect(mapa(page)).toHaveAttribute('data-overlays', /^terremotos:/, LENTO)
    await expect(page.getByRole('complementary')).toHaveCount(1)
    const { x, y } = await centro(page)
    await page.touchscreen.tap(x, y - 104)
    const ficha = page.getByRole('complementary', { name: 'centro' })
    await expect(ficha).toBeVisible()
    await expect(page.getByRole('complementary')).toHaveCount(1)
    await expect(dock).toBeHidden()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    await axe(page)
    await ficha.getByRole('button', { name: es.country.close }).click()
    await expect(ficha).toHaveCount(0)
    await expect(dock).toBeVisible()
  })

  test('Escape pliega la leyenda y, en apaisado, desplegada deja ver el globo', async ({ page }) => {
    await simular(page)
    await page.setViewportSize({ width: 812, height: 375 })
    await page.goto('./?indicador=esperanza-vida&capas=terremotos,poblacion&cam=0,20,1.5,0,0')
    await expect(mapa(page)).toHaveAttribute('data-overlays', /terremotos:.*poblacion:/, LENTO)
    const dock = page.getByRole('region', { name: es.dock.title })
    const desplegar = dock.getByRole('button', { name: /^Capas: / })
    // Con ratón: Safari no lleva el foco a un botón al pulsarlo, y el Esc tiene que llegar igual.
    await desplegar.click()
    await expect(dock).toContainText('500 M')
    expect((await dock.boundingBox())!.height / 375).toBeLessThan(0.5)
    await axe(page)
    await page.keyboard.press('Escape')
    await expect(desplegar).toHaveAttribute('aria-expanded', 'false')
    await expect(desplegar).toBeFocused()
  })

  test('sin país previo, «atrás» cierra la ficha del punto sin salir; «adelante» y recargar la recuperan', async ({ page }) => {
    await simular(page)
    await page.goto('./?capas=terremotos&cam=0,20,1.5,0,0')
    await expect(mapa(page)).toHaveAttribute('data-overlays', /^terremotos:/, LENTO)
    const { x, y } = await centro(page)
    await page.touchscreen.tap(x, y)
    const ficha = page.getByRole('complementary', { name: 'centro' })
    await expect(ficha).toBeVisible()
    await page.goBack()
    await expect(ficha).toHaveCount(0)
    await expect(page).toHaveURL(/capas=terremotos/)
    await page.goForward()
    await expect(ficha).toBeVisible()
    await page.reload()
    await expect(ficha).toBeVisible(LENTO)
    await expect(mapa(page)).toHaveAttribute('data-overlays', /^terremotos:/, LENTO)
    await expect(ficha).toBeVisible()
    await page.goBack()
    await expect(ficha).toHaveCount(0)
    await expect(mapa(page)).toBeVisible()
  })
})
