// Fichero único de tokens de Orbe (SPEC, «Diseño visual»). Ninguna pantalla define colores fuera de aquí.
// Las claves de `themes.dark` y `themes.light` deben coincidir; lo comprueba web/tests/theme-tokens.test.ts.

export type ThemeName = 'dark' | 'light'

/** Valores comunes a ambos temas. */
export const shared = {
  font: {
    sans: "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif",
    display: "'Space Grotesk', 'Inter', system-ui, sans-serif",
    weightRegular: '400',
    weightStrong: '600',
    sizeXs: '0.75rem',
    sizeSm: '0.875rem',
    sizeMd: '1rem',
    sizeLg: '1.25rem',
    sizeXl: '1.75rem',
    sizeHero: '2.75rem',
    lineTight: '1.15',
    lineBase: '1.5',
    // Cifras tabulares para tablas y leyendas: `font-variant-numeric: var(--font-numeric-table)`.
    numericTable: 'tabular-nums',
  },
  space: { half: '2px', 1: '0.25rem', 2: '0.5rem', 3: '0.75rem', 4: '1rem', 6: '1.5rem', 8: '2rem', 12: '3rem' },
  radius: { sm: '4px', md: '8px', lg: '14px', pill: '999px' },
  // Controles: 32 px con puntero fino; 44 px de objetivo táctil mínimo en móvil.
  size: { control: '32px', controlTouch: '44px' },
  border: { width: '1px' },
  focus: { width: '2px', offset: '2px' },
  motion: { fast: '150ms', base: '300ms', camera: '1200ms', easing: 'cubic-bezier(0.2, 0, 0, 1)' },
  // Ficha de país (DIS-7). Escritorio: panel lateral de 340–400 px (≈ 28 % del ancho; a 1440 px deja ≥ 70 % al globo).
  // Móvil: hoja inferior asomada (nombre y valor, sin tapar más que la fila de D49 y el dock), media y casi completa.
  layout: { sidePanel: 'clamp(340px, 28vw, 400px)', sheetPeek: '22dvh', sheetHalf: '50dvh', sheetFull: '92dvh' },
  // Trazo de las gráficas de la ficha: las medianas se distinguen del país por patrón, no solo por tono (WCAG 1.4.1).
  // Números para Observable Plot (`strokeWidth`, `strokeDasharray`); en CSS, `stroke-width: var(--chart-country-width)`.
  chart: { countryWidth: 2, medianWidth: 1.5, worldMedianDash: '6 4', regionMedianDash: '2 3' },
} as const

/**
 * Tipografía y densidad de las etiquetas del mapa base (fuente Noto Sans de OpenFreeMap; aquí solo tamaños y zooms).
 * `minzoom`: desde qué zoom aparece cada clase; `size`: pares [zoom, px] que se interpolan linealmente.
 * Con el globo (z < 4) no hay etiquetas (D40); países y ciudades entran a z4, regiones a z5,5 y agua a z5.
 */
export const mapType = {
  // Fuentes de OpenFreeMap (mismo servidor de glifos): países en negrita y regiones en cursiva para separarlos de las ciudades.
  country: { minzoom: 4, size: [[4, 12], [6, 15], [8, 17]], font: ['Noto Sans Bold'] },
  state: { minzoom: 5.5, size: [[5.5, 10], [8, 12]], font: ['Noto Sans Italic'] },
  city: { minzoom: 4, size: [[4, 10.5], [8, 13], [12, 15]] },
  town: { minzoom: 6, size: [[6, 10], [12, 13]] },
  minor: { minzoom: 8, size: [[8, 10], [14, 12]] },
  water: { minzoom: 5, size: [[5, 10], [10, 12]] },
  halo: { width: 1.6, blur: 0.2 },
  // Grosor de las fronteras del mapa base por zoom: finas con el globo, ganan peso al acercarse.
  borderWidth: [[0, 0.3], [4, 0.6], [6, 1], [10, 1.6]],
  // Línea de países propia (Natural Earth): un punto más que las del mapa base, que no se ven por debajo de z5.
  // Mínimo 0,7 px: en el oscuro la costa la marca esta línea (tierra/océano ≈ 1,2:1) y más fina el antialiasing la diluye.
  countryBorderWidth: [[0, 0.7], [3, 0.8], [6, 1.1], [10, 1.8]],
  // Contorno del país seleccionado (`map.countrySelected`): al menos el doble que la línea de países, para no depender del tono.
  countrySelectedWidth: [[0, 1.6], [3, 2], [6, 2.6], [10, 3.6]],
  // Halo bajo el contorno seleccionado (`map.countrySelectedHalo`), en px por cada lado de la línea (DIS-8).
  countrySelectedHaloWidth: 1.5,
} as const

// Escalas de datos para d3-scale-chromatic (`interpolate${scheme}` evaluado entre range[0] y range[1]), iguales en ambos temas.
// Recorte (DIS-5): el extremo oscuro de viridis (0 % = #440154) y de PuOr se funde con el océano de «Silueta» (≈ 1,1:1 y 1,0:1);
// desde 0,2 en viridis y 0,12–0,88 en PuOr (simétrico, el centro sigue en 0,5) llegan a ≈ 2:1; el 3:1 lo da `countryBorder` (D23).
export const DATA_SCALES = {
  sequential: { scheme: 'Viridis', range: [0.2, 1] },
  diverging: { scheme: 'PuOr', range: [0.12, 0.88] },
} as const

/**
 * Color de cada capa superpuesta: las claves son los `style.color` de pipeline/layers.yaml. Se pinta siempre con el borde
 * `map.layerHalo`: ningún color solo contrasta con todo viridis, pero el relleno o el halo dan ≥ 3:1 sobre cualquier fondo (D69).
 * En oscuro, colores claros con halo negro; en claro, tintas oscuras con halo de papel. Tonos elegidos para separarse también
 * con protanopia, deuteranopia y tritanopia; donde quedan cerca los distingue el icono.
 */
export const LAYER_COLORS = {
  dark: {
    earthquake: '#fe9077',
    city: '#fdf442',
    volcano: '#f7c560',
    airport: '#e7c7fd',
    heritage: '#24fcb6',
    river: '#48befd',
    migration: '#e796d8',
  },
  light: {
    earthquake: '#8b1916',
    city: '#0d0c0c',
    volcano: '#4e1e02',
    airport: '#6b2292',
    heritage: '#0a4d42',
    river: '#0130bc',
    migration: '#6a0469',
  },
} as const

/** Trazo de las capas superpuestas, igual en ambos temas (px, salvo la luz). Los colores están en `themes[t].map`. */
export const mapLayers = {
  // Borde de las burbujas y halo de puntos y líneas (por cada lado), en `map.layerHalo` y opaco: es parte del contraste.
  bubbleStrokeWidth: 1,
  haloWidth: 1.5,
  // Provincias: siempre más finas que `mapType.countryBorderWidth`.
  provinceBorderWidth: [[4, 0.4], [6, 0.7], [10, 1.1]],
  // Fronteras 1:10m: color y grosor de la línea de países (`countryBorder`, `countryLineWidth`); las `disputed`, a trazos.
  disputedDash: [3, 2],
  // Intensidad de la luz de la extrusión (D84): con más, las caras dejan de parecerse al color de la leyenda.
  extrusionLight: 0.2,
} as const

/** Duraciones con `prefers-reduced-motion: reduce` (SPEC: transiciones cortas); sustituyen a `shared.motion`. */
export const reducedMotion = { fast: '0ms', base: '100ms', camera: '300ms' } as const

/**
 * Valores por tema. `color` es interfaz, `map` es mapa base, globo y capa de países.
 * Paleta de datos: secuencial y divergente en `DATA_SCALES`; aquí la categórica Okabe-Ito sin el negro.
 * El «sin dato» es un rayado neutro (`noDataStripe` sobre `noDataBg`); la raya da ≥ 2:1 con el océano y con el fondo.
 * Algunos colores de datos (amarillo Okabe-Ito y extremos de viridis) no llegan a 3:1 con `land`: todo país
 * relleno con dato lleva el contorno `countryBorder`, que sí da ≥ 3:1 sobre `land` (WCAG 1.4.11).
 */
export const themes = {
  dark: {
    color: {
      bg: '#020307',
      panelBg: 'rgba(10, 14, 24, 0.85)',
      panelBorder: 'rgba(255, 255, 255, 0.08)',
      // Contorno de controles (campo, conmutadores): ≥ 3:1 sobre el panel (WCAG 1.4.11); panelBorder solo separa.
      controlBorder: '#7b8494',
      text: '#e8ecf3',
      textMuted: '#a3acbb',
      accent: '#7cc4ff',
      accentText: '#05070d',
      // Conmutador activo: tinte del acento en vez de relleno sólido; el texto da ≥ 4,5:1 sobre el tinte.
      controlActiveBg: 'rgba(124, 196, 255, 0.16)',
      controlActiveText: '#a8d8ff',
      // Control desactivado: texto e icono ≈ 3,3:1 sobre el panel, más apagado que textMuted pero aún legible
      // (WCAG lo exime; con opacity 0.5 el claro bajaba a 2,3:1). Sustituye a la opacidad.
      controlDisabledText: '#5d6573',
      // Velo tras un diálogo modal (::backdrop): oscurece el mapa sin ocultarlo y separa el diálogo del fondo.
      scrim: 'rgba(2, 3, 7, 0.7)',
      focus: '#ffd166',
      danger: '#ff8a80',
      // Leyenda: contorno de la barra de color (≥ 3:1 con el panel, separa los extremos de la escala del fondo).
      legendBorder: '#7b8494',
      // Tabla del indicador: filas alternas tintadas sobre el panel; el separador solo ordena (decorativo).
      tableRowBg: 'transparent',
      tableRowAltBg: 'rgba(255, 255, 255, 0.04)',
      tableRowHoverBg: 'rgba(124, 196, 255, 0.10)',
      tableDivider: 'rgba(255, 255, 255, 0.08)',
      tableText: '#e8ecf3',
      tableTextMuted: '#a3acbb',
    },
    shadow: { panel: '0 4px 24px rgba(0, 0, 0, 0.35)' },
    blur: { panel: '18px' },
    map: {
      // «Silueta» (D40): países del mismo negro que el espacio sobre un océano azul noche; luminosidad
      // espacio = tierra < océano < fronteras < etiquetas.
      ocean: '#0c1b33',
      land: '#020307',
      border: '#3a4e6b',
      label: '#b0bfd3',
      labelMinor: '#8b9db6',
      labelWater: '#7896bf',
      labelHalo: '#020307',
      countryBorder: 'rgba(176, 191, 211, 0.50)',
      // Provincias: la línea de países con la mitad de opacidad.
      provinceBorder: 'rgba(176, 191, 211, 0.25)',
      // Capas superpuestas: halo de puntos y líneas y borde de las burbujas (colores en `LAYER_COLORS`).
      layerHalo: '#020307',
      // Burbujas en neutro, para no confundirse con viridis ni con los puntos; la opacidad es solo del relleno, no del borde.
      bubbleFill: '#ffffff',
      bubbleOpacity: 0.8,
      countryHover: '#e8ecf3',
      // Selección (DIS-8): línea ámbar sobre un halo oscuro. Ningún color solo llega a 3:1 con la tierra negra, el violeta
      // y el amarillo de viridis a la vez; con el par, la línea o el halo dan ≥ 3:1 contra cada fondo y entre sí 14:1.
      countrySelected: '#ffd166',
      countrySelectedHalo: '#020307',
      // Elegido en 3D, sin contorno: color liso fuera de viridis, separado de toda la escala también con daltonismo.
      countrySelected3d: '#ffffff',
      noDataBg: '#0b0f18',
      noDataStripe: '#4a5261',
      sky: '#020307',
      horizon: '#4f7fc4',
      fog: '#020307',
      stars: '#dfe8ff',
      starsOpacity: 0.35,
      atmosphere: 0.8,
    },
    data: {
      categorical: ['#e69f00', '#56b4e9', '#009e73', '#f0e442', '#0072b2', '#d55e00', '#cc79a7'],
    },
    // Series de las gráficas de la ficha: país azul continuo, mediana regional naranja punteada y mundial gris discontinua
    // (azul/naranja de Okabe-Ito, separables con cualquier daltonismo; el gris se separa por luminosidad y trazo). ≥ 3:1 con el panel.
    chart: { country: '#7cc4ff', regionMedian: '#e69f00', worldMedian: '#a3acbb' },
  },
  light: {
    color: {
      bg: '#e2dccf',
      panelBg: '#fffdf8',
      panelBorder: '#e3ddd0',
      controlBorder: '#8a8478',
      text: '#1d1b17',
      textMuted: '#5c574d',
      accent: '#1f5f99',
      accentText: '#ffffff',
      controlActiveBg: 'rgba(31, 95, 153, 0.12)',
      controlActiveText: '#1f5f99',
      controlDisabledText: '#8f897d',
      scrim: 'rgba(29, 27, 23, 0.45)',
      focus: '#b35900',
      danger: '#b3261e',
      legendBorder: '#8a8478',
      tableRowBg: 'transparent',
      tableRowAltBg: 'rgba(29, 27, 23, 0.035)',
      tableRowHoverBg: 'rgba(31, 95, 153, 0.08)',
      tableDivider: '#e3ddd0',
      tableText: '#1d1b17',
      tableTextMuted: '#5c574d',
    },
    shadow: { panel: '0 2px 12px rgba(29, 27, 23, 0.12)' },
    blur: { panel: '0px' },
    map: {
      // «Editorial» (D40): papel marfil sobre un océano gris azulado algo más hondo, que recorta las costas.
      ocean: '#cbd8e3',
      land: '#f7f3ea',
      border: '#b9b2a3',
      label: '#3d3a34',
      labelMinor: '#5f5a50',
      labelWater: '#3f5670',
      labelHalo: 'rgba(247, 243, 234, 0.85)',
      countryBorder: 'rgba(29, 27, 23, 0.55)',
      // Provincias: la línea de países con la mitad de opacidad.
      provinceBorder: 'rgba(29, 27, 23, 0.27)',
      // Capas superpuestas: halo de puntos y líneas y borde de las burbujas (colores en `LAYER_COLORS`).
      layerHalo: '#fffdf8',
      // Burbujas en neutro, para no confundirse con viridis ni con los puntos; la opacidad es solo del relleno, no del borde.
      bubbleFill: '#242d40',
      bubbleOpacity: 0.8,
      countryHover: '#1d1b17',
      // Mismo par que en oscuro: aquí el halo es el que recorta sobre el papel y el océano, y la línea sobre los violetas.
      countrySelected: '#ffd166',
      countrySelectedHalo: '#1d1b17',
      // Elegido en 3D, sin contorno: color liso fuera de viridis, separado de toda la escala también con daltonismo.
      countrySelected3d: '#1d1b17',
      noDataBg: '#ece7dc',
      noDataStripe: '#958e80',
      sky: '#e2dccf',
      // Más azul y hondo que el fondo, para recortar el borde del globo donde la tierra marfil lo toca.
      horizon: '#8fa9c2',
      fog: '#e2dccf',
      stars: '#ffffff',
      starsOpacity: 0,
      atmosphere: 0.6,
    },
    data: {
      categorical: ['#e69f00', '#56b4e9', '#009e73', '#f0e442', '#0072b2', '#d55e00', '#cc79a7'],
    },
    chart: { country: '#0072b2', regionMedian: '#c25400', worldMedian: '#6b665c' },
  },
} as const

export type ThemeTokens = (typeof themes)[ThemeName]

/** Color de una capa por su `style.color`; si el token no existe, el neutro de las burbujas, que se ve sobre cualquier fondo. */
export function layerColor(theme: ThemeName, name: string): string {
  return (LAYER_COLORS[theme] as Record<string, string | undefined>)[name] ?? themes[theme].map.bubbleFill
}

/** Aplana un objeto a pares `--a-b-c: valor` (camelCase a kebab-case). Los arrays se omiten. */
export function cssVars(obj: object, prefix = '-'): string[] {
  return Object.entries(obj).flatMap(([k, v]) => {
    const name = `${prefix}-${k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}`
    if (Array.isArray(v)) return []
    return v !== null && typeof v === 'object' ? cssVars(v, name) : [`${name}: ${v};`]
  })
}

/** CSS completo: comunes en `:root` y por tema en `[data-theme]`; sin atributo rige el oscuro (predeterminado). */
export function themeCss(): string {
  const block = (sel: string, vars: string[]) => `${sel} {\n  ${vars.join('\n  ')}\n}`
  return [
    block(':root', cssVars(shared)),
    block(':root, [data-theme="dark"]', ['color-scheme: dark;', ...cssVars(themes.dark)]),
    block('[data-theme="light"]', ['color-scheme: light;', ...cssVars(themes.light)]),
    `@media (prefers-reduced-motion: reduce) {\n${block(':root', cssVars({ motion: reducedMotion }))}\n}`,
    block('body', [
      'margin: 0;',
      'background: var(--color-bg);',
      'color: var(--color-text);',
      'font: var(--font-weight-regular) var(--font-size-md) / var(--font-line-base) var(--font-sans);',
    ]),
  ].join('\n')
}
