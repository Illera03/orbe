// Comprueba en dist/ los metadatos de las tres portadas y de «Acerca de» (INT-25), el sitemap, robots.txt y el 404 (INT-24). Corre solo tras
// `npm run build` (postbuild), así que bloquea la CI y el despliegue.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const SITIO = 'https://illera03.github.io/orbe/'
const leer = (ruta) => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8')
const textos = { es: JSON.parse(leer('src/i18n/es.json')), en: JSON.parse(leer('src/i18n/en.json')) }
const plano = (s) => s.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&amp;', '&')
const acerca = { es: JSON.parse(leer('src/i18n/about.es.json')), en: JSON.parse(leer('src/i18n/about.en.json')) }
const HREFLANG = { es: `${SITIO}es/`, en: `${SITIO}en/`, 'x-default': SITIO }
const HREFLANG_ACERCA = { es: `${SITIO}es/acerca/`, en: `${SITIO}en/about/`, 'x-default': `${SITIO}es/acerca/` }

/** Valor de `atributo` en las etiquetas que contienen `marca`; falla si no hay exactamente una. */
function unico(html, marca, atributo) {
  const etiquetas = [...html.matchAll(/<(?:meta|link)\b[^>]*>/g)].filter(([e]) => e.includes(marca))
  assert.equal(etiquetas.length, 1, `${marca}: ${etiquetas.length} etiquetas`)
  return plano(etiquetas[0][0].match(new RegExp(`${atributo}="([^"]*)"`))[1])
}

const scripts = (html) => [...html.matchAll(/(?:src|href)="(\/orbe\/assets\/[^"]+)"/g)].map((m) => m[1])
const raiz = leer('dist/index.html')
assert.ok(scripts(raiz).length, 'la raíz no carga la app')

for (const [fichero, idioma, url, alternativas = HREFLANG] of [
  ['index.html', 'es', SITIO],
  ['es/index.html', 'es', HREFLANG.es],
  ['en/index.html', 'en', HREFLANG.en],
  ['es/acerca/index.html', 'es', HREFLANG_ACERCA.es, HREFLANG_ACERCA],
  ['en/about/index.html', 'en', HREFLANG_ACERCA.en, HREFLANG_ACERCA],
]) {
  const html = leer(`dist/${fichero}`)
  const { app, seo } = textos[idioma]
  const esAcerca = alternativas === HREFLANG_ACERCA
  const { title: titulo, description: descripcion } = esAcerca
    ? acerca[idioma]
    : { title: `${app.title} · ${app.tagline}`, description: seo.description }
  const og = (nombre) => unico(html, `property="og:${nombre}"`, 'content')
  assert.match(html, new RegExp(`<html lang="${idioma}">`), fichero)
  assert.deepEqual([...html.matchAll(/<title>(.*)<\/title>/g)].map((m) => plano(m[1])), [titulo], fichero)
  assert.equal(unico(html, 'name="description"', 'content'), descripcion)
  assert.ok(descripcion.length <= 200, `descripción de ${descripcion.length} caracteres (${idioma})`)
  assert.equal(unico(html, 'rel="canonical"', 'href'), url)
  for (const [lang, href] of Object.entries(alternativas)) assert.equal(unico(html, `hreflang="${lang}"`, 'href'), href)
  assert.deepEqual(
    ['title', 'description', 'url', 'locale', 'site_name', 'type'].map(og),
    [titulo, descripcion, url, { es: 'es_ES', en: 'en_US' }[idioma], app.title, 'website'],
  )
  assert.equal(og('image'), `${SITIO}social/${idioma}.png`)
  assert.ok(existsSync(new URL(`../dist/social/${idioma}.png`, import.meta.url)))
  assert.deepEqual([og('image:width'), og('image:height'), og('image:alt')], ['1200', '630', seo.imageAlt])
  assert.equal(unico(html, 'name="twitter:card"', 'content'), 'summary_large_image')
  if (!esAcerca) assert.deepEqual(scripts(html), scripts(raiz), `${fichero} no carga lo mismo que la raíz`)
}

const sitemap = leer('dist/sitemap.xml')
const entradas = [...sitemap.matchAll(/<url>[\s\S]*?<\/url>/g)].map(([u]) => u)
const locs = entradas.map((u) => u.match(/<loc>(.*)<\/loc>/)[1])
assert.deepEqual(locs, [HREFLANG.es, HREFLANG.en, SITIO, HREFLANG_ACERCA.es, HREFLANG_ACERCA.en])
for (const [i, u] of entradas.entries()) {
  assert.deepEqual(Object.fromEntries([...u.matchAll(/hreflang="([^"]+)" href="([^"]+)"/g)].map((m) => [m[1], m[2]])), i < 3 ? HREFLANG : HREFLANG_ACERCA)
}
assert.match(leer('dist/robots.txt'), new RegExp(`^Sitemap: ${SITIO}sitemap.xml$`, 'm'))

for (const [idioma, otro] of [['es', 'en'], ['en', 'es']]) {
  const html = leer(`dist/${new URL(HREFLANG_ACERCA[idioma]).pathname.slice('/orbe/'.length)}index.html`)
  assert.ok(!/<script[^>]*src=|\.js"/.test(html), `la página de ${idioma} carga JavaScript`)
  assert.equal(html.match(/<h1\b/g).length, 1)
  assert.ok(html.includes(`<a href="/orbe/${idioma}/">${acerca[idioma].home}</a>`))
  assert.ok(html.includes(`<a href="${new URL(HREFLANG_ACERCA[otro]).pathname}" lang="${otro}" hreflang="${otro}">`))
  // Todo lo propio que pide existe en dist/ y va desde la base.
  for (const [, ruta] of html.matchAll(/(?:href="|url\()(?!https:)([^")]+)/g)) {
    assert.match(ruta, /^\/orbe\//)
    const fichero = ruta.replace(/^\/orbe\//, 'dist/').replace(/\/$/, '/index.html')
    assert.ok(existsSync(new URL(`../${fichero}`, import.meta.url)), ruta)
  }
}

const noEncontrada = leer('dist/404.html')
assert.equal(unico(noEncontrada, 'name="robots"', 'content'), 'noindex')
for (const idioma of ['es', 'en']) assert.ok(noEncontrada.includes(`<a href="/orbe/${idioma}/">${textos[idioma].notFound.home}</a>`))
assert.ok(!/<script[^>]*src=|(?:src|href)="(?!\/orbe\/)/.test(noEncontrada), '404.html carga la app o usa rutas relativas')

// GoatCounter (INT-26): una vez por página, con integridad, solo en la web pública y con la ruta fija de la página.
for (const [fichero, ruta] of [
  ['index.html', '/orbe/'],
  ['es/index.html', '/orbe/es/'],
  ['en/index.html', '/orbe/en/'],
  ['es/acerca/index.html', '/orbe/es/acerca/'],
  ['en/about/index.html', '/orbe/en/about/'],
  ['404.html', '/orbe/404.html'],
]) {
  const html = leer(`dist/${fichero}`)
  assert.equal(html.split('https://gc.zgo.at/count.v5.js').length, 2, `${fichero}: GoatCounter`)
  assert.match(html, /integrity = 'sha384-[\w+/]{64}'\n\s*script\.crossOrigin = 'anonymous'/, fichero)
  assert.ok(html.includes("if (location.origin === 'https://illera03.github.io')"), fichero)
  assert.ok(html.includes(` path: '${ruta}',`), `${fichero}: ruta de GoatCounter`)
}

console.log('dist: portadas, «Acerca de», sitemap, robots, 404 y analítica correctos')
