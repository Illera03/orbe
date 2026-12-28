// Entradas por idioma, página «Acerca de» (acerca.ts), sitemap.xml, robots.txt y 404.html, generados al construir (INT-24). Los textos salen de i18n y los
// colores, de los tokens.
import type { Plugin } from 'vite'
import { about, ABOUT_TEXTS, escape } from './acerca'
import en from './src/i18n/en.json'
import es from './src/i18n/es.json'
import { ABOUT_PATHS, LANGUAGES, type Language } from './src/state/url'
import { shared, themes, type ThemeName } from './src/theme/tokens'

/** Dirección pública de la web: el único sitio donde se escribe. */
export const SITE = 'https://illera03.github.io/orbe/'
export const BASE = new URL(SITE).pathname

/** Páginas con versión en cada idioma, relativas a la base; todas salen en el sitemap. */
type Page = Readonly<Record<Language | 'x-default', string>>
const HOME: Page = { es: 'es/', en: 'en/', 'x-default': '' }
const ABOUT: Page = { ...ABOUT_PATHS, 'x-default': ABOUT_PATHS.es }
const PAGES = [HOME, ABOUT]
const alternates = (page: Page) => [...LANGUAGES, 'x-default' as const].map((l) => [l, `${SITE}${page[l]}`])

const TEXTS = { es, en }
const LOCALES = { es: 'es_ES', en: 'en_US' }
const other = (lang: Language) => LANGUAGES.find((l) => l !== lang)!

/** Título y metadatos de `page` en `lang`. */
function head(page: Page, lang: Language, text: { title: string; description: string }, url = `${SITE}${page[lang]}`): string {
  const { app, seo } = TEXTS[lang]
  const title = escape(text.title)
  const description = escape(text.description)
  const og = {
    type: 'website',
    site_name: app.title,
    title,
    description,
    url,
    locale: LOCALES[lang],
    'locale:alternate': LOCALES[other(lang)],
    image: `${SITE}social/${lang}.png`,
    'image:width': 1200,
    'image:height': 630,
    'image:alt': escape(seo.imageAlt),
  }
  const tags = [
    `<title>${title}</title>`,
    `<meta name="description" content="${description}" />`,
    `<link rel="canonical" href="${url}" />`,
    ...alternates(page).map(([l, href]) => `<link rel="alternate" hreflang="${l}" href="${href}" />`),
    ...Object.entries(og).map(([k, v]) => `<meta property="og:${k}" content="${v}" />`),
    '<meta name="twitter:card" content="summary_large_image" />',
  ]
  return tags.join('\n    ')
}

/** Portada en `lang`; `null` es la raíz, en español y `x-default`. */
function home(html: string, lang: Language | null): string {
  const shown = lang ?? 'es'
  const { app, seo } = TEXTS[shown]
  // El mismo título que pone App: al arrancar no cambia.
  const tags = head(HOME, shown, { title: `${app.title} · ${app.tagline}`, description: seo.description }, lang ? undefined : SITE)
  // Con función: en un texto de reemplazo, «$» es especial.
  return html.replace(/<html lang="\w+">/, `<html lang="${shown}">`).replace(/<title>.*<\/title>/, () => tags)
}

const aboutPage = (lang: Language, fontUrl: Parameters<typeof about>[3]) => about(lang, BASE, head(ABOUT, lang, ABOUT_TEXTS[lang]), fontUrl)

function sitemap(): string {
  const urls = PAGES.flatMap((page) => {
    const links = alternates(page).map(([l, href]) => `    <xhtml:link rel="alternate" hreflang="${l}" href="${href}"/>`)
    // La raíz es `x-default` y dirección propia; en «Acerca de», `x-default` repite la española.
    const locs = new Set(alternates(page).map(([, href]) => href))
    return [...locs].map((loc) => ['  <url>', `    <loc>${loc}</loc>`, ...links, '  </url>'].join('\n'))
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

/**
 * GoatCounter (INT-26), solo en la web pública y tras `load`, para no competir con la carga. La ruta es la de la página
 * construida, no la de la barra. `no_onload` permite cambiar `get_data` antes de contar: por su cuenta el script manda
 * también `location.search`, sin opción para quitarlo, y el `referrer` entero.
 */
const analytics = (path: string) => `<script>
      if (location.origin === '${new URL(SITE).origin}') addEventListener('load', () => {
        const from = document.referrer && new URL(document.referrer)
        window.goatcounter = {
          no_onload: true,
          path: '${path}',
          referrer: from && from.origin !== location.origin ? from.protocol + '//' + from.host : '',
        }
        const script = document.createElement('script')
        script.src = 'https://gc.zgo.at/count.v5.js'
        script.integrity = 'sha384-atnOLvQb9t+jTSipvd75X2yginT4PjVbqDdlJAmxMm+wYElFmeR6EmLP5bYeoRVQ'
        script.crossOrigin = 'anonymous'
        script.dataset.goatcounter = 'https://illera.goatcounter.com/count'
        script.onload = () => {
          const { get_data } = goatcounter
          goatcounter.get_data = (vars) => { const { p, r, b } = get_data(vars); return { p, r, b } }
          const count = () => {
            if (document.visibilityState !== 'visible') return
            document.removeEventListener('visibilitychange', count)
            try { goatcounter.count() } catch { /* sin localStorage, el script falla */ }
          }
          document.addEventListener('visibilitychange', count)
          count()
        }
        document.head.append(script)
      })
    </script>`

export function seo(): Plugin {
  return {
    name: 'orbe-seo',
    // Detrás del plugin de Vite que emite index.html, para copiarlo ya con sus scripts y estilos.
    enforce: 'post',
    // En desarrollo no hay ficheros: Vite sirve index.html en cualquier ruta y aquí se pone el idioma.
    transformIndexHtml: (html, { server, originalUrl }) =>
      server ? home(html, LANGUAGES.find((l) => originalUrl?.startsWith(`${BASE}${l}/`)) ?? null) : html,
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const lang = LANGUAGES.find((l) => req.url?.split('?')[0] === `${BASE}${ABOUT_PATHS[l]}`)
        if (!lang) return next()
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.end(aboutPage(lang, (pkg, file) => `${BASE}node_modules/@fontsource/${pkg}/files/${file}.woff2`))
      })
    },
    generateBundle(_, bundle) {
      const index = bundle['index.html']
      if (index?.type !== 'asset') throw new Error('No hay index.html en el build')
      const html = String(index.source)
      const emit = (fileName: string, source: string) => this.emitFile({ type: 'asset', fileName, source })
      const counted = (fileName: string, source: string) =>
        source.replace('</head>', () => `${analytics(BASE + fileName.replace(/index\.html$/, ''))}\n  </head>`)
      const emitPage = (fileName: string, source: string) => emit(fileName, counted(fileName, source))
      const fontUrl = (_pkg: string, file: string) => {
        const font = Object.keys(bundle).find((f) => f.startsWith(`assets/${file}-`) && f.endsWith('.woff2'))
        if (!font) throw new Error(`No está la fuente ${file} en el build`)
        return `${BASE}${font}`
      }
      for (const l of LANGUAGES) {
        emitPage(`${l}/index.html`, home(html, l))
        emitPage(`${ABOUT_PATHS[l]}index.html`, aboutPage(l, fontUrl))
      }
      index.source = counted('index.html', home(html, null))
      emit('sitemap.xml', sitemap())
      emit('robots.txt', robots)
      emitPage('404.html', notFound())
    },
  }
}
