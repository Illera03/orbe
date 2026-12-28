import { readFileSync } from 'node:fs'
import { expect, test } from './mapa'

// El proyecto usa locale es-ES.
const es = JSON.parse(readFileSync(new URL('../../src/i18n/es.json', import.meta.url), 'utf8'))
// Botón «Plano» del grupo en escritorio y botón único «Ver en plano» en móvil.
const brasil = new Intl.DisplayNames(['es'], { type: 'region' }).of('BR')!
const botonPlano = (isMobile: boolean) => (isMobile ? es.topbar.actions.mercator : es.topbar.projections.mercator)

// Capturas para revisar PR visuales: `npm run capturas`; salen en web/capturas/ (ignorada por git).
const vistas = [
  { nombre: 'escritorio', viewport: { width: 1280, height: 800 }, isMobile: false },
  { nombre: 'movil', viewport: { width: 375, height: 812 }, isMobile: true },
]
const casos = vistas.flatMap((vista) =>
  (['dark', 'light'] as const).flatMap((tema) => [false, true].map((plano) => ({ vista, tema, plano }))),
)

for (const { vista, tema, plano } of casos) {
  test.describe(() => {
    test.use({ viewport: vista.viewport, isMobile: vista.isMobile, hasTouch: vista.isMobile, colorScheme: tema })
    const nombre = `${vista.nombre}-${tema}${plano ? '-plano' : ''}`

    test(nombre, async ({ page }) => {
      // Las de plano llevan también el contador de ?fps=1, para revisarlo en los dos temas y en móvil.
      await page.goto(plano ? './?fps=1' : './')
      if (plano) {
        await page.getByRole('button', { name: botonPlano(vista.isMobile), exact: true }).click()
        await page.locator('#map[data-projection="mercator"]').waitFor({ timeout: 30_000 })
      }
      // El mapa marca data-idle con el evento `idle` de MapLibre: estilo, teselas y globo ya pintados.
      await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
      // Si la app ya gestiona temas con data-theme, se fuerza el que toca además de prefers-color-scheme.
      await page.evaluate((t) => {
        const html = document.documentElement
        if (html.hasAttribute('data-theme')) html.dataset.theme = t
      }, tema)
      // Las miniaturas de la entrada (en móvil, las que quedan fuera de la tira esperan a que se desplace).
      await expect(page.locator('.featured__image').first()).toHaveJSProperty('complete', true)
      await page.screenshot({ path: `capturas/${nombre}.png`, fullPage: true })
      // El buscador no depende de la proyección: solo se captura sobre el globo.
      if (plano) return
      // Buscador abierto con resultados (en móvil, tras pulsar su botón).
      if (vista.isMobile) await page.getByRole('button', { name: es.search.open }).click()
      await page.getByRole('combobox').fill('co')
      await page.getByRole('option').first().waitFor()
      await page.keyboard.press('ArrowDown')
      await page.screenshot({ path: `capturas/${nombre}-buscador.png`, fullPage: true })
      // Catálogo con un indicador activo y su ficha de fuente (en móvil, con la hoja abierta).
      await page.goto('./?indicador=esperanza-vida')
      await page.locator('.source').waitFor()
      await page.locator('#map[data-choropleth^="esperanza-vida:"]').waitFor({ timeout: 30_000 })
      await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
      // Espera a que acaben las transiciones CSS (la flecha del catálogo gira al abrirlo).
      const quieta = () => page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
      await quieta()
      await page.screenshot({ path: `capturas/${nombre}-catalogo.png`, fullPage: true })
      // Clasificación: en escritorio, tras volar a Brasil desde su fila y con su tooltip; en móvil, la hoja abierta.
      if (vista.isMobile) await page.getByRole('button', { name: es.ranking.title }).click()
      else {
        await page.getByRole('region', { name: es.ranking.title }).getByRole('button', { name: new RegExp(`: ${brasil} ?, `) }).click()
        const longitud = async () => Number((await page.locator('#map[data-idle]').getAttribute('data-camera'))!.split(',')[0])
        await expect.poll(longitud, { timeout: 30_000 }).toBeLessThan(-40)
        // Elegir el país abre su ficha en lugar de la clasificación: se cierra para volver a esta.
        await page.getByRole('complementary').waitFor()
        await page.keyboard.press('Escape')
        const mapa = (await page.locator('#map').boundingBox())!
        await page.mouse.move(mapa.x + mapa.width / 2, mapa.y + mapa.height / 2)
        await page.locator('.tooltip').waitFor()
      }
      await quieta()
      await page.screenshot({ path: `capturas/${nombre}-ranking.png`, fullPage: true })
      if (vista.isMobile) await page.keyboard.press('Escape')
      // Leyenda y año: con Inicio, el primer año (más países sin dato y valores por debajo del dominio).
      await page.getByRole('slider', { name: es.dock.year }).press('Home')
      await page.locator('#map[data-choropleth$=":1960"]').waitFor({ timeout: 30_000 })
      await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
      await page.screenshot({ path: `capturas/${nombre}-leyenda.png`, fullPage: true })
      // Tabla del indicador abierta (en móvil, a pantalla completa).
      await page.getByRole('button', { name: es.table.open }).click()
      await page.getByRole('table').getByRole('row').nth(1).waitFor()
      await page.screenshot({ path: `capturas/${nombre}-tabla.png`, fullPage: true })
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'detached' })
      // Vista completa del recorrido del corte (QA-4): catálogo, ficha, leyenda en 1960, clasificación y tooltip.
      await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
      await quieta()
      await page.screenshot({ path: `capturas/${nombre}-corte.png`, fullPage: true })
      if (vista.isMobile) {
        // Móvil: ficha desplegada con «Fuente» y, aparte, la hoja del catálogo abierta (que oculta la ficha).
        await page.getByRole('button', { name: es.source.source, exact: true }).click()
        await quieta()
        await page.screenshot({ path: `capturas/${nombre}-fuente.png`, fullPage: true })
        await page.getByRole('button', { name: es.catalog.title }).click()
        await quieta()
        await page.screenshot({ path: `capturas/${nombre}-hoja.png`, fullPage: true })
      }
      // Ficha de país (INT-10): panel a la derecha en escritorio; hoja inferior a media altura en móvil.
      await page.goto('./?indicador=esperanza-vida&pais=ESP')
      await page.getByRole('complementary').locator('img').waitFor()
      await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
      await quieta()
      await page.screenshot({ path: `capturas/${nombre}-ficha.png`, fullPage: true })
    })
  })
}

// Contenido de la ficha (INT-11 a INT-13) con datos y con huecos: `npm run capturas -- -g ficha-`.
const [escritorio, movil] = vistas
const apaisado = { nombre: 'apaisado', viewport: { width: 812, height: 375 }, isMobile: true }
const fichas = [
  { vista: escritorio, tema: 'dark', a3: 'ESP' },
  { vista: movil, tema: 'light', a3: 'ESP' },
  { vista: apaisado, tema: 'dark', a3: 'ESP' },
  { vista: movil, tema: 'dark', a3: 'TWN' },
] as const

for (const { vista, tema, a3 } of fichas) {
  test.describe(() => {
    test.use({ viewport: vista.viewport, isMobile: vista.isMobile, hasTouch: vista.isMobile, colorScheme: tema })
    const nombre = `ficha-${a3}-${vista.nombre}-${tema}`

    test(nombre, async ({ page }) => {
      test.setTimeout(120_000)
      await page.goto(`./?indicador=esperanza-vida&pais=${a3}`)
      const ficha = page.getByRole('complementary')
      await ficha.locator('.country__legend').waitFor({ timeout: 60_000 })
      if (a3 === 'ESP') await expect(ficha.locator('.country__plot svg')).toHaveCount(3, { timeout: 30_000 })
      await page.locator('#map[data-idle]').waitFor({ timeout: 30_000 })
      const foto = async (sufijo: string) => {
        await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
        await page.screenshot({ path: `capturas/${nombre}${sufijo}.png` })
      }
      await foto('')
      if (vista.isMobile) {
        await ficha.getByRole('button', { name: es.country.sheet.full }).click()
        await foto('-completa')
        await ficha.getByRole('button', { name: es.country.sheet.peek }).click()
        await foto('-asomada')
        await ficha.getByRole('button', { name: es.country.sheet.half }).click()
        await ficha.getByRole('button', { name: es.country.sheet.full }).click()
      }
      await ficha.getByRole('heading', { name: es.country.charts.title }).evaluate((el) => el.scrollIntoView())
      await foto('-graficas')
      await ficha.locator('summary', { hasText: es.country.sources }).click()
      await ficha.locator('.country__body').evaluate((el) => el.scrollTo(0, el.scrollHeight))
      await foto('-final')
    })
  })
}

for (const vista of vistas)
  for (const tema of ['dark', 'light'] as const)
    test.describe(() => {
      test.use({ viewport: vista.viewport, isMobile: vista.isMobile, hasTouch: vista.isMobile, colorScheme: tema })

      test(`${vista.nombre}-${tema}-acerca`, async ({ page }) => {
        await page.goto('./es/acerca/')
        await page.evaluate(() => document.fonts.ready)
        await page.screenshot({ path: `capturas/${vista.nombre}-${tema}-acerca.png`, fullPage: true })
      })
    })
