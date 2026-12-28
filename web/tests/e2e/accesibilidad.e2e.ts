// Fallos de la auditoría WCAG 2.2 AA (docs/accesibilidad.md) que axe no detecta: cada prueba lleva su código.
import { readFileSync } from 'node:fs'
import type { Locator } from '@playwright/test'
import { axeWcag, expect, test } from './mapa'

const json = (ruta: string) => JSON.parse(readFileSync(new URL(ruta, import.meta.url), 'utf8'))
const es = json('../../src/i18n/es.json')
const indicadores: { id: string; layer: string; unit: Record<string, string> }[] = json('../../../data/catalog.json').indicators
const LENTO = { timeout: 30_000 }
const ESPACIADO = '* { letter-spacing: 0.12em !important; word-spacing: 0.16em !important; line-height: 1.5 !important }'

test.use({ viewport: { width: 1280, height: 800 }, locale: 'es-ES', colorScheme: 'dark', reducedMotion: 'reduce' })

// Nada de aquí depende del mapa base: sin él, no se espera a la red externa.
test.beforeEach(({ page }) => page.route('**/tiles.openfreemap.org/planet/**', (r) => r.abort()))

/** Se puede llegar a él desplazándose y lo que se ve en su centro es él, no algo que lo tape. */
async function alcanzable(control: Locator) {
  await control.scrollIntoViewIfNeeded()
  await expect
    .poll(() =>
      control.evaluate((el) => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(x + width / 2, y + height / 2))
      }),
    )
    .toBe(true)
}

test('F1: ríos y ciudades se listan por importancia y población, y la fila abre su ficha', async ({ page }) => {
  await page.goto('./?capas=rios,ciudades&cam=-60,-5,4,0,0')
  await page.locator('#map[data-idle]').waitFor(LENTO)
  await page.getByRole('button', { name: es.table.open }).click()
  const dialogo = page.getByRole('dialog')
  const nombres = dialogo.getByRole('rowheader')
  await expect(nombres.filter({ hasText: /^Amazonas$/ })).toHaveCount(1)

  await dialogo.getByLabel(es.table.view).selectOption('ciudades')
  await expect(nombres.first()).toHaveText('São Paulo')
  await expect(dialogo.getByRole('columnheader', { name: 'Población' })).toHaveAttribute('aria-sort', 'descending')
  await expect(dialogo).toContainText(es.table.visibleTop.replace('{{count}}', '100').replace('{{field}}', 'Población'))
  await expect(nombres).toHaveCount(100)
  await expect(dialogo).not.toContainText(es.values.noData)
  expect((await axeWcag(page).analyze()).violations.map((v) => v.id)).toEqual([])

  await nombres.first().getByRole('button').focus()
  await page.keyboard.press('Enter')
  await expect(dialogo).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'São Paulo' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: es.table.open })).toBeFocused()
})

for (const [width, height, tactil] of [[640, 400, false], [640, 360, false], [812, 375, true], [320, 256, false]] as const)
  test.describe(`F2: ventana de ${width}×${height}`, () => {
    test.use({ viewport: { width, height }, isMobile: tactil, hasTouch: tactil })

    test('la barra no tapa los paneles abiertos y todo se alcanza', async ({ page }) => {
      await page.goto('./?indicador=desempleo&capas=rios')
      await expect(page.locator('.legend__bar')).toBeVisible()
      for (const [panel, boton] of [['.ranking', '.ranking__toggle'], ['.source', '.source__more'], ['.catalog', '.catalog__toggle']]) {
        const cabecera = page.locator(boton)
        await alcanzable(cabecera)
        await cabecera.click()
        await expect(cabecera).toHaveAttribute('aria-expanded', 'true')
        await alcanzable(cabecera)
        await alcanzable(page.locator(panel).locator('a, .ranking__row').last())
        // El catálogo y la clasificación ocupan también el sitio de la leyenda y el año, que vuelven al cerrarlos.
        const anio = page.getByRole('slider', { name: es.dock.year })
        if (panel === '.source') await alcanzable(anio)
        else await expect(anio).toBeHidden()
        await alcanzable(cabecera)
        await cabecera.click()
        await alcanzable(anio)
      }
      await page.goto('./?pais=COD')
      const nombre = page.locator('.country__name')
      await expect(nombre).toBeVisible()
      expect((await nombre.boundingBox())!.width).toBeGreaterThan(100)
      await alcanzable(page.getByRole('button', { name: es.country.close }))

      // La última opción del buscador, a la que se llega con la flecha hacia arriba.
      await page.goto('./')
      await page.getByRole('button', { name: es.search.open }).click()
      await page.getByRole('combobox').fill('co')
      // Países e indicadores llegan por separado.
      for (const grupo of Object.values<string>(es.search.groups)) await expect(page.getByRole('group', { name: grupo })).toBeVisible()
      const opciones = page.getByRole('option')
      await page.keyboard.press('ArrowUp')
      await expect(opciones.last()).toHaveAttribute('aria-selected', 'true')
      await expect(opciones.last()).toBeInViewport({ ratio: 1 })
    })
  })

test.describe('F1 con el globo girando', () => {
  test.use({ girar: true, reducedMotion: 'no-preference' })

  test('la lista no cambia mientras está abierta', async ({ page }) => {
    await page.goto('./?capas=ciudades')
    await page.locator('#map[data-spinning]').waitFor()
    await page.getByRole('button', { name: es.table.open }).click()
    const nombres = page.getByRole('dialog').getByRole('rowheader')
    await expect(nombres.nth(3)).toBeVisible(LENTO)
    const antes = await nombres.allTextContents()
    await page.waitForTimeout(8000)
    await expect(page.locator('#map[data-spinning]')).toHaveCount(1)
    expect(await nombres.allTextContents()).toEqual(antes)
  })
})

test('F1: si las teselas fallaron, abrir la tabla otra vez las vuelve a pedir', async ({ page }) => {
  await page.route('**/data/layers/rios.pmtiles', (r) => r.abort())
  await page.goto('./?capas=rios&cam=-60,-5,4,0,0')
  const abrir = page.getByRole('button', { name: es.table.open })
  await abrir.click()
  const dialogo = page.getByRole('dialog')
  await expect(dialogo.getByRole('alert')).toHaveText(es.table.error, LENTO)
  await page.unroute('**/data/layers/rios.pmtiles')
  await page.keyboard.press('Escape')
  await abrir.click()
  await expect(dialogo.getByRole('rowheader', { name: 'Amazonas' })).toBeVisible(LENTO)
})

test.describe('F1 en móvil', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true })

  test('la tabla de ríos cabe a lo ancho', async ({ page }) => {
    await page.goto('./?capas=rios')
    await page.getByRole('button', { name: es.table.open }).click()
    await expect(page.locator('.table__open').first()).toBeVisible(LENTO)
    expect(await page.getByRole('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  })
})

test.describe('F3: leyenda', () => {
  test.use({ viewport: { width: 320, height: 640 } })

  // Las de unidad más larga y las burbujas, con el espaciado de texto de 1.4.12, que ocupa más que el normal.
  for (const idioma of ['es', 'en']) {
    test(`ninguna se corta a 320, 375 ni 660 px, ${idioma}`, async ({ page }) => {
      const cortadas: string[] = []
      const largas = [...indicadores].sort((a, b) => b.unit[idioma].length - a.unit[idioma].length).slice(0, 7)
      const burbujas = indicadores.find((i) => i.layer === 'bubbles')!
      // La leyenda no necesita el mapa, y pintarlo por software en CI se comía casi todo el tiempo de la prueba.
      await page.addInitScript(() => {
        HTMLCanvasElement.prototype.getContext = () => null
      })
      await page.goto(`./${idioma}/?indicador=${indicadores[0].id}`)
      await page.addStyleTag({ content: ESPACIADO })
      for (const { id } of [...largas, burbujas]) {
        await page.evaluate((indicador) => {
          const url = new URL(location.href)
          url.searchParams.set('indicador', indicador)
          history.replaceState(null, '', url)
          dispatchEvent(new PopStateEvent('popstate'))
        }, id)
        await page.locator(id === burbujas.id ? '.legend .sizes__ref' : '.legend__bar').first().waitFor()
        for (const width of [320, 375, 660]) {
          await page.setViewportSize({ width, height: 640 })
          const mal = await page.evaluate(() => {
            const dock = document.querySelector('.dock')!.getBoundingClientRect()
            return [...document.querySelectorAll('.legend__value, .legend__unit, .legend__nodata, .sizes__ref')].some((el) => {
              const caja = el.getBoundingClientRect()
              return caja.left < dock.left || caja.right > dock.right || caja.bottom > dock.bottom || el.scrollWidth > el.clientWidth + 1
            })
          })
          if (mal) cortadas.push(`${id} (${idioma}, ${width} px)`)
        }
      }
      expect(cortadas).toEqual([])
    })
  }

  test('«Ocultas en 3D» se lee entera a 660 px', async ({ page }) => {
    await page.setViewportSize({ width: 660, height: 800 })
    await page.goto('./?indicador=desempleo&capas=rios,ciudades,volcanes,aeropuertos,patrimonio&extrusion=1')
    await page.addStyleTag({ content: ESPACIADO })
    const nota = page.locator('.dock__note')
    await expect(nota).toBeVisible()
    expect(await nota.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true)
  })

  test('el botón de la clasificación no tapa la fuente desplegada', async ({ page }) => {
    await page.goto('./?indicador=desempleo')
    await page.locator('.source__more').click()
    const fuente = (await page.locator('.source').boundingBox())!
    const boton = await page.locator('.ranking').boundingBox()
    expect(!boton || boton.y + boton.height <= fuente.y || boton.x >= fuente.x + fuente.width).toBe(true)
  })
})

test('F5: Esc quita los datos del puntero y la explicación del 3D, que admite el puntero encima', async ({ page }) => {
  await page.goto('./?indicador=desempleo&cam=0,20,1.5,0,0')
  await expect(page.locator('#map')).toHaveAttribute('data-choropleth', /^desempleo:/, LENTO)
  await page.locator('#map[data-idle]').waitFor(LENTO)
  const datos = page.locator('.tooltip')
  await page.mouse.move(640, 400)
  await expect(datos).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(datos).toHaveCount(0)
  await page.mouse.move(645, 400)
  await expect(datos).toBeVisible()

  await page.goto('./')
  const boton = page.getByRole('button', { name: es.extrusion.label })
  const pista = page.locator('.topbar__hint')
  await boton.hover()
  await expect(pista).toHaveCSS('opacity', '1')
  // Paso a paso, también por el hueco entre los dos.
  const { x, y, height } = (await boton.boundingBox())!
  const destino = (await pista.boundingBox())!
  for (let py = y + height - 2; py < destino.y + 10; py += 2) {
    await page.mouse.move(x + 10, py)
    await expect(pista).toHaveCSS('opacity', '1')
  }
  await page.keyboard.press('Escape')
  await expect(pista).toHaveCSS('opacity', '0')
  // Un Esc, una sola cosa: con la ficha abierta, primero la explicación, tanto con el puntero como con el foco.
  await page.goto('./?pais=ESP')
  const ficha = page.getByRole('complementary')
  await expect(ficha).toBeVisible()
  await page.mouse.move(640, 400)
  for (const mostrar of [() => boton.hover(), () => boton.focus()]) {
    await mostrar()
    await expect(pista).toHaveCSS('opacity', '1')
    await page.keyboard.press('Escape')
    await expect(pista).toHaveCSS('opacity', '0')
    await expect(ficha).toBeVisible()
    await page.mouse.move(640, 400)
  }
  await page.keyboard.press('Escape')
  await expect(ficha).toHaveCount(0)
  await page.mouse.move(640, 400)
  await boton.hover()
  await expect(pista).toHaveCSS('opacity', '1')
})

for (const colorScheme of ['dark', 'light'] as const)
  test.describe(`F6: tema ${colorScheme}`, () => {
    test.use({ colorScheme })

    test('el botón activo lleva un contorno interior de 3:1 o más', async ({ page }) => {
      await page.goto('./?indicador=desempleo&extrusion=1')
      const activos = page.getByRole('banner').locator('button[aria-pressed="true"]')
      await expect(activos).toHaveCount(4)
      // A mitad de la transición del fondo el contraste es otro.
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
      const contrastes = await activos.evaluateAll((botones) => {
        const lienzo = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
        const luz = (...capas: string[]) => {
          for (const color of capas) {
            lienzo.fillStyle = color
            lienzo.fillRect(0, 0, 1, 1)
          }
          const [r, g, b] = [...lienzo.getImageData(0, 0, 1, 1).data].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
          return 0.2126 * r + 0.7152 * g + 0.0722 * b
        }
        const panel = getComputedStyle(document.querySelector('.topbar')!).backgroundColor
        return botones.map((el) => {
          const { boxShadow, backgroundColor } = getComputedStyle(el)
          const contorno = /inset/.test(boxShadow) && boxShadow.match(/(rgb|color)[^)]*\)/)?.[0]
          if (!contorno) return 0
          // Lo peor: con blanco detrás del panel translúcido, y junto al tinte o al propio panel.
          return Math.min(...[['#fff', panel], ['#fff', panel, backgroundColor]].map((fondo) => {
            const [a, b] = [luz(contorno), luz(...fondo)].sort((m, n) => n - m)
            return (a + 0.05) / (b + 0.05)
          }))
        })
      })
      for (const c of contrastes) expect(c).toBeGreaterThanOrEqual(3)
    })
  })

test('F7: el foco no se pierde al quitar el indicador ni al reintentar el catálogo', async ({ page }) => {
  await page.goto('./?indicador=desempleo')
  await page.getByRole('button', { name: es.source.clear }).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.source')).toHaveCount(0)
  await expect(page.locator('#map canvas')).toBeFocused()

  await page.route('**/data/catalog.json*', (r) => r.abort(), { times: 1 })
  await page.goto('./')
  await page.getByRole('button', { name: es.loadError.retry }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: es.categories.salud })).toBeVisible()
  await expect(page.getByRole('button', { name: es.catalog.title })).toBeFocused()
})

test('F9: lo que el 3D oculta se escribe en una región viva que ya estaba', async ({ page }) => {
  await page.goto('./?indicador=desempleo&capas=rios')
  await page.locator('.legend__bar').waitFor()
  await page.evaluate(() => document.querySelectorAll('[role="status"]').forEach((el) => el.setAttribute('data-previa', '')))
  await page.getByRole('button', { name: es.extrusion.label }).click()
  await expect(page.locator('[role="status"][data-previa]').filter({ hasText: es.extrusion.hidden.replace('{{names}}', 'Ríos') })).toHaveCount(1)
})

test('F10: los nombres de fuentes en inglés lo dicen, y solo ellos', async ({ page }) => {
  await page.goto('./?indicador=desempleo&capas=rios&pais=ESP')
  await page.locator('.country__sources summary').click()
  const enlaces = page.locator('.source a, .country__sources a').filter({ hasText: /World Bank|Natural Earth|GeoNames/ })
  await expect.poll(() => enlaces.count()).toBeGreaterThan(3)
  for (const enlace of await enlaces.all()) {
    await expect(enlace.locator('[lang="en"]')).toHaveText(/World Bank|Natural Earth|GeoNames/)
    await expect(enlace.locator('[lang="en"]')).not.toContainText(es.source.newTab)
  }
})

test('F11: la clasificación enseña enteros los nombres largos', async ({ page }) => {
  await page.goto('./?indicador=desempleo')
  const nombres = page.locator('.ranking__name')
  await expect(nombres.filter({ hasText: 'República Democrática del Congo' })).toHaveCount(1)
  expect(await nombres.evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent))).toEqual([])
})

for (const [width, height] of [[667, 375], [740, 360]] as const)
  test.describe(`móvil apaisado, ${width}×${height}`, () => {
    test.use({ viewport: { width, height }, isMobile: true, hasTouch: true })

    test('el deslizador del año conserva un ancho útil con capas y con el espaciado de 1.4.12', async ({ page }) => {
      const mal: string[] = []
      for (const idioma of ['es', 'en']) {
        const largas = [...indicadores].sort((a, b) => b.unit[idioma].length - a.unit[idioma].length).slice(0, 4)
        for (const { id } of [...largas, indicadores.find((i) => i.layer === 'bubbles')!]) {
          await page.goto(`./${idioma}/?indicador=${id}&capas=rios,ciudades`)
          await page.locator('.legend__bar, .legend .sizes__ref').first().waitFor()
          await expect(page.locator('.overlays')).toBeVisible()
          for (const espaciado of [false, true]) {
            if (espaciado) await page.addStyleTag({ content: ESPACIADO })
            const cabe = await page.evaluate(() => {
              const dock = document.querySelector('.dock')!.getBoundingClientRect()
              const anio = document.querySelector('.year__slider')!.getBoundingClientRect()
              const stage = document.querySelector('.stage')!
              return anio.width >= 90 && anio.right <= dock.right && stage.scrollWidth <= stage.clientWidth
            })
            if (!cabe) mal.push(`${id} (${idioma}${espaciado ? ', con espaciado' : ''})`)
          }
        }
      }
      expect(mal).toEqual([])
    })
  })
