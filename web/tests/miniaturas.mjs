// Miniaturas de las tarjetas destacadas (web/src/config/featured.json).
//   npm run miniaturas                 todas
//   npm run miniaturas -- vida co2     solo esas
//   git diff --name-only … | node tests/miniaturas.mjs --cambiadas
//                                      ids de las que dependen de los ficheros de la entrada (datos.yml); sin dependencias
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

/** Ficheros de `data/` que pinta una tarjeta; ninguno si lleva una capa en vivo, cuya miniatura no caduca con los datos. */
export function ficherosDe({ url }, indicators, layers) {
  const consulta = new URLSearchParams(url)
  const capas = (consulta.get('capas') ?? '').split(',').map((c) => c.split(':')[0])
  const datos = layers.filter((l) => capas.includes(l.id)).map((l) => l.data)
  if (datos.some((d) => d.type === 'live')) return []
  const metas = indicators.filter((i) => i.id === consulta.get('indicador') || capas.includes(i.id))
  return [...metas, ...datos].map((d) => `data/${d.file}`)
}

/** Ids de las tarjetas con algún fichero en `cambiados` (rutas desde la raíz del repositorio). */
export const afectadas = (tarjetas, indicators, layers, cambiados) =>
  tarjetas.filter((t) => ficherosDe(t, indicators, layers).some((f) => cambiados.includes(f))).map((t) => t.id)

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const leer = (ruta) => JSON.parse(readFileSync(new URL(ruta, import.meta.url), 'utf8'))
  const tarjetas = leer('../src/config/featured.json')
  const args = process.argv.slice(2)
  if (args[0] === '--cambiadas') {
    const { indicators } = leer('../../data/catalog.json')
    const { layers } = leer('../../data/layers.json')
    console.log(afectadas(tarjetas, indicators, layers, readFileSync(0, 'utf8').split('\n')).join(' '))
  } else {
    const raro = args.find((id) => !tarjetas.some((t) => t.id === id))
    if (raro) {
      console.error(`No hay ninguna tarjeta «${raro}» en featured.json`)
      process.exit(1)
    }
    const filtro = args.length ? ['-g', ` (${args.join('|')})-(dark|light)$`] : []
    process.exit(spawnSync('npx', ['playwright', 'test', '--project=miniaturas', ...filtro], { stdio: 'inherit' }).status ?? 1)
  }
}
