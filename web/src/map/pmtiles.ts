import * as maplibregl from 'maplibre-gl'
import { FetchSource, PMTiles, Protocol, type RangeResponse, type Source } from 'pmtiles'

const protocol = new Protocol()
let registered = false

/** Espera antes de repetir una petición fallida. */
export const RETRY_MS = 1000

export function registerPmtiles(): void {
  if (registered) return
  maplibregl.addProtocol('pmtiles', async (request, abort) => {
    const url = request.url.slice('pmtiles://'.length).replace(/(\/\d+){3}$/, '')
    const attempt = async (): ReturnType<maplibregl.AddProtocolAction> => {
      if (!protocol.get(url)) addArchive(url)
      try {
        return await protocol.tile(request, abort)
      } catch (e) {
        // El archivo guarda la cabecera o el directorio que no llegó y ya no daría ninguna tesela: se cambia por uno nuevo.
        if (!abort.signal.aborted) addArchive(url)
        throw e
      }
    }
    try {
      return await attempt()
    } catch (e) {
      if (abort.signal.aborted) throw e
      // Un corte breve no deja huecos; de uno largo se encarga `recoverSources`.
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
      abort.signal.throwIfAborted()
      return attempt()
    }
  })
  registered = true
}

/** `path` relativo a la base de la web, p. ej. `data/geo/countries.pmtiles`. */
export function pmtilesUrl(path: string): string {
  return `pmtiles://${httpUrl(path)}`
}

/**
 * Pide rangos como siempre y, si un rango no cuadra, pasa a descargar el archivo entero una vez y
 * servirlo desde memoria. Algunos nodos de GitHub Pages comprimen `.pmtiles` con gzip y aplican el
 * `Range` a los bytes comprimidos: el navegador los descomprime y el rango no cuadra («content-length
 * exceeding request»). Con rangos que funcionan no se descarga nada de más (LCP de D39).
 */
export class RangeOrWholeSource implements Source {
  private readonly ranges: FetchSource
  private whole?: Promise<ArrayBuffer>
  constructor(private readonly url: string) {
    this.ranges = new FetchSource(url)
  }
  getKey(): string {
    return this.url
  }
  async getBytes(offset: number, length: number, signal?: AbortSignal, etag?: string): Promise<RangeResponse> {
    if (!this.whole) {
      try {
        const r = await this.ranges.getBytes(offset, length, signal, etag)
        // Un 206 sobre gzip llega ya descomprimido y con más bytes de los pedidos: tampoco vale.
        if (r.data.byteLength <= length) return r
        this.whole = this.fetchWhole()
      } catch (e) {
        // Solo el rango descuadrado pasa al archivo entero; un fallo de red se propaga y se reintenta.
        if (!(e instanceof Error) || !/content-length|Byte Serving/.test(e.message)) throw e
        this.whole = this.fetchWhole()
      }
    }
    try {
      return { data: (await this.whole).slice(offset, offset + length) }
    } catch (e) {
      this.whole = undefined // el siguiente intento vuelve a probar con rangos
      throw e
    }
  }
  private async fetchWhole(): Promise<ArrayBuffer> {
    const r = await fetch(this.url)
    if (!r.ok) throw new Error(`${r.status} ${this.url}`)
    return r.arrayBuffer()
  }
}

/**
 * Pide ya la cabecera y el directorio raíz (un único rango de 16 KB), en paralelo con el estilo
 * remoto. Sin esto la petición sale al añadir la fuente tras 'style.load' y suma un viaje más
 * antes de las primeras teselas. Devuelve la URL `pmtiles://` que reutiliza esa instancia.
 */
export function preloadPmtiles(path: string): string {
  registerPmtiles()
  const url = httpUrl(path)
  // Se reutiliza la instancia ya registrada: StrictMode monta el efecto dos veces en desarrollo.
  if (protocol.get(url)) return pmtilesUrl(path)
  const archive = addArchive(url)
  // La instancia guarda la promesa rechazada: si falla, se retira para que el protocolo cree
  // otra al añadir la fuente y MapLibre lo vuelva a intentar.
  archive.getHeader().catch(() => protocol.get(url) === archive && protocol.tiles.delete(url))
  return pmtilesUrl(path)
}

/** Plantilla de teselas de un archivo del que no se pide nada, tampoco la cabecera, hasta que haga falta la primera. */
export function lazyPmtilesTiles(path: string): string {
  registerPmtiles()
  const url = httpUrl(path)
  if (!protocol.get(url)) addArchive(url)
  return `${pmtilesUrl(path)}/{z}/{x}/{y}`
}

function addArchive(url: string): PMTiles {
  const archive = new PMTiles(new RangeOrWholeSource(url))
  protocol.add(archive)
  return archive
}

function httpUrl(path: string): string {
  return `${location.origin}${import.meta.env.BASE_URL}${path}`
}

/** Teselas fallidas de cada fuente de un mapa; `null` si no llegó ni su descripción. */
const failures = new WeakMap<maplibregl.Map, Map<string, { x: number; y: number; z: number }[] | null>>()

/** Si de una fuente a la vista no ha llegado nada porque falló su descarga; si llegó y ahí no hay elementos, no. */
export const sourceFailed = (map: maplibregl.Map, id: string, sourceLayer: string): boolean =>
  !!failures.get(map)?.has(id) && !map.querySourceFeatures(id, { sourceLayer }).length

const retries = new WeakMap<maplibregl.Map, () => void>()
/** Vuelve a pedir ya lo que falló. */
export const retrySources = (map: maplibregl.Map) => retries.get(map)?.()

/**
 * MapLibre no vuelve a pedir lo que falló mientras siga a la vista: se repite al volver la red o al acabar de mover el
 * mapa. Sirve para cualquier fuente de teselas. Devuelve la función que lo desconecta.
 */
export function recoverSources(map: maplibregl.Map): () => void {
  const failed = new Map<string, { x: number; y: number; z: number }[] | null>()
  failures.set(map, failed)
  const onError = (e: { error: unknown; sourceId?: string; tile?: maplibregl.Tile }) => {
    // Con un oyente, MapLibre deja de escribir los errores en la consola.
    console.error(e.error)
    if (!e.sourceId) return
    const tiles = failed.get(e.sourceId)
    if (!e.tile) failed.set(e.sourceId, null)
    else if (tiles !== null) failed.set(e.sourceId, [...(tiles ?? []), e.tile.tileID.canonical])
  }
  const retry = () => {
    const pending = [...failed]
    failed.clear()
    for (const [id, tiles] of pending) {
      const source = map.style && map.getSource<maplibregl.VectorTileSource>(id)
      if (!source) continue
      if (tiles) map.refreshTiles(id, tiles)
      else if (source.url) source.setUrl(source.url)
    }
  }
  retries.set(map, retry)
  map.on('error', onError)
  map.on('moveend', retry)
  addEventListener('online', retry)
  return () => {
    map.off('error', onError)
    map.off('moveend', retry)
    removeEventListener('online', retry)
  }
}
