/** Ciudad ya proyectada, con el ancho de su nombre en px. */
export interface LabelCity {
  x: number
  y: number
  width: number
  capital?: boolean
}

/** Principio y centro vertical del texto. */
export interface Label {
  x: number
  y: number
}

type Box = [left: number, top: number, right: number, bottom: number]

/** Alto de una línea y hueco entre la ciudad y su nombre, en px. */
const LINE = 14
const GAP = 7
/** Media caja del símbolo de una ciudad. */
const DOT = 4

const overlaps = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
const clamp = (v: number, max: number) => Math.max(0, Math.min(v, max))

/**
 * Coloca el nombre de cada ciudad en el primer lado donde quepa sin salirse ni pisar otra. `cities` va por
 * importancia (capitales y luego población): la que no cabe es `null` y no se dibuja; las capitales siempre salen.
 */
export function placeLabels(cities: LabelCity[], frame: { width: number; height: number }): (Label | null)[] {
  const dots = cities.map(({ x, y }): Box => [x - DOT, y - DOT, x + DOT, y + DOT])
  const taken: Box[] = []
  return cities.map(({ x, y, width, capital }, i) => {
    const box = (l: Label): Box => [l.x, l.y - LINE / 2, l.x + width, l.y + LINE / 2]
    const inside = ([left, top, right, bottom]: Box) => left >= 0 && top >= 0 && right <= frame.width && bottom <= frame.height
    const free = (b: Box) => !taken.some((other) => overlaps(b, other))
    const [right, left, middle] = [x + GAP, x - GAP - width, x - width / 2]
    const [above, below] = [y - LINE / 2 - GAP, y + LINE / 2 + GAP]
    const sides: Label[] = [
      { x: right, y },
      { x: left, y },
      { x: middle, y: above },
      { x: middle, y: below },
      // Diagonales y, por último, encima o debajo con el texto corrido hacia un lado.
      ...[x + DOT, x - DOT - width].flatMap((v) => [{ x: v, y: y - LINE / 2 - 2 }, { x: v, y: y + LINE / 2 + 2 }]),
      ...[0.25, 0.75, 0.05, 0.95].flatMap((part) => [{ x: x - width * part, y: above }, { x: x - width * part, y: below }]),
    ]
    // Pegada al borde: solo para las capitales, que no se pueden quitar.
    const forced = [above, below].map((v) => ({ x: clamp(middle, frame.width - width), y: clamp(v - LINE / 2, frame.height - LINE) + LINE / 2 }))
    const fits = capital || free(dots[i]) ? [...sides, ...(capital ? forced : [])].filter((l) => inside(box(l)) && free(box(l))) : []
    // Mejor donde no tape el punto de otra ciudad, que se quedaría sin sitio.
    const label = fits.find((l) => !dots.some((d, j) => j !== i && overlaps(box(l), d))) ?? fits[0] ?? (capital ? forced[0] : null)
    if (label) taken.push(box(label), dots[i])
    return label
  })
}
