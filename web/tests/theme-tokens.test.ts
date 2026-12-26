import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { StyleSpecification } from 'maplibre-gl'
import * as chromatic from 'd3-scale-chromatic'
import { cssVars, DATA_SCALES, LAYER_COLORS, layerColor, mapLayers, mapType, shared, themeCss, themes, type ThemeName } from '../src/theme/tokens'
import { expression, latest, type StylePropertySpecification } from '@maplibre/maplibre-gl-style-spec'
import { countrySelectedHaloLineWidth, countrySelectedLineWidth, GLOBENESS_STATE, themeMapStyle, themeSky } from '../src/theme/map'

const names: ThemeName[] = ['dark', 'light']

// Contraste WCAG 2.2: colores #rrggbb o rgba(); un rgba se compone sobre `under`.
function rgb(c: string, under = [255, 255, 255]): number[] {
  if (c.startsWith('#')) return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16))
  const [r, g, b, a = 1] = c.match(/[\d.]+/g)!.map(Number)
  return [r, g, b].map((v, i) => v * a + under[i] * (1 - a))
}
function lum([r, g, b]: number[]): number {
  const f = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
function contrast(a: number[], b: number[]): number {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

// Todo lo que puede quedar debajo de un símbolo: tierra, océano, rayado de sin dato y 101 puntos de cada escala de datos.
function fondos(n: ThemeName): string[] {
  const m = themes[n].map
  const escalas = Object.values(DATA_SCALES).flatMap(({ scheme, range: [a, b] }) =>
    Array.from({ length: 101 }, (_, i) => chromatic[`interpolate${scheme}`](a + ((b - a) * i) / 100)))
  return [m.land, m.ocean, m.noDataBg, m.noDataStripe, ...escalas]
}

describe('tokens de tema', () => {
  it('oscuro y claro definen exactamente las mismas claves', () => {
    const keys = (t: object, p = ''): string[] =>
      Object.entries(t).flatMap(([k, v]) =>
        v && typeof v === 'object' && !Array.isArray(v) ? keys(v, `${p}${k}.`) : [`${p}${k}`],
      ).sort()
    expect(keys(themes.light)).toEqual(keys(themes.dark))
  })

  it('expone los tokens de control con los nombres que usa la interfaz', () => {
    for (const v of ['--space-half: 2px', '--size-control: 32px', '--size-control-touch: 44px', '--border-width: 1px', '--focus-width: 2px', '--focus-offset: 2px'])
      expect(themeCss()).toContain(v)
  })

  it('cssVars pasa a kebab-case y anida', () => {
    expect(cssVars({ a: { panelBg: '#000' } })).toEqual(['--a-panel-bg: #000;'])
    expect(themeCss()).toContain('[data-theme="light"]')
    expect(themeCss()).toMatch(/prefers-reduced-motion: reduce\) \{\n:root \{\n {2}--motion-fast: 0ms;/)
  })

  it.each(names)('texto sobre panel cumple WCAG AA en %s (panel translúcido sobre blanco, el peor caso)', (n) => {
    const c = themes[n].color
    const panel = rgb(c.panelBg)
    expect(contrast(rgb(c.text), panel)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(rgb(c.textMuted), panel)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(rgb(c.accent), panel)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(rgb(c.accentText), rgb(c.accent))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(rgb(c.focus), panel)).toBeGreaterThanOrEqual(3)
    // Contorno que identifica un control (WCAG 1.4.11).
    expect(contrast(rgb(c.controlBorder), panel)).toBeGreaterThanOrEqual(3)
    expect(contrast(rgb(c.text), rgb(c.bg))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(rgb(c.danger), panel)).toBeGreaterThanOrEqual(4.5)
  })

  it.each(names)('colores del mapa cumplen WCAG en %s', (n) => {
    const m = themes[n].map
    const land = rgb(m.land)
    expect(contrast(rgb(m.label), land)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(rgb(m.labelWater), rgb(m.ocean))).toBeGreaterThanOrEqual(4.5)
    // El contorno de país distingue los colores de datos que no llegan a 3:1 con la tierra (WCAG 1.4.11).
    expect(contrast(rgb(m.countryBorder, land), land)).toBeGreaterThanOrEqual(3)
  })

  it('themeMapStyle colorea por source-layer sin mutar la entrada', () => {
    const base = {
      version: 8,
      sources: {},
      layers: [
        { id: 'background', type: 'background', paint: { 'background-color': '#000' } },
        { id: 'water', type: 'fill', source: 'o', 'source-layer': 'water', paint: { 'fill-opacity': 1 } },
        { id: 'road', type: 'line', source: 'o', 'source-layer': 'transportation', paint: { 'line-color': '#111' } },
      ],
    } as StyleSpecification
    const out = themeMapStyle(base, 'light')
    expect(out.layers[0]).toMatchObject({ paint: { 'background-color': themes.light.map.land } })
    expect(out.layers[1]).toMatchObject({ paint: { 'fill-color': themes.light.map.ocean, 'fill-opacity': 1 } })
    expect(out.layers[2]).toBe(base.layers[2])
    expect(out.sky?.['horizon-color']).toBe(themes.light.map.horizon)
    expect(base.layers[0]).toMatchObject({ paint: { 'background-color': '#000' } })
  })

  it.each(names)('el halo de atmósfera sigue el estado %s de la animación globo/plano', (n) => {
    const style = themeMapStyle({ version: 8, sources: {}, layers: [] } as StyleSpecification, n)
    expect(style.state).toEqual({ [GLOBENESS_STATE]: { default: 1 } })
    // Conserva el `state` que ya traiga el estilo base.
    const conBase = themeMapStyle({ version: 8, sources: {}, layers: [], state: { otro: { default: 'x' } } } as StyleSpecification, n)
    expect(conBase.state).toEqual({ otro: { default: 'x' }, [GLOBENESS_STATE]: { default: 1 } })
    expect(themeSky(n)['atmosphere-blend-transition']).toEqual({ duration: 0 })
    // Se valida con la especificación real de `sky.atmosphere-blend`: MapLibre rechaza el `zoom` anidado.
    const spec = latest.sky['atmosphere-blend'] as StylePropertySpecification
    const blend = (zoom: number, globeness: number) => {
      const exp = expression.createPropertyExpression(themeSky(n)['atmosphere-blend'], 'sky', spec, { [GLOBENESS_STATE]: globeness })
      if (exp.result !== 'success') throw new Error(JSON.stringify(exp.value))
      return exp.value.evaluate({ zoom })
    }
    const full = themes[n].map.atmosphere
    expect(blend(0, 1)).toBeCloseTo(full)
    // Se apaga en cuanto el globo empieza a deformarse.
    expect(blend(0, 0.9)).toBeCloseTo(full / 2)
    expect(blend(0, 0.8)).toBeCloseTo(0)
    expect(blend(0, 0)).toBe(0)
    expect(blend(3, 1)).toBeCloseTo(full / 2)
    expect(blend(6, 1)).toBe(0)
  })

  it('themeMapStyle pinta los límites del mapa base con el tema y sin las líneas marítimas', () => {
    const base = {
      version: 8,
      sources: {},
      layers: [{ id: 'b', type: 'line', source: 'o', 'source-layer': 'boundary', filter: ['==', ['get', 'admin_level'], 4], paint: { 'line-opacity': 1 } }],
    } as StyleSpecification
    for (const t of names)
      expect(themeMapStyle(base, t).layers[0]).toEqual({
        ...base.layers[0],
        filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
        paint: { 'line-opacity': 1, 'line-color': themes[t].map.border, 'line-width': ['interpolate', ['linear'], ['zoom'], ...mapType.borderWidth.flat()] },
      })
  })

  it('themeMapStyle: etiquetas sin mayúsculas, por clase y zoom, y sin nombres con el globo', () => {
    const sym = (id: string, src: string, filter: unknown, minzoom?: number) =>
      ({ id, type: 'symbol', source: 'o', 'source-layer': src, filter, minzoom, layout: { 'text-transform': 'uppercase', 'text-letter-spacing': 0.2 }, paint: {} })
    // Filtros recortados de dark (una clase por capa) y positron (`label_other`, varias clases).
    const base = {
      version: 8,
      sources: {},
      layers: [
        sym('place_country_major', 'place', ['all', ['==', ['get', 'class'], 'country']]),
        sym('place_state', 'place', ['all', ['==', ['get', 'class'], 'state']]),
        sym('place_city', 'place', ['all', ['==', ['get', 'class'], 'city']]),
        sym('label_other', 'place', ['match', ['get', 'class'], ['city', 'continent', 'country', 'state', 'town', 'village'], false, true], 8),
        sym('water_name', 'water_name', null),
      ],
    } as StyleSpecification
    for (const t of names) {
      const [country, state, city, other, water] = themeMapStyle(base, t).layers as Array<{ minzoom?: number; layout: Record<string, unknown>; paint: Record<string, unknown> }>
      expect([country, state, city, other, water].map((l) => l.minzoom)).toEqual([
        mapType.country.minzoom, mapType.state.minzoom, mapType.city.minzoom, mapType.minor.minzoom, mapType.water.minzoom,
      ])
      // Con el globo (zoom inicial ≈ 2,2) no hay ninguna etiqueta del mapa base.
      for (const l of [country, state, city, other, water]) {
        expect(l.minzoom).toBeGreaterThanOrEqual(4)
        expect(l.layout).toMatchObject({ 'text-transform': 'none', 'text-letter-spacing': 0 })
      }
      expect(country.paint['text-color']).toBe(themes[t].map.label)
      expect(country.layout['text-font']).toEqual(['Noto Sans Bold'])
      expect(city.paint['text-color']).toBe(themes[t].map.labelMinor)
    }
  })

  it('jerarquía del tema oscuro «Silueta»: espacio = tierra < océano < fronteras < etiquetas', () => {
    const m = themes.dark.map
    expect(m.land).toBe(themes.dark.color.bg)
    const l = (c: string) => lum(rgb(c))
    expect(l(m.land)).toBeLessThan(l(m.ocean))
    expect(l(m.ocean)).toBeLessThan(l(m.border))
    expect(l(m.border)).toBeLessThan(l(m.labelMinor))
    expect(l(m.labelMinor)).toBeLessThan(l(m.label))
  })

  it('etiquetas del mapa ≥ 4,5:1 y contorno de país ≥ 3:1 sobre tierra y océano en ambos temas', () => {
    for (const t of names) {
      const m = themes[t].map
      for (const c of [m.label, m.labelMinor]) for (const bg of [m.land, m.ocean]) expect(contrast(rgb(c), rgb(bg))).toBeGreaterThanOrEqual(4.5)
      expect(contrast(rgb(m.labelWater), rgb(m.ocean))).toBeGreaterThanOrEqual(4.5)
      for (const bg of [m.land, m.ocean]) expect(contrast(rgb(m.countryBorder, rgb(bg)), rgb(bg))).toBeGreaterThanOrEqual(3)
    }
  })

  it('conmutador activo: texto ≥ 4,5:1 sobre su tinte encima del panel', () => {
    for (const t of names) {
      const c = themes[t].color
      // Peor caso del tema oscuro: panel translúcido sobre blanco, como el resto de pruebas de panel.
      const panel = rgb(c.panelBg)
      expect(contrast(rgb(c.controlActiveText), rgb(c.controlActiveBg, panel))).toBeGreaterThanOrEqual(4.5)
    }
  })

  // DIS-5: medido contra el océano «Silueta» (#0c1b33). Viridis al 0 % da 1,13:1, al 15 % 1,69:1 y al 20 % 1,97:1;
  // 0,2 es el recorte más bajo (dentro del 15–20 % pedido) que llega a ≈ 2:1. PuOr se recorta simétrico hasta el mismo umbral.
  it('escalas de datos: extremos recortados ≈ 2:1 con océano y tierra en ambos temas', () => {
    const color = (s: { scheme: string; range: readonly number[] }, t: number) =>
      rgb((chromatic as unknown as Record<string, (t: number) => string>)[`interpolate${s.scheme}`](t))
    expect(DATA_SCALES.sequential).toEqual({ scheme: 'Viridis', range: [0.2, 1] })
    expect(DATA_SCALES.diverging).toEqual({ scheme: 'PuOr', range: [0.12, 0.88] })
    // El centro de la divergente sigue en 0,5.
    expect(DATA_SCALES.diverging.range[0] + DATA_SCALES.diverging.range[1]).toBeCloseTo(1)
    for (const t of names) {
      const m = themes[t].map
      for (const s of [DATA_SCALES.sequential, DATA_SCALES.diverging])
        for (const bg of [m.ocean, m.land]) expect(contrast(color(s, s.range[0]), rgb(bg))).toBeGreaterThanOrEqual(1.95)
    }
  })

  // El fondo del rayado casi iguala a la tierra (≈ 1,1:1): lo que separa el «sin dato» de un país sin capa es la raya.
  it.each(names)('rayado de sin dato ≥ 2:1 con el océano, la tierra y su fondo en %s', (n) => {
    const m = themes[n].map
    expect(contrast(rgb(m.noDataStripe), rgb(m.ocean))).toBeGreaterThanOrEqual(2)
    expect(contrast(rgb(m.noDataStripe), rgb(m.land))).toBeGreaterThanOrEqual(2)
    expect(contrast(rgb(m.noDataStripe), rgb(m.noDataBg))).toBeGreaterThanOrEqual(2)
  })

  // DIS-7: el panel oscuro es translúcido; se mide sobre blanco y sobre negro (peor caso para series claras y oscuras).
  it.each(names)('series de las gráficas de la ficha ≥ 3:1 con el panel y separables por trazo en %s', (n) => {
    const { panelBg } = themes[n].color
    for (const c of Object.values(themes[n].chart))
      for (const under of [[255, 255, 255], [0, 0, 0]]) expect(contrast(rgb(c), rgb(panelBg, under))).toBeGreaterThanOrEqual(3)
    expect(new Set(Object.values(themes[n].chart)).size).toBe(3)
    const s = shared.chart
    // País continuo y más grueso; cada mediana con su patrón.
    expect(s.countryWidth).toBeGreaterThan(s.medianWidth)
    expect(s.worldMedianDash).not.toBe(s.regionMedianDash)
  })

  // DIS-8: la selección es una línea sobre un halo. Contra cada fondo (tierra, océano rayado y 101 puntos de cada escala de datos)
  // la línea o el halo dan ≥ 3:1, y la línea se separa del halo ≥ 3:1, así que el par se ve sobre cualquier relleno.
  it.each(names)('selección de país (línea + halo) ≥ 3:1 con tierra, océano y todo el recorrido de las escalas en %s', (n) => {
    const m = themes[n].map
    const sel = rgb(m.countrySelected)
    const halo = rgb(m.countrySelectedHalo)
    expect(contrast(sel, halo)).toBeGreaterThanOrEqual(3)
    for (const bg of fondos(n)) expect(Math.max(contrast(sel, rgb(bg)), contrast(halo, rgb(bg))), bg).toBeGreaterThanOrEqual(3)
    // El halo asoma 1,5 px por lado en cada zoom.
    expect(countrySelectedHaloLineWidth).toEqual(['interpolate', ['linear'], ['zoom'],
      ...mapType.countrySelectedWidth.flatMap(([z, px]) => [z, px + 2 * mapType.countrySelectedHaloWidth])])
    expect(mapType.countrySelectedHaloWidth).toBeGreaterThanOrEqual(1)
  })

  // DIS-10: en 3D no hay contorno; el color liso del elegido se separa de toda la escala, también con daltonismo.
  it.each(names)('elegido en 3D distinto de todo viridis y del suelo, también con daltonismo, en %s', (n) => {
    // Matrices de Machado et al. (2009), severidad 1, sobre RGB lineal.
    const vision = {
      normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
      protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
      deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
      tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
    }
    const mul = (m: number[][], v: number[]) => m.map((f) => f.reduce((s, k, i) => s + k * v[i], 0))
    const oklab = (c: string, m: number[][]) => {
      const lineal = rgb(c).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      const lms = mul([[0.4122, 0.5363, 0.0514], [0.2119, 0.6807, 0.1074], [0.0883, 0.2817, 0.63]], mul(m, lineal).map((v) => Math.min(1, Math.max(0, v))))
      return mul([[0.2105, 0.7936, -0.0041], [1.978, -2.4286, 0.4506], [0.0259, 0.7828, -0.8087]], lms.map(Math.cbrt))
    }
    const { scheme, range: [a, b] } = DATA_SCALES.sequential
    const { land, ocean, countrySelected3d } = themes[n].map
    const resto = [land, ocean, ...Array.from({ length: 101 }, (_, i) => chromatic[`interpolate${scheme}`](a + ((b - a) * i) / 100))]
    for (const [nombre, m] of Object.entries(vision))
      for (const c of resto) {
        const [x, y] = [oklab(countrySelected3d, m), oklab(c, m)]
        // 0,1 es unas cinco veces la diferencia que se empieza a notar en OKLab.
        expect(Math.hypot(...x.map((v, i) => v - y[i])), `${nombre} ${c}`).toBeGreaterThanOrEqual(0.1)
      }
  })

  // DIS-9: misma regla que la selección, para cada capa superpuesta (y el neutro de un token desconocido).
  it.each(names)('capas superpuestas (color + halo) ≥ 3:1 sobre cualquier fondo en %s', (n) => {
    const halo = rgb(themes[n].map.layerHalo)
    for (const name of [...Object.keys(LAYER_COLORS[n]), 'no-existe']) {
      const c = rgb(layerColor(n, name))
      expect(contrast(c, halo), name).toBeGreaterThanOrEqual(3)
      for (const bg of fondos(n)) expect(Math.max(contrast(c, rgb(bg)), contrast(halo, rgb(bg))), `${name} sobre ${bg}`).toBeGreaterThanOrEqual(3)
    }
  })

  it.each(names)('burbujas (relleno translúcido + borde) ≥ 3:1 sobre cualquier fondo en %s', (n) => {
    const m = themes[n].map
    const borde = rgb(m.layerHalo)
    for (const bg of fondos(n)) {
      const under = rgb(bg)
      const relleno = rgb(m.bubbleFill).map((v, i) => v * m.bubbleOpacity + under[i] * (1 - m.bubbleOpacity))
      expect(Math.max(contrast(relleno, under), contrast(borde, under)), bg).toBeGreaterThanOrEqual(3)
      // El borde separa dos burbujas que se solapan.
      expect(contrast(relleno, borde), bg).toBeGreaterThanOrEqual(3)
    }
  })

  it('todo `style.color` de data/layers.json es un token en ambos temas', () => {
    const { layers } = JSON.parse(readFileSync(new URL('../../data/layers.json', import.meta.url), 'utf8')) as { layers: { id: string; style: { color: string } }[] }
    expect(layers.length).toBeGreaterThan(0)
    for (const t of names) for (const l of layers) expect(Object.keys(LAYER_COLORS[t]), l.id).toContain(l.style.color)
  })

  it('provincias: visibles sobre la tierra, pero más tenues y finas que la frontera de país', () => {
    for (const t of names) {
      const m = themes[t].map
      const land = rgb(m.land)
      expect(contrast(rgb(m.provinceBorder, land), land)).toBeGreaterThanOrEqual(1.4)
      for (const bg of [m.land, m.ocean]) expect(contrast(rgb(m.provinceBorder, rgb(bg)), rgb(bg))).toBeLessThan(contrast(rgb(m.countryBorder, rgb(bg)), rgb(bg)))
    }
    // A z4 no hay parada de país: vale como cota la de z3 (0,8 px).
    const pais = new Map<number, number>([...mapType.countryBorderWidth.map(([z, px]) => [z, px] as const), [4, 0.8]])
    for (const [z, px] of mapLayers.provinceBorderWidth) expect(px).toBeLessThan(pais.get(z)!)
  })

  it.each(names)('línea de selección de país distinta del contorno y del hover y más gruesa en %s', (n) => {
    const m = themes[n].map
    expect(m.countrySelected).not.toBe(m.countryHover)
    expect(m.countrySelected).not.toBe(m.countryBorder)
    // Al menos el doble de grosor que la línea de países en cada parada de zoom.
    const w = new Map(mapType.countryBorderWidth.map(([z, px]) => [z, px]))
    for (const [z, px] of mapType.countrySelectedWidth) expect(px).toBeGreaterThanOrEqual(2 * w.get(z)!)
    expect(countrySelectedLineWidth).toEqual(['interpolate', ['linear'], ['zoom'], ...mapType.countrySelectedWidth.flat()])
  })

  it('expone el panel lateral, la hoja inferior y el trazo de las gráficas como variables CSS', () => {
    for (const v of ['--layout-side-panel: clamp(340px, 28vw, 400px)', '--layout-sheet-peek:', '--layout-sheet-half:', '--layout-sheet-full:', '--chart-country-width: 2', '--chart-world-median-dash: 6 4', '--chart-country: #0072b2', '--chart-region-median:'])
      expect(themeCss()).toContain(v)
    const [peek, half, full] = [shared.layout.sheetPeek, shared.layout.sheetHalf, shared.layout.sheetFull].map(parseFloat)
    expect(peek).toBeLessThan(half)
    expect(half).toBeLessThan(full)
    expect(full).toBeLessThan(100)
  })

  it.each(names)('leyenda y tabla del indicador cumplen WCAG AA en %s', (n) => {
    const c = themes[n].color
    const panel = rgb(c.panelBg)
    expect(contrast(rgb(c.legendBorder), panel)).toBeGreaterThanOrEqual(3)
    for (const row of [c.tableRowAltBg, c.tableRowHoverBg]) {
      const bg = rgb(row, panel)
      expect(contrast(rgb(c.tableText), bg)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(rgb(c.tableTextMuted), bg)).toBeGreaterThanOrEqual(4.5)
    }
  })
})
