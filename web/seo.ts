// Entradas por idioma, sitemap.xml, robots.txt y 404.html, generados al construir (INT-24). Los textos salen de i18n y los
// colores, de los tokens.
import type { Plugin } from 'vite'
import en from './src/i18n/en.json'
import es from './src/i18n/es.json'
import { LANGUAGES, type Language } from './src/state/url'
import { shared, themes, type ThemeName } from './src/theme/tokens'

/** Dirección pública de la web: el único sitio donde se escribe. */
export const SITE = 'https://illera03.github.io/orbe/'
export const BASE = new URL(SITE).pathname

/** Páginas con versión en cada idioma, relativas a `/es/` y `/en/`; todas salen en el sitemap. */
const PAGES = ['']

const TEXTS = { es, en }
const LOCALES = { es: 'es_ES', en: 'en_US' }
const other = (lang: Language) => LANGUAGES.find((l) => l !== lang)!

const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')

/** Portada en `lang`; `null` es la raíz, en español y `x-default`. */
function home(html: string, lang: Language | null): string {
  const shown = lang ?? 'es'
  const { app, seo } = TEXTS[shown]
  // El mismo título que pone App: al arrancar no cambia.
  const title = escape(`${app.title} · ${app.tagline}`)
  const url = lang ? `${SITE}${lang}/` : SITE
  const og = {
    type: 'website',
    site_name: app.title,
    title,
    description: escape(seo.description),
    url,
    locale: LOCALES[shown],
    'locale:alternate': LOCALES[other(shown)],
    image: `${SITE}social/${shown}.png`,
    'image:width': 1200,
    'image:height': 630,
    'image:alt': escape(seo.imageAlt),
  }
  const tags = [
    `<title>${title}</title>`,
    `<meta name="description" content="${escape(seo.description)}" />`,
    `<link rel="canonical" href="${url}" />`,
    ...LANGUAGES.map((l) => `<link rel="alternate" hreflang="${l}" href="${SITE}${l}/" />`),
    `<link rel="alternate" hreflang="x-default" href="${SITE}" />`,
    ...Object.entries(og).map(([k, v]) => `<meta property="og:${k}" content="${v}" />`),
    '<meta name="twitter:card" content="summary_large_image" />',
  ]
  // Con función: en un texto de reemplazo, «$» es especial.
  return html.replace(/<html lang="\w+">/, `<html lang="${shown}">`).replace(/<title>.*<\/title>/, () => tags.join('\n    '))
}

function sitemap(): string {
  const urls = PAGES.flatMap((page) => {
    const alternates = [
      ...LANGUAGES.map((l) => [l, `${SITE}${l}/${page}`]),
      ['x-default', `${SITE}${page}`],
    ].map(([l, href]) => `    <xhtml:link rel="alternate" hreflang="${l}" href="${href}"/>`)
    return LANGUAGES.map((l) => ['  <url>', `    <loc>${SITE}${l}/${page}</loc>`, ...alternates, '  </url>'].join('\n'))
  })
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.join('\n')}
</urlset>
`
}

const robots = `# Los buscadores no leen este fichero bajo ${BASE}: el sitemap se envía a mano.
User-agent: *
Allow: /

Sitemap: ${SITE}sitemap.xml
`

/** Sin la app: los dos idiomas a la vista y, con JavaScript, solo el de la ruta, el guardado o el del navegador. */
function notFound(): string {
  const colors = (theme: ThemeName) => {
    const { bg, text, textMuted, accent, accentText, focus } = themes[theme].color
    return `color-scheme:${theme};--bg:${bg};--text:${text};--muted:${textMuted};--accent:${accent};--accent-text:${accentText};--focus:${focus}`
  }
  const { font, space, radius, size } = shared
  const sections = LANGUAGES.map((l) => {
    const t = TEXTS[l].notFound
    return `<section lang="${l}">
        <h1>${escape(t.title)}</h1>
        <p>${escape(t.message)}</p>
        <a href="${BASE}${l}/">${escape(t.home)}</a>
      </section>`
  })
  return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex" />
    <link rel="icon" href="${BASE}favicon.svg" type="image/svg+xml" />
    <title>${escape(`${es.notFound.title} · ${es.app.title}`)}</title>
    <style>
      :root{${colors('dark')}}
      @media (prefers-color-scheme:light){:root:not([data-theme="dark"]){${colors('light')}}}
      :root[data-theme="light"]{${colors('light')}}
      body{margin:0;min-height:100vh;display:grid;place-content:center;background:var(--bg);color:var(--text);font:${font.sizeMd}/${font.lineBase} ${font.sans}}
      main{max-width:32rem;padding:${space[6]}}
      section+section{margin-top:${space[12]}}
      h1{margin:0;font:${font.weightStrong} ${font.sizeXl}/${font.lineTight} ${font.display}}
      p{margin:${space[3]} 0 ${space[6]};color:var(--muted)}
      a{display:inline-flex;align-items:center;min-height:${size.controlTouch};padding:0 ${space[4]};border-radius:${radius.md};background:var(--accent);color:var(--accent-text);font-weight:${font.weightStrong};text-decoration:none}
      a:focus-visible{outline:${shared.focus.width} solid var(--focus);outline-offset:${shared.focus.offset}}
    </style>
  </head>
  <body>
    <main>
      ${sections.join('\n      ')}
    </main>
    <script>
      const read = (key) => { try { return localStorage.getItem(key) } catch { return null } }
      const theme = read('orbe.theme')
      if (theme) document.documentElement.dataset.theme = theme
      const sections = [...document.querySelectorAll('section')]
      const find = (lang) => sections.find((s) => s.lang === lang)
      const shown = [location.pathname.slice(${BASE.length}).split('/')[0], read('orbe.language'), ...navigator.languages.map((l) => l.slice(0, 2).toLowerCase()), 'es'].map(find).find(Boolean)
      for (const s of sections) s.hidden = s !== shown
      document.documentElement.lang = shown.lang
      document.title = shown.querySelector('h1').textContent + ' · ${es.app.title}'
    </script>
  </body>
</html>
`
}

export function seo(): Plugin {
  return {
    name: 'orbe-seo',
    // Detrás del plugin de Vite que emite index.html, para copiarlo ya con sus scripts y estilos.
    enforce: 'post',
    // En desarrollo no hay ficheros: Vite sirve index.html en cualquier ruta y aquí se pone el idioma.
    transformIndexHtml: (html, { server, originalUrl }) =>
      server ? home(html, LANGUAGES.find((l) => originalUrl?.startsWith(`${BASE}${l}/`)) ?? null) : html,
    generateBundle(_, bundle) {
      const index = bundle['index.html']
      if (index?.type !== 'asset') throw new Error('No hay index.html en el build')
      const html = String(index.source)
      const emit = (fileName: string, source: string) => this.emitFile({ type: 'asset', fileName, source })
      for (const l of LANGUAGES) emit(`${l}/index.html`, home(html, l))
      index.source = home(html, null)
      emit('sitemap.xml', sitemap())
      emit('robots.txt', robots)
      emit('404.html', notFound())
    },
  }
}
