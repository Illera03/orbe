// Página «Acerca de» en cada idioma (INT-25): HTML sin JavaScript de la app, con las fuentes leídas de `data/`.
import { readFileSync } from 'node:fs'
import i18next from 'i18next'
import aboutEn from './src/i18n/about.en.json'
import aboutEs from './src/i18n/about.es.json'
import en from './src/i18n/en.json'
import es from './src/i18n/es.json'
import type { Catalog, FieldSource, IndicatorMeta, Layer, LayersFile } from './src/state/data'
import { ABOUT_PATHS, type Language } from './src/state/url'
import { cssVars, themeCss, themes } from './src/theme/tokens'
import { licenseName } from './src/ui/licenseName'

export const ABOUT_TEXTS = { es: aboutEs, en: aboutEn }

const REPO = 'https://github.com/Illera03/orbe'
/** A partir de aquí, la lista de una fuente se pliega. */
const FOLD = 5

interface Item {
  name: string
  source: Layer['source']
  license: IndicatorMeta['license']
  /** Capa `live`: el navegador pide los datos a la fuente y no hay fecha de consulta. */
  live?: boolean
}

const i18n = i18next.createInstance()
void i18n.init({
  resources: { es: { translation: es, about: aboutEs }, en: { translation: en, about: aboutEn } },
  initAsync: false,
  interpolation: { escapeValue: false },
})

export const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')

const read = <T>(path: string) => JSON.parse(readFileSync(new URL(`../data/${path}`, import.meta.url), 'utf8')) as T

function dataItems(lang: Language): Item[] {
  const t = i18n.getFixedT(lang, 'about')
  const list = new Intl.ListFormat(lang)
  const fields = ['facts', 'map'].flatMap((f) => read<{ sources: FieldSource[] }>(`countries/${f}.json`).sources)
  return [
    ...[...read<Catalog>('catalog.json').indicators, ...read<LayersFile>('layers.json').layers].map((i) => ({ ...i, name: i.name[lang], live: !i.source.accessed })),
    ...fields.map((s) => ({ ...s, name: t('sources.facts', { fields: list.format(s.fields.map((f) => t(`sources.fields.${f}`))) }) })),
  ]
}

/** Lo que no está en los ficheros de datos: el mapa base (`BASE_ATTRIBUTION` en globe.ts) y la geometría (data/geo/README.md). */
function baseItems(lang: Language): Item[] {
  const { sources: s } = ABOUT_TEXTS[lang]
  const naturalEarth = { id: 'PD', url: 'https://www.naturalearthdata.com/about/terms-of-use/', attribution: 'Natural Earth', commercial: true }
  return [
    {
      name: s.osm,
      source: { name: 'OpenStreetMap', url: 'https://www.openstreetmap.org/copyright' },
      license: { id: 'ODbL-1.0', url: 'https://opendatacommons.org/licenses/odbl/1-0/', attribution: '© OpenStreetMap contributors', commercial: true },
    },
    {
      name: s.openmaptiles,
      source: { name: 'OpenMapTiles', url: 'https://www.openmaptiles.org/' },
      license: { id: 'CC-BY-4.0', url: 'https://github.com/openmaptiles/openmaptiles/blob/master/LICENSE.md', attribution: '© OpenMapTiles', commercial: true },
    },
    {
      name: s.openfreemap,
      source: { name: 'OpenFreeMap', url: 'https://openfreemap.org' },
      license: { id: 'MIT', url: 'https://github.com/hyperknot/openfreemap/blob/main/LICENSE.md', attribution: 'OpenFreeMap', commercial: true },
    },
    {
      name: s.countries,
      source: { name: 'Natural Earth (v5.1.2)', url: 'https://www.naturalearthdata.com/downloads/50m-cultural-vectors/', accessed: '2026-11-13' },
      license: naturalEarth,
    },
    {
      name: s.borders,
      source: { name: 'Natural Earth (v5.1.2)', url: 'https://www.naturalearthdata.com/downloads/10m-cultural-vectors/', accessed: '2026-12-25' },
      license: naturalEarth,
    },
  ]
}

const link = (href: string, text: string) => `<a href="${escape(href)}">${escape(text)}</a>`

/** Un bloque por fuente y licencia, en el orden de los datos. */
function sourceList(items: Item[], lang: Language): string {
  const t = i18n.getFixedT(lang)
  const date = new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeZone: 'UTC' })
  const groups = new Map<string, Item[]>()
  for (const i of items) {
    const key = `${i.source.name}|${i.license.id}`
    groups.set(key, [...(groups.get(key) ?? []), i])
  }
  return [...groups.values()]
    .map((group) => {
      const { source, license } = group[0]!
      const rows = group.map(({ name, source: { url, accessed }, license: { attribution }, live }) => {
        const when = accessed ? t('source.accessed', { date: date.format(new Date(accessed)) }) : live && t('about:sources.live')
        return `<li>${link(url, name)}${when ? ` <span class="muted">· ${when}</span>` : ''}<br><span class="muted" lang="en">${escape(attribution)}</span></li>`
      })
      const list = `<ul>${rows.join('\n')}</ul>`
      return `<article>
<h4 lang="en">${escape(source.name)}</h4>
<p>${escape(t('about:sources.license'))} ${link(license.url, licenseName(license, t))}${license.commercial ? '' : ` <strong class="nc">${escape(t('source.nonCommercial'))}</strong>`}</p>
${group.length < FOLD ? list : `<details><summary>${escape(t('about:sources.series', { count: group.length }))}</summary>${list}</details>`}
</article>`
    })
    .join('\n')
}

const css = `
body{overflow-wrap:break-word}
header,main{box-sizing:border-box;max-width:44rem;margin:0 auto;padding:0 var(--space-4)}
header{display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 var(--space-6);padding-top:var(--space-3)}
header a{display:inline-flex;align-items:center;min-height:var(--size-control-touch)}
main{padding-bottom:var(--space-12)}
h1,h2{font-family:var(--font-display);line-height:var(--font-line-tight)}
h1{margin:var(--space-6) 0;font-size:var(--font-size-hero)}
h2{margin:var(--space-12) 0 var(--space-4);font-size:var(--font-size-xl)}
h3{margin:var(--space-8) 0 var(--space-3);font-size:var(--font-size-lg)}
h4{margin:0;font-size:var(--font-size-md)}
h1,h2,h3,h4,strong{font-weight:var(--font-weight-strong)}
p{margin:0 0 var(--space-3)}
ul{margin:0 0 var(--space-3);padding-left:var(--space-6)}
li{margin-bottom:var(--space-2)}
a{color:var(--color-accent);text-underline-offset:.15em}
article{padding:var(--space-4) 0;border-top:var(--border-width) solid var(--color-control-border)}
article p,article ul{margin-bottom:var(--space-2);font-size:var(--font-size-sm)}
article>ul,article details ul{padding-left:var(--space-4)}
summary{min-height:var(--size-control-touch);line-height:var(--size-control-touch);font-size:var(--font-size-sm);cursor:pointer}
.muted{color:var(--color-text-muted)}
.nc{display:inline-block;margin-left:var(--space-2);padding:0 var(--space-2);border:var(--border-width) solid var(--color-control-border);border-radius:var(--radius-pill)}
:focus-visible{outline:var(--focus-width) solid var(--color-focus);outline-offset:var(--focus-offset);border-radius:var(--radius-sm)}`

const FONTS = [
  ['Inter', 400, 'inter'],
  ['Inter', 600, 'inter'],
  ['Space Grotesk', 600, 'space-grotesk'],
] as const

/** `head`: título y metadatos (seo.ts). `fontUrl`: dirección de un fichero de `@fontsource/<paquete>/files`, sin extensión. */
export function about(lang: Language, base: string, head: string, fontUrl: (pkg: string, file: string) => string): string {
  const a = ABOUT_TEXTS[lang]
  const t = i18n.getFixedT(lang, 'about')
  const other = lang === 'es' ? 'en' : 'es'
  const colors = { dark: themes.dark.color.bg, light: themes.light.color.bg }
  const faces = FONTS.map(
    ([family, weight, pkg]) =>
      `@font-face{font-family:'${family}';font-weight:${weight};font-display:swap;src:url(${fontUrl(pkg, `${pkg}-latin-${weight}-normal`)}) format('woff2')}`,
  )
  const paragraphs = (...texts: string[]) => texts.map((p) => `<p>${escape(p)}</p>`).join('\n')
  const section = (id: string, title: string, body: string) =>
    `<section aria-labelledby="${id}">\n<h2 id="${id}">${escape(title)}</h2>\n${body}\n</section>`
  const service = (name: string, text: string, policy: string) =>
    `<li><strong>${name}</strong> ${escape(text)} ${link(policy, t('privacy.policy', { name }))}.</li>`

  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="theme-color" content="${colors.dark}" />
<meta name="theme-color" content="${colors.light}" media="(prefers-color-scheme: light)" />
<link rel="icon" href="${base}favicon-32.png" sizes="32x32" type="image/png" />
<link rel="icon" href="${base}favicon.svg" sizes="any" type="image/svg+xml" />
<link rel="apple-touch-icon" href="${base}apple-touch-icon.png" />
${head}
<style>
${faces.join('\n')}
${themeCss()}
@media (prefers-color-scheme:light){:root:not([data-theme]){color-scheme:light;${cssVars(themes.light).join('')}}}
${css}
</style>
<script>
// El tema elegido en el atlas; sin él, o sin JavaScript, el del sistema.
try {
  const theme = localStorage.getItem('orbe.theme')
  const color = ${JSON.stringify(colors)}[theme]
  if (color) {
    document.documentElement.dataset.theme = theme
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.content = color
  }
} catch {}
</script>
</head>
<body>
<header>
${link(`${base}${lang}/`, a.home)}
<a href="${base}${ABOUT_PATHS[other]}" lang="${other}" hreflang="${other}">${escape(a.language)}</a>
</header>
<main>
<h1>${escape(a.title)}</h1>
${paragraphs(a.intro.what, a.intro.how)}
${section(
  'sources',
  a.sources.title,
  `${paragraphs(a.sources.intro)}
<h3>${escape(a.sources.data)}</h3>
${sourceList(dataItems(lang), lang)}
<h3>${escape(a.sources.base)}</h3>
${sourceList(baseItems(lang), lang)}`,
)}
${section('borders', a.borders.title, paragraphs(a.borders.criterion, a.borders.zoom, a.borders.codes))}
${section('limits', a.limits.title, paragraphs(a.limits.years, a.limits.gaps, a.limits.estimates, a.limits.community, a.limits.licenses))}
${section(
  'privacy',
  a.privacy.title,
  `${paragraphs(a.privacy.none, a.privacy.storage, a.privacy.url, a.privacy.services)}
<ul>
${service('GitHub Pages', a.privacy.github, 'https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement')}
${service('OpenFreeMap', a.privacy.openfreemap, 'https://openfreemap.org/privacy/')}
${service('USGS', a.privacy.usgs, 'https://www.usgs.gov/privacy-policies')}
</ul>
${paragraphs(a.privacy.visits, a.privacy.counts)}
<p>${link('https://www.goatcounter.com/help/privacy', t('privacy.policy', { name: 'GoatCounter' }))}</p>`,
)}
${section(
  'code',
  a.code.title,
  `${paragraphs(a.code.author)}
<ul>
<li>${link(REPO, a.code.repository)}</li>
<li>${link(`${REPO}/blob/main/LICENSE`, a.code.license)}</li>
<li>${link(`${REPO}/issues`, a.code.issues)} (${escape(a.code.account)})</li>
</ul>`,
)}
</main>
</body>
</html>
`
}
