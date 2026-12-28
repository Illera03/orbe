// Tabla Markdown con las cifras de Lighthouse (ejecución representativa) para el resumen del job.
// Sirve para recalibrar los umbrales de lighthouserc.cjs. Falla si alguna ejecución de la portada midió la página sin mapa.
import { existsSync, readFileSync } from 'node:fs'

const filas = []
const sinMapa = []
for (const form of ['escritorio', 'movil']) {
  const manifiesto = `lighthouse/${form}/manifest.json`
  if (!existsSync(manifiesto)) continue
  for (const { url, summary, isRepresentativeRun, jsonPath } of JSON.parse(readFileSync(manifiesto, 'utf8'))) {
    const { audits } = JSON.parse(readFileSync(jsonPath, 'utf8'))
    const ruta = new URL(url).pathname
    const peticiones = audits['network-requests'].details.items
    if (ruta === '/orbe/' && !peticiones.some((p) => p.url.endsWith('/countries.pmtiles'))) sinMapa.push(jsonPath)
    if (!isRepresentativeRun) continue
    const nota = (categoria) => Math.round(summary[categoria] * 100)
    filas.push(
      `| ${ruta} | ${form} | ${nota('performance')} | ${Math.round(audits['largest-contentful-paint'].numericValue)} ms | ${audits['cumulative-layout-shift'].numericValue.toFixed(3)} | ${nota('accessibility')} | ${nota('seo')} |`,
    )
  }
}
console.log(['| Página | Forma | Rendimiento | LCP | CLS | Accesibilidad | SEO |', '| --- | --- | --- | --- | --- | --- | --- |', ...filas].join('\n'))
if (sinMapa.length) throw new Error(`la portada se midió sin mapa (¿sin WebGL?): ${sinMapa.join(', ')}`)
