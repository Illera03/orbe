// Falla si el JS inicial de dist/index.html (scripts + modulepreload) supera 500 KB con gzip o si
// contiene la ficha de país, Observable Plot o la exportación, que van bajo demanda.
import { readdirSync, readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import process from 'node:process'

const LIMITE = 500 * 1024
const html = readFileSync('dist/index.html', 'utf8')
const rutas = new Set()
for (const [, src] of html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)) rutas.add(src)
for (const [etiqueta] of html.matchAll(/<link[^>]*rel="modulepreload"[^>]*>/g)) {
  rutas.add(etiqueta.match(/href="([^"]+)"/)[1])
}
if (rutas.size === 0) {
  console.error('No se encontró ningún script en dist/index.html')
  process.exit(1)
}

// Un texto propio de cada módulo que sobrevive a la minificación; si deja de aparecer en dist, también falla.
const BAJO_DEMANDA = { 'ficha de país': 'country__body', 'Observable Plot': '--plot-background', exportación: 'text/csv' }
const leer = (ruta) => readFileSync('dist/' + ruta.replace(/^\/orbe\//, ''))
for (const [nombre, marca] of Object.entries(BAJO_DEMANDA)) {
  const chunks = readdirSync('dist/assets').filter((f) => f.endsWith('.js') && leer(`assets/${f}`).includes(marca))
  for (const f of chunks) console.log(`${(gzipSync(leer(`assets/${f}`)).length / 1024).toFixed(1).padStart(8)} KB  ${nombre} (bajo demanda): ${f}`)
  if (chunks.length === 0 || [...rutas].some((r) => leer(r).includes(marca))) {
    console.error(`${nombre}: ${chunks.length ? 'está en el JS inicial' : `no aparece «${marca}» en dist/assets`}`)
    process.exit(1)
  }
}

let total = 0
for (const ruta of rutas) {
  const tam = gzipSync(leer(ruta)).length
  console.log(`${(tam / 1024).toFixed(1).padStart(8)} KB  ${ruta}`)
  total += tam
}
console.log(`${(total / 1024).toFixed(1).padStart(8)} KB  total (límite ${LIMITE / 1024} KB)`)
if (total > LIMITE) process.exit(1)
