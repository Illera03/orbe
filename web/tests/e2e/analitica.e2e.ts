import { readFileSync } from 'node:fs'
import type { Page, Request } from '@playwright/test'
import { expect, test } from './mapa'

const PUBLICA = 'https://illera03.github.io'
// Copia de https://gc.zgo.at/count.v5.js (licencia ISC): el navegador comprueba con ella la integridad.
const SCRIPT = readFileSync(new URL('./fixtures/goatcounter-count.v5.txt', import.meta.url), 'utf8')
const esGoatCounter = (url: string) => /goatcounter|zgo\.at/.test(new URL(url).hostname)

test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })
// Al acabar pueden quedar descargas de la app a medias en `publicar`.
test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }))

/** La web pública servida desde el build local. Nada sale a la red: lo que no es suyo se corta y las visitas se apuntan. */
async function publicar(page: Page, baseURL: string, script: string | null = SCRIPT) {
  const visitas: Request[] = []
  const errores: string[] = []
  page.on('pageerror', (e) => errores.push(e.message))
  // Sin sendBeacon el script usa una imagen, que Playwright intercepta en todos los navegadores.
  await page.addInitScript(() => {
    navigator.sendBeacon = () => false
  })
  await page.route('**', async (ruta) => {
    const url = new URL(ruta.request().url())
    if (url.origin === PUBLICA) {
      const local = new URL(url.pathname + url.search, baseURL).href
      return ruta.fulfill({ response: await page.request.get(local, { headers: await ruta.request().allHeaders() }) })
    }
    if (url.hostname === 'gc.zgo.at' && script !== null)
      return ruta.fulfill({ body: script, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } })
    if (url.hostname === 'illera.goatcounter.com') visitas.push(ruta.request())
    return ruta.abort()
  })
  return { visitas, errores }
}

const datos = (r: Request) => Object.fromEntries(new URL(r.url()).searchParams)
/** Lo único que se envía; `b` dice que el navegador es automático y `rnd` evita la caché. */
const visita = (p: string, r?: string) => ({ p, ...(r && { r }), b: '153', rnd: expect.any(String) })

test('en local no se pide nada a GoatCounter', async ({ page }) => {
  const pedidas: string[] = []
  page.on('request', (r) => esGoatCounter(r.url()) && pedidas.push(r.url()))
  await page.route((url) => esGoatCounter(url.href), (r) => r.abort())
  for (const ruta of ['./', './es/', './en/', './es/acerca/', './en/about/', './404.html']) {
    await page.goto(ruta)
    await page.waitForTimeout(300)
  }
  expect(pedidas).toEqual([])
})

test('en la web pública solo va la ruta: ni parámetros, ni hash, ni lo que había en la página anterior', async ({ page, baseURL }) => {
  const { visitas, errores } = await publicar(page, baseURL!)
  await page.goto(`${PUBLICA}/orbe/es/?indicador=esperanza-vida&pais=ESP&utm_source=prueba#secreto`, {
    referer: 'https://buscador.example/buscar?q=secreto',
  })
  await expect.poll(() => visitas.length).toBe(1)
  expect(datos(visitas[0]!)).toEqual(visita('/orbe/es/', 'https://buscador.example'))
  expect((await visitas[0]!.allHeaders()).referer).toBe(`${PUBLICA}/`)

  // Cambiar de idioma o de vista sin recargar no cuenta otra.
  await page.getByRole('button', { name: 'EN', exact: true }).click()
  await expect(page).toHaveURL(/\/orbe\/en\/\?.*pais=ESP/)
  await page.waitForTimeout(500)
  expect(visitas).toHaveLength(1)

  // Navegación propia: document.referrer lleva la consulta entera y no se envía.
  await page.evaluate(() => location.assign('/orbe/en/about/'))
  await expect.poll(() => visitas.length).toBe(2)
  expect(await page.evaluate(() => document.referrer)).toContain('pais=ESP')
  expect(datos(visitas[1]!)).toEqual(visita('/orbe/en/about/'))

  await page.goto(`${PUBLICA}/orbe/404.html?pais=ESP`)
  await expect.poll(() => visitas.length).toBe(3)
  expect(datos(visitas[2]!)).toEqual(visita('/orbe/404.html'))
  await page.goto(`${PUBLICA}/orbe/?pais=ESP`)
  await expect.poll(() => visitas.length).toBe(4)
  expect(datos(visitas[3]!)).toEqual(visita('/orbe/'))
  expect(errores).toEqual([])
})

for (const [caso, script] of [['bloqueado', null], ['alterado', `${SCRIPT}\n`]] as const)
  test(`con el script ${caso} la web funciona y no se cuenta nada`, async ({ page, baseURL }) => {
    const { visitas, errores } = await publicar(page, baseURL!, script)
    const pedido = page.waitForRequest('https://gc.zgo.at/count.v5.js')
    await page.goto(`${PUBLICA}/orbe/es/?indicador=esperanza-vida&pais=ESP`)
    await pedido
    await expect(page.getByRole('complementary').locator('img').first()).toBeVisible()
    await page.getByRole('button', { name: 'EN', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    expect(visitas).toEqual([])
    expect(errores).toEqual([])
  })
