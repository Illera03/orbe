import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { about, ABOUT_TEXTS, escape } from '../acerca'
import { BASE_CREDITS } from '../src/map/globe'
import en from '../src/i18n/en.json'
import es from '../src/i18n/es.json'

const DATA = new URL('../../data/', import.meta.url)
interface Credit {
  source: { name: string; url: string; accessed?: string }
  license: { url: string; attribution: string; commercial: boolean }
}

/** Todo lo que declara fuente y licencia en `value`, esté donde esté. */
function credits(value: unknown): Credit[] {
  if (value === null || typeof value !== 'object') return []
  if ('source' in value && 'license' in value) return [value as Credit]
  return Object.values(value).flatMap(credits)
}

// Todos los .json, para que un fichero nuevo con fuentes no se quede fuera; los de cada país no llevan.
const all = ['', 'countries/', 'geo/', 'layers/'].flatMap((dir) =>
  readdirSync(new URL(dir, DATA))
    .filter((f) => f.endsWith('.json'))
    .flatMap((f) => credits(JSON.parse(readFileSync(new URL(dir + f, DATA), 'utf8')))),
)

it.each([
  ['es', es],
  ['en', en],
] as const)('la página en %s cita todas las fuentes de los datos y del mapa base', (lang, texts) => {
  const html = about(lang, '/orbe/', '', () => '')
  expect(all.length).toBeGreaterThan(60)
  for (const { source, license } of all) {
    expect(html).toContain(`>${escape(source.name)}</h4>`)
    expect(html).toContain(`href="${escape(source.url)}"`)
    expect(html).toContain(`href="${escape(license.url)}"`)
    expect(html).toContain(`>${escape(license.attribution)}</span>`)
  }
  const restricted = new Set(all.filter((c) => !c.license.commercial).map((c) => c.source.name))
  expect(restricted.size).toBeGreaterThan(0)
  for (const name of restricted) expect(html.split(`>${escape(name)}</h4>`)[1]!.split('</article>')[0]).toContain(texts.source.nonCommercial)
  expect(html.split('class="nc"')).toHaveLength(restricted.size + 1)

  expect(html.split(`· ${ABOUT_TEXTS[lang].sources.live}</span>`)).toHaveLength(all.filter((c) => !c.source.accessed).length + 1)

  for (const name of BASE_CREDITS.split(/ (?=©)/)) expect(html).toContain(`>${name}</span>`)
  // Claves sin traducir, huecos sin rellenar.
  expect(html).not.toMatch(/undefined|\{\{|>(about:)?sources\.|>source\./)
  expect(html).toContain(escape(ABOUT_TEXTS[lang].borders.criterion))
})
