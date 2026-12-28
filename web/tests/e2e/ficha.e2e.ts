import { readFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { axeWcag, expect, test } from './mapa'

const json = (ruta: string) => JSON.parse(readFileSync(new URL(ruta, import.meta.url), 'utf8'))
const es = json('../../src/i18n/es.json')
const en = json('../../src/i18n/en.json')
const poblacion = json('../../../data/catalog.json').indicators.find((i: { id: string }) => i.id === 'poblacion')

async function sinErroresAxe(page: Page) {
  const { violations } = await axeWcag(page).analyze()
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
  // WebKit pierde a veces la orden de escribir (#149): se repite. La escritura misma la prueba buscador.e2e.ts.
  await expect(async () => {
    await caja.fill(consulta)
    await expect(page.getByRole('option').first()).toHaveText(nombre, { timeout: 5_000 })
  }).toPass()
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
    // Oculto no tiene rol: se mira por su clase, antes de cerrar la ficha.
    await expect(page.locator('.year__button').first()).toHaveAttribute('aria-pressed', 'false')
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

// Lo que la ficha debe decir se calcula aquí desde los ficheros de datos, sin pasar por el código de la app.
type Serie = (number | null)[]
const catalogo: { id: string; decimals: number; unit: { es: string; en: string }; name: { es: string; en: string }; license: { attribution: string } }[] =
  json('../../../data/catalog.json').indicators
const meta = (id: string) => catalogo.find((i) => i.id === id)!
const hechos = json('../../../data/countries/facts.json')
const paises: string[] = json('../../../data/geo/countries.json').map((c: { a3: string }) => c.a3)
const leer = (id: string): { years: number[]; values: Record<string, Serie> } => json(`../../../data/indicators/${id}.json`)
const numero = (v: number, id: string, idioma = 'es') =>
  new Intl.NumberFormat(idioma, { minimumFractionDigits: meta(id).decimals, maximumFractionDigits: meta(id).decimals }).format(v)

function comparacion(id: string, a3: string, year: number, grupo: string[]) {
  const { years, values } = leer(id)
  const i = years.indexOf(year)
  const valor = values[a3][i]!
  const otros = grupo.map((c) => values[c]?.[i]).filter((v): v is number => v != null).sort((a, b) => a - b)
  const m = otros.length / 2
  return {
    valor,
    puesto: 1 + otros.filter((v) => v > valor).length,
    total: otros.length,
    mediana: otros.length % 2 ? otros[Math.floor(m)] : (otros[m - 1] + otros[m]) / 2,
  }
}

async function comprobarActivo(panel: Locator, year: number) {
  const activo = panel.locator('.country__active')
  const region = hechos.countries.ESP.region as keyof typeof es.regions
  const mundo = comparacion('esperanza-vida', 'ESP', year, paises)
  const cerca = comparacion('esperanza-vida', 'ESP', year, paises.filter((c) => hechos.countries[c]?.region === region))
  await expect(activo).toContainText(`${numero(mundo.valor, 'esperanza-vida')} años en ${year}`)
  await expect(activo).toContainText(`${mundo.puesto}.º de ${mundo.total} en el mundo`)
  await expect(activo).toContainText(`Mediana de los países: ${numero(mundo.mediana, 'esperanza-vida')} años`)
  await expect(activo).toContainText(`${cerca.puesto}.º de ${cerca.total} en ${es.regions[region]}`)
  await expect(activo).toContainText(`Mediana de los países: ${numero(cerca.mediana, 'esperanza-vida')} años`)
}

test.describe('contenido de la ficha', () => {
  test.use({ viewport: { width: 1280, height: 800 }, locale: 'es-ES' })
  test.beforeEach(() => test.setTimeout(90_000))
  const LENTO = { timeout: 30_000 }

  test('España: indicador activo, datos clave, gráficas y fuentes salen de los datos; siguen al año y al idioma', async ({ page }) => {
    await page.goto('./?pais=ESP&idioma=es&indicador=esperanza-vida')
    const panel = page.getByRole('complementary')
    const { years } = leer('esperanza-vida')
    await expect(panel.locator('.country__plot svg')).toHaveCount(3, LENTO)
    await comprobarActivo(panel, years[years.length - 1])

    for (const id of ['superficie', 'pib-per-capita-ppa', 'esperanza-vida']) {
      const { years, values } = leer(id)
      const i = values.ESP.map((v) => v !== null).lastIndexOf(true)
      const dato = panel.locator(`.country__facts [data-indicator="${id}"] dd`)
      await expect(dato).toHaveText(`${numero(values.ESP[i]!, id)} ${meta(id).unit.es}, ${years[i]}`)
    }
    await expect(panel.locator('.country__facts')).toContainText('CapitalMadrid')

    // Texto alternativo con las cifras completas del primer y el último año con dato.
    const pob = leer('poblacion')
    const [a, b] = [pob.values.ESP.findIndex((v) => v !== null), pob.values.ESP.map((v) => v !== null).lastIndexOf(true)]
    const habitantes = (i: number) => `${numero(pob.values.ESP[i]!, 'poblacion')} habitantes en ${pob.years[i]}`
    await expect(panel.getByRole('img', { name: `Población: ${habitantes(a)} y ${habitantes(b)}.` })).toBeVisible()
    // Cada eje Y con sus cifras, también en escala log.
    for (const grafica of await panel.locator('.country__plot').all())
      expect(await grafica.locator('[aria-label="y-axis tick label"] text').count()).toBeGreaterThanOrEqual(2)
    // El activo ya es una de las gráficas fijas: no se repite.
    await expect(panel.locator('.country__chart')).toHaveCount(3)

    await panel.locator('.country__sources summary').click()
    for (const { license } of [...hechos.sources, meta('poblacion'), meta('superficie')])
      await expect(panel.locator('.country__sources')).toContainText(license.attribution)
    await expect(panel.locator('.country__sources [lang="en"]').first()).toHaveText(hechos.sources[0].license.attribution)
    await sinErroresAxe(page)

    // Otro año: cambian el activo y la marca, y Plot no vuelve a dibujar.
    await panel.locator('.country__plot svg').first().evaluate((svg) => svg.setAttribute('data-original', ''))
    await page.getByRole('slider', { name: es.dock.year }).press('Home')
    await comprobarActivo(panel, years[0])
    await expect(panel.locator('[data-indicator="esperanza-vida"] .country__year-mark')).toHaveAttribute('data-year', `${years[0]}`)
    await expect(panel.locator('.country__plot svg').first()).toHaveAttribute('data-original', '')

    await page.getByRole('button', { name: es.topbar.languageCodes.en, exact: true }).click()
    const { puesto, total } = comparacion('esperanza-vida', 'ESP', years[0], paises)
    const sufijo = { one: 'st', two: 'nd', few: 'rd', other: 'th' }[new Intl.PluralRules('en', { type: 'ordinal' }).select(puesto) as 'one']
    await expect(panel.locator('.country__active')).toContainText(`${puesto}${sufijo} of ${total} worldwide`)
    await expect(panel.locator('.country__facts')).toContainText(meta('superficie').name.en)
    await expect(panel.getByRole('heading', { name: en.country.charts.title })).toBeVisible()
  })

  test('Sudáfrica con tres capitales; sin indicador activo no hay comparación', async ({ page }) => {
    await page.goto('./?pais=ZAF&idioma=es')
    const datos = page.getByRole('complementary').locator('.country__facts')
    const capitales = hechos.countries.ZAF.capitals.map((c: { es: string }) => c.es)
    expect(capitales).toHaveLength(3)
    await expect(datos).toContainText(`Capitales${new Intl.ListFormat('es').format(capitales)}`, LENTO)
    // Los once, también los que Chromium no sabe nombrar con Intl.DisplayNames (suazi, venda, ndebele).
    const idiomas = hechos.countries.ZAF.languages.map((c: string) => hechos.names.languages[c].es)
    expect(idiomas).toHaveLength(11)
    await expect(datos).toContainText(new Intl.ListFormat('es').format(idiomas))
    await expect(page.locator('.country__active')).toHaveCount(0)
  })

  test('territorio sin datos ni región: «Sin dato», nunca vacío', async ({ page }) => {
    await page.goto('./?pais=ATF&idioma=es&indicador=esperanza-vida')
    const panel = page.getByRole('complementary')
    const { years } = leer('esperanza-vida')
    await expect(panel.locator('.country__active')).toContainText(`Sin dato en ${years[years.length - 1]}`, LENTO)
    await expect(panel.locator('.country__active')).toContainText(es.country.active.noRegion)
    // Cuatro indicadores e idiomas; capital y moneda sí las tiene.
    await expect(panel.locator('.country__facts dd').filter({ hasText: es.values.noData })).toHaveCount(5)
    await expect(panel.locator('.country__chart').filter({ hasText: es.values.noData })).toHaveCount(3)
    await expect(panel.locator('dd:empty')).toHaveCount(0)
  })

  test('en un indicador de orden ascendente, la ficha dice que el puesto 1 es el valor más bajo', async ({ page }) => {
    await page.goto('./?pais=ESP&idioma=es&indicador=mortalidad-infantil')
    const activo = page.getByRole('complementary').locator('.country__active')
    await expect(activo).toContainText(es.country.active.ascending, LENTO)
    await page.getByRole('button', { name: meta('esperanza-vida').name.es, exact: true }).click()
    await expect(activo).toContainText('en el mundo', LENTO)
    await expect(activo).not.toContainText(es.country.active.ascending)
  })

  test('el puesto dice los empates, en es y en', async ({ page }) => {
    await page.goto('./?pais=FRA&idioma=es&indicador=acceso-electricidad')
    const activo = page.getByRole('complementary').locator('.country__active')
    const { years, values } = leer('acceso-electricidad')
    const { valor, puesto, total } = comparacion('acceso-electricidad', 'FRA', years[years.length - 1], paises)
    const otros = paises.filter((c) => values[c]?.[years.length - 1] === valor).length - 1
    expect(otros).toBeGreaterThan(1)
    await expect(activo).toContainText(`${puesto}.º de ${total} en el mundo, junto con otros ${otros} países`, LENTO)
    await page.getByRole('button', { name: es.topbar.languageCodes.en, exact: true }).click()
    await expect(activo).toContainText(`of ${total} worldwide, tied with ${otros} other countries`)
  })

  test('la gráfica de CO₂ de Australia empieza en 1811, sin los ceros desde 1750', async ({ page }) => {
    await page.goto('./?pais=AUS&idioma=es&indicador=co2-per-capita')
    const { years, values } = leer('co2-per-capita')
    const i = values.AUS.findIndex((v) => v !== null && v !== 0)
    expect(values.AUS.slice(0, i)).toContain(0)
    const grafica = page.getByRole('complementary').locator('.country__chart[data-indicator="co2-per-capita"]')
    await expect(grafica.getByRole('img')).toHaveAttribute(
      'aria-label',
      new RegExp(`: ${numero(values.AUS[i]!, 'co2-per-capita')} .* en ${years[i]} y `),
      LENTO,
    )
  })

  test('al cerrar la ficha se va el aviso de sus indicadores fijos', async ({ page }) => {
    await page.route('**/data/indicators/superficie.json', (r) => r.fulfill({ status: 500 }))
    await page.goto('./?pais=ESP&idioma=es')
    const aviso = page.getByRole('alert').filter({ hasText: es.loadError.message })
    await expect(aviso).toBeVisible(LENTO)
    await page.getByRole('button', { name: es.country.close }).click()
    await expect(page.getByRole('complementary')).toHaveCount(0)
    await expect(aviso).toHaveCount(0)
  })

  test('si no se descarga Plot, avisa y el resto de la ficha sigue', async ({ page }) => {
    await page.route('**/assets/PlotCanvas-*.js', (r) => r.fulfill({ status: 404 }))
    await page.goto('./?pais=ESP&idioma=es&indicador=esperanza-vida')
    const panel = page.getByRole('complementary')
    await expect(page.getByRole('alert').filter({ hasText: es.loadError.message })).toBeVisible(LENTO)
    await expect(panel.locator('.country__facts')).toContainText('Madrid')
    await expect(panel.getByRole('img', { name: /^Población: / })).toBeVisible()
    await expect(panel.locator('.country__plot svg')).toHaveCount(0)
  })
})

for (const [nombre, viewport] of [
  ['vertical', { width: 375, height: 812 }],
  ['apaisado', { width: 812, height: 375 }],
] as const) {
  test.describe(`contenido de la ficha en móvil ${nombre}`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true, locale: 'es-ES', colorScheme: 'light' })

    test('asomada se ven el nombre y el valor; a media altura queda cuerpo que leer', async ({ page, browserName }) => {
      test.skip(browserName === 'webkit', 'Playwright no emula isMobile (pointer: coarse) en WebKit de escritorio')
      test.setTimeout(90_000)
      await page.goto('./?pais=ESP&idioma=es&indicador=esperanza-vida')
      const panel = page.getByRole('complementary')
      await expect(panel.locator('.country__plot svg')).toHaveCount(3, { timeout: 30_000 })
      await sinErroresAxe(page)
      expect((await panel.locator('.country__body').boundingBox())!.height).toBeGreaterThan(100)

      const asa = panel.locator('.country__handle')
      await asa.press('ArrowDown')
      await expect(panel).toHaveAttribute('data-snap', 'peek')
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
      for (const parte of [panel.getByRole('heading', { level: 2 }), panel.locator('.country__active-value strong')])
        await expect(parte).toBeInViewport({ ratio: 1 })
      // Dentro del hueco visible de la hoja, no solo del lienzo.
      const hoja = (await panel.boundingBox())!
      const valor = (await panel.locator('.country__active-value').boundingBox())!
      expect(valor.y + valor.height).toBeLessThanOrEqual(hoja.y + hoja.height)
    })
  })
}

for (const [nombre, viewport] of [['escritorio', { width: 1280, height: 800 }], ['móvil', { width: 375, height: 812 }]] as const)
  test.describe(`ficha que llega tarde, ${nombre}`, () => {
    test.use({ viewport, reducedMotion: 'reduce' })

    test('no quita el foco a quien ya escribe en el buscador; si nadie lo ha movido, sí lo recibe', async ({ page }) => {
      let soltar = () => {}
      await page.route('**/CountrySheet-*.js', async (r) => {
        await new Promise<void>((ok) => (soltar = ok))
        await r.continue()
      })
      const buscar = async (texto: string) => {
        if (nombre === 'móvil') await page.getByRole('button', { name: es.search.open }).click()
        await page.getByRole('combobox').fill('')
        await page.getByRole('combobox').pressSequentially(texto)
        await expect(page.getByRole('option').first()).toBeVisible()
      }
      await page.goto('./')
      await buscar('japon')
      await page.getByRole('option').first().click()
      await expect(page).toHaveURL(/pais=JPN/)
      await buscar('nueva zel')
      soltar()
      await expect(page.locator('.country')).toBeVisible()
      await page.getByRole('combobox').pressSequentially('anda')
      await expect(page.getByRole('combobox')).toHaveValue('nueva zelanda')
      await expect(page.getByRole('option').first()).toBeVisible()

      await page.goto('./')
      await buscar('japon')
      await page.getByRole('option').first().click()
      await expect(page).toHaveURL(/pais=JPN/)
      soltar()
      await expect(page.locator('#country-title')).toBeFocused()
    })
  })
