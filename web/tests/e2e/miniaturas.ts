import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

// Miniaturas de las tarjetas destacadas: `npm run miniaturas`, con ids para hacer solo esas (tests/miniaturas.mjs).
const tarjetas: { id: string; url: string }[] = JSON.parse(readFileSync(new URL('../../src/config/featured.json', import.meta.url), 'utf8'))
const destino = new URL('../../public/destacados/', import.meta.url)
const LENTO = { timeout: 60_000 }
const MAX_BYTES = 25 * 1024
// Recorte centrado en el globo, que llena la miniatura, y tamaño final.
const RECORTE = { x: 232, y: 125, width: 560, height: 350 }
const FINAL = { width: 480, height: 300 }

for (const { id, url } of tarjetas)
  for (const tema of ['dark', 'light'] as const)
    test.describe(() => {
      // Movimiento reducido: ni rotación ni vuelos.
      test.use({ viewport: { width: 1024, height: 600 }, colorScheme: tema, reducedMotion: 'reduce' })

      test(`${id}-${tema}`, async ({ page }) => {
        test.setTimeout(120_000)
        await page.goto(`./${url}`)
        const mapa = page.locator('#map')
        const consulta = new URLSearchParams(url)
        const indicador = consulta.get('indicador')
        if (indicador) await expect(mapa).toHaveAttribute('data-choropleth', new RegExp(`^${indicador}:`), LENTO)
        for (const capa of consulta.get('capas')?.split(',') ?? [])
          await expect(mapa).toHaveAttribute('data-overlays', new RegExp(`(^|,)${capa.split(':')[0]}:[1-9]`), LENTO)
        if (consulta.has('extrusion')) await expect(mapa).toHaveAttribute('data-extruded', /\d/, LENTO)
        await page.addStyleTag({ content: '#root *:not(.stage, #map, .maplibregl-canvas-container, canvas) { visibility: hidden !important }' })
        await expect(mapa).toHaveAttribute('data-idle', '', LENTO)
        const png = (await page.screenshot({ clip: RECORTE })).toString('base64')
        // El navegador codifica el WebP: baja la calidad hasta que cabe.
        const webp = await page.evaluate(
          async ({ png, max, width, height }) => {
            const img = new Image()
            img.src = `data:image/png;base64,${png}`
            await img.decode()
            const canvas = Object.assign(document.createElement('canvas'), { width, height })
            const ctx = canvas.getContext('2d')!
            ctx.imageSmoothingQuality = 'high'
            ctx.drawImage(img, 0, 0, width, height)
            for (let calidad = 0.85; calidad > 0.3; calidad -= 0.05) {
              const datos = canvas.toDataURL('image/webp', calidad).split(',')[1]
              if ((datos.length * 3) / 4 <= max) return datos
            }
            return null
          },
          { png, max: MAX_BYTES, ...FINAL },
        )
        expect(webp, `no cabe en ${MAX_BYTES} bytes`).not.toBeNull()
        mkdirSync(destino, { recursive: true })
        writeFileSync(new URL(`${id}-${tema}.webp`, destino), Buffer.from(webp!, 'base64'))
      })
    })
