// Botones del mapa y pausa del giro (WCAG 2.5.1, 2.5.7 y 2.2.2; F8 y F4 de docs/accesibilidad.md).
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { axeWcag, expect, test } from './mapa'

const es = JSON.parse(readFileSync(new URL('../../src/i18n/es.json', import.meta.url), 'utf8'))
const c = es.map.controls
const LENTO = { timeout: 30_000 }
const boton = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

/** Cámara de la URL: longitud, latitud, zoom, giro e inclinación. */
const camara = (page: Page) => (new URL(page.url()).searchParams.get('cam') ?? '').split(',').map(Number)
/** Usa el botón y espera a que la cámara de la URL quede quieta en lo esperado. */
async function paso(page: Page, usar: () => Promise<void>, indice: number, esperado: (antes: number) => number) {
  const antes = camara(page)
  await usar()
  await expect.poll(() => camara(page)[indice]).toBeCloseTo(esperado(antes[indice]), 0)
}

test.use({ viewport: { width: 1280, height: 800 }, locale: 'es-ES', colorScheme: 'dark', reducedMotion: 'reduce' })
// Nada de aquí depende del mapa base: sin él, no se espera a la red externa.
test.beforeEach(({ page }) => page.route('**/tiles.openfreemap.org/planet/**', (r) => r.abort()))

const MODOS = [
  { nombre: 'globo', url: './?cam=10,20,2,0,0', inclinacion: 0 },
  { nombre: 'plano', url: './?proyeccion=plano&cam=10,20,3,0,0', inclinacion: 0 },
  { nombre: '3D', url: './?indicador=desempleo&extrusion=1&cam=10,20,2,0,30', inclinacion: 30 },
]
for (const { nombre, url, inclinacion } of MODOS)
  test(`cada botón mueve la cámara lo suyo en ${nombre}`, { tag: nombre === 'globo' ? '@esencial' : [] }, async ({ page }) => {
    await page.goto(url)
    await page.locator('#map[data-idle]').waitFor(LENTO)
    const entradas = await page.evaluate(() => history.length)
    const pulsar = (name: string) => () => boton(page, name).click()
    await paso(page, pulsar(c.zoomIn), 2, (z) => z + 1)
    await paso(page, pulsar(c.zoomOut), 2, (z) => z - 1)
    await pulsar(c.move)()
    await expect(boton(page, c.north)).toHaveAttribute('aria-disabled', 'true')

    const [lng, lat] = camara(page)
    await pulsar(c.right)()
    await expect.poll(() => camara(page)[0]).toBeGreaterThan(lng + 10)
    expect(camara(page)[0]).toBeLessThan(lng + 60)
    expect(camara(page)[1]).toBeCloseTo(lat, 0)
    await paso(page, pulsar(c.left), 0, () => lng)
    await pulsar(c.up)()
    await expect.poll(() => camara(page)[1]).toBeGreaterThan(lat + 5)
    await paso(page, pulsar(c.down), 1, () => lat)

    await paso(page, pulsar(c.rotateRight), 3, () => -30)
    await paso(page, pulsar(c.north), 3, () => 0)
    await paso(page, pulsar(c.rotateLeft), 3, () => 30)
    await paso(page, pulsar(c.tiltMore), 4, () => inclinacion + 15)
    await paso(page, pulsar(c.tiltLess), 4, () => inclinacion)
    expect(await page.evaluate(() => history.length)).toBe(entradas)
  })

test('con teclado, y en los límites el botón se desactiva sin perder el foco', async ({ page }) => {
  await page.goto('./?proyeccion=plano&cam=10,20,21.5,0,0')
  await page.locator('#map').waitFor()
  await boton(page, c.zoomIn).focus()
  await paso(page, () => page.keyboard.press('Enter'), 2, () => 22)
  await expect(boton(page, c.zoomIn)).toHaveAttribute('aria-disabled', 'true')
  await expect(boton(page, c.zoomIn)).toBeFocused()
  // En plano el mundo llena la ventana: el mínimo depende de su tamaño.
  await page.goto('./?proyeccion=plano&cam=0,0,1,0,0')
  await boton(page, c.zoomOut).focus()
  await page.keyboard.press('Space')
  await expect(boton(page, c.zoomOut)).toHaveAttribute('aria-disabled', 'true')
  await expect(boton(page, c.zoomOut)).toBeFocused()
})

test.describe('pausa del giro', () => {
  test.use({ girar: true, reducedMotion: 'no-preference' })

  for (const como of ['clic', 'teclado'])
    test(`con ${como} para, desaparece y deja el foco en el mapa`, async ({ page }) => {
      await page.goto('./')
      const pausa = boton(page, c.pause)
      await expect(pausa).toBeVisible()
      await expect(page.locator('#map')).toHaveAttribute('data-spinning', '')
      if (como === 'clic') await pausa.click()
      else {
        await pausa.focus()
        await page.keyboard.press('Enter')
      }
      await expect(page.locator('#map')).not.toHaveAttribute('data-spinning')
      await expect(pausa).toHaveCount(0)
      await expect(page.locator('#map canvas')).toBeFocused()
    })
})

/** Piezas a la vista que se solapan con los botones del mapa; «fuera», si estos se salen de la ventana. */
const solapes = (page: Page) =>
  page.evaluate(() => {
    const visibles = (s: string) => [...document.querySelectorAll(s)].map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.height)
    const propias = visibles('.map-controls > *')
    if (!propias.length) return ['sin botones']
    const mal = propias.some((p) => p.left < 0 || p.right > innerWidth || p.bottom > innerHeight) ? ['fuera'] : []
    for (const s of ['.topbar', '.catalog', '.source', '.ranking', '.dock', '.featured', '.country', '.feature', '.load-error', '.maplibregl-ctrl-attrib', '.map-controls > :last-child:not(:first-child)'])
      for (const r of visibles(s))
        if (propias.some((p) => p.x !== r.x && p.left < r.right - 0.5 && r.left < p.right - 0.5 && p.top < r.bottom - 0.5 && r.top < p.bottom - 0.5)) mal.push(s)
    return mal
  })

const TAMANOS = [
  [320, 640, true], [375, 812, true], [667, 375, true], [640, 360, false], [768, 1024, true], [768, 800, false], [1280, 800, false],
] as const
for (const [width, height, tactil] of TAMANOS)
  test.describe(`a ${width}×${height}${tactil ? ', táctil' : ''}`, () => {
    test.use({ viewport: { width, height }, isMobile: tactil, hasTouch: tactil })
    const movil = tactil || width <= 640

    test('no tapan nada ni nada los tapa', async ({ page }) => {
      const mal: string[] = []
      // En ventanas bajas, un panel abierto o la ficha entera tapan el mapa: los botones se quitan.
      const panel = async (vista: string) => (height > 480 ? mira(vista) : expect(await solapes(page)).toEqual(['sin botones']))
      const mira = async (vista: string) => mal.push(...(await solapes(page)).map((s) => `${vista}: ${s}`))
      await page.goto('./')
      await expect(boton(page, c.move)).toBeVisible()
      await expect(page.locator('.featured')).toBeVisible()
      await mira('entrada')
      if (tactil) {
        await boton(page, c.move).tap()
        const lado = (await boton(page, c.up).boundingBox())!
        expect(Math.min(lado.width, lado.height)).toBeGreaterThanOrEqual(44)
        const globo = await page.locator('#map').getAttribute('data-camera')
        await boton(page, c.zoomIn).tap()
        await expect.poll(() => camara(page)[2]).toBeGreaterThan(Number(globo?.split(',')[2] ?? 0))
      } else await boton(page, c.move).click()
      await mira('flechas')
      if (movil) {
        await page.locator('.catalog__toggle').click()
        await panel('catálogo')
        await page.locator('.catalog__option').first().scrollIntoViewIfNeeded()
        await page.locator('.catalog__option').first().click()
      } else await page.locator('.catalog__option').first().click()
      await expect(page.locator('.legend')).toBeVisible()
      await expect(page.locator('.ranking')).toBeVisible()
      await mira('indicador')
      if (movil) {
        for (const pieza of ['.source__more', '.ranking__toggle']) {
          await page.locator(pieza).click()
          await panel(pieza)
          await page.locator(pieza).click()
        }
      }
      // Sin recargar, para que las flechas sigan desplegadas.
      await page.evaluate(() => {
        const url = new URL(location.href)
        url.searchParams.set('pais', 'ESP')
        history.replaceState(null, '', url)
        dispatchEvent(new PopStateEvent('popstate'))
      })
      await expect(page.locator('.country')).toBeVisible()
      await mira('ficha')
      if (movil) {
        const ficha = page.locator('.country')
        for (let i = 0; i < 3; i++) {
          await page.locator('.country__handle').click()
          await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
          const posicion = await ficha.getAttribute('data-snap')
          // Entera tapa el mapa: los botones se quitan.
          if (posicion === 'full') expect(await solapes(page)).toEqual(['sin botones'])
          else await mira(`ficha ${posicion}`)
        }
      }
      expect(mal).toEqual([])
    })
  })

test('pulsaciones seguidas: cada una parte del destino de la anterior', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('./?cam=10,20,2,0,0')
  await page.locator('#map[data-idle]').waitFor(LENTO)
  await boton(page, c.move).click()
  /** Sin esperar entre una y otra. */
  const seguidas = (...nombres: string[]) =>
    page.evaluate((etiquetas) => etiquetas.forEach((n) => document.querySelector<HTMLElement>(`button[aria-label="${n}"]`)!.click()), nombres)
  await seguidas(c.rotateLeft, c.rotateLeft, c.rotateLeft, c.rotateLeft)
  await expect.poll(() => camara(page)[3]).toBe(120)
  await seguidas(c.zoomIn, c.zoomIn, c.zoomIn)
  await expect.poll(() => camara(page)[2]).toBe(5)
  // Mezcladas, cada una hace lo suyo.
  await seguidas(c.tiltMore, c.zoomOut, c.tiltMore)
  await expect.poll(() => camara(page).slice(2)).toEqual([4, 120, 30])
  // Tras un arrastre no queda nada pendiente.
  await boton(page, c.rotateLeft).click()
  await page.mouse.move(700, 450)
  await page.mouse.down()
  await page.mouse.move(650, 450, { steps: 4 })
  await page.mouse.up()
  await page.locator('#map[data-idle]').waitFor(LENTO)
  await seguidas(c.tiltLess, c.tiltLess)
  await expect.poll(() => camara(page)[4]).toBe(0)
})

test('alejar se queda en zoom 0, el mínimo de la URL', async ({ page }) => {
  await page.goto('./?cam=10,20,0.5,0,0')
  await boton(page, c.zoomOut).click()
  await expect.poll(() => camara(page)[2]).toBe(0)
  await expect(boton(page, c.zoomOut)).toHaveAttribute('aria-disabled', 'true')
})

test.describe('con zoom del 400 % (320×256)', () => {
  test.use({ viewport: { width: 320, height: 256 }, girar: true, reducedMotion: 'no-preference' })

  test('se puede parar el giro y mover el mapa, con y sin indicador', async ({ page }) => {
    for (const url of ['./', './?indicador=desempleo']) {
      await page.goto(url)
      // Con clic de verdad: Playwright comprueba que está a la vista y que nada lo tapa.
      await expect(boton(page, c.pause)).toBeInViewport({ ratio: 1 })
      if (url !== './') await expect(page.locator('.ranking')).toBeVisible()
      await boton(page, c.pause).click()
      await expect(page.locator('#map')).not.toHaveAttribute('data-spinning')
      await boton(page, c.zoomIn).click()
      await expect.poll(() => camara(page).length).toBe(5)
      await paso(page, () => boton(page, c.zoomIn).click(), 2, (z) => z + 1)
      await boton(page, c.move).click()
      await paso(page, () => boton(page, c.rotateLeft).click(), 3, () => 30)
      await paso(page, () => boton(page, c.tiltMore).click(), 4, () => 15)
      expect(await solapes(page)).toEqual([])
      // Lo de debajo se alcanza desplazándose.
      await page.locator(url === './' ? '.featured__card' : '.year__slider').first().click()
    }
  })
})

test.describe('cuando los botones se ocultan', () => {
  test.use({ viewport: { width: 667, height: 375 }, isMobile: true, hasTouch: true, girar: true, reducedMotion: 'no-preference' })

  test('abrir un panel que tapa la pausa para el giro', async ({ page }) => {
    await page.goto('./')
    await expect(boton(page, c.pause)).toBeVisible()
    await page.locator('.catalog__toggle').click()
    await expect(boton(page, c.move)).toBeHidden()
    await expect(page.locator('#map')).not.toHaveAttribute('data-spinning')
  })

  test('el foco pasa al mapa al girar el móvil con un panel abierto y al parar el giro con la rueda', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('./')
    await boton(page, c.pause).focus()
    await page.locator('#map canvas').dispatchEvent('wheel', { deltaY: 1 })
    await expect(boton(page, c.pause)).toHaveCount(0)
    await expect(page.locator('#map canvas')).toBeFocused()

    await page.locator('.catalog__toggle').click()
    await boton(page, c.zoomIn).focus()
    await page.setViewportSize({ width: 667, height: 375 })
    await expect(page.locator('#map canvas')).toBeFocused()
  })
})

test.describe('avisos y fichas con las flechas desplegadas', () => {
  test('el aviso de error de carga no las tapa a 1024×600', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 600 })
    await page.route('**/data/indicators/desempleo*', (r) => r.abort())
    await page.goto('./?indicador=desempleo')
    await expect(page.locator('.load-error')).toBeVisible()
    await boton(page, c.move).click()
    expect(await solapes(page)).toEqual([])
  })

  test('la ficha de un elemento tampoco a 320×568, aunque sea larga', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await page.goto('./?capas=rios&cam=-60,-5,4,0,0')
    await page.getByRole('button', { name: es.table.open }).click()
    await page.locator('.table__open').first().click()
    await expect(page.locator('.feature')).toBeVisible()
    await page.locator('.feature').evaluate((el) => el.append(...Array.from({ length: 30 }, () => document.createElement('hr'))))
    await boton(page, c.move).click()
    expect(await solapes(page)).toEqual([])
  })
})

for (const colorScheme of ['dark', 'light'] as const)
  test.describe(`axe en tema ${colorScheme}`, () => {
    test.use({ colorScheme, girar: true, reducedMotion: 'no-preference' })

    test('sin infracciones, girando y con las flechas', async ({ page }) => {
      await page.goto('./')
      await expect(boton(page, c.pause)).toBeVisible()
      const girando = await axeWcag(page).include('.map-controls').analyze()
      await boton(page, c.move).click()
      await expect(boton(page, c.pause)).toHaveCount(0)
      const flechas = await axeWcag(page).analyze()
      expect([...girando.violations, ...flechas.violations].map((v) => v.id)).toEqual([])
    })
  })
