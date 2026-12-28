import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { themes } from '../src/theme/tokens'

const publico = (f: string) => readFileSync(new URL(`../public/${f}`, import.meta.url))

it('el icono y theme-color solo usan colores del tema oscuro', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  expect(html).toContain(`<meta name="theme-color" content="${themes.dark.color.bg}" />`)
  const tokens = JSON.stringify(themes.dark)
  const colores = publico('favicon.svg').toString().match(/#[0-9a-f]{6}/g)!
  for (const c of colores) expect(tokens).toContain(c)
})

it.each([
  ['favicon-32.png', 32, 32],
  ['apple-touch-icon.png', 180, 180],
  ['social/es.png', 1200, 630],
  ['social/en.png', 1200, 630],
])('%s mide %i×%i y no pasa de 300 KB', (f, ancho, alto) => {
  const png = publico(f)
  // Cabecera IHDR: ancho y alto en los bytes 16 y 20.
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([ancho, alto])
  expect(png.length).toBeLessThanOrEqual(300 * 1024)
})
