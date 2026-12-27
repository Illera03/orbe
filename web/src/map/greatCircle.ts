const RAD = Math.PI / 180

/**
 * Arco de círculo máximo entre dos puntos [lon, lat], como [lon, lat].
 * `bow` lo aparta a la derecha del sentido de la marcha, en su centro, esa fracción de su longitud.
 * Las longitudes salen continuas (pueden pasar de ±180) para que el trazo no salte en el antimeridiano.
 */
export function greatCircleArc(
  from: [number, number],
  to: [number, number],
  segments = 64,
  bow = 0,
): [number, number][] {
  const toXyz = ([lon, lat]: [number, number]) => [
    Math.cos(lat * RAD) * Math.cos(lon * RAD),
    Math.cos(lat * RAD) * Math.sin(lon * RAD),
    Math.sin(lat * RAD),
  ]
  const a = toXyz(from)
  const b = toXyz(to)
  const angle = Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])))
  // Perpendicular al plano del arco: cambia de lado con el sentido.
  const right = [0, 1, 2].map((k) => a[(k + 2) % 3] * b[(k + 1) % 3] - a[(k + 1) % 3] * b[(k + 2) % 3])
  const push = (bow * angle) / Math.max(Math.hypot(...right), 1e-9)
  const out: [number, number][] = []
  let prevLon = from[0]
  for (let i = 0; i <= segments; i++) {
    const t = i / segments
    // Puntos coincidentes o antípodas: sin plano único, se interpola en línea recta (sin NaN).
    const flat = Math.sin(angle) < 1e-9
    const sa = flat ? 1 - t : Math.sin((1 - t) * angle) / Math.sin(angle)
    const sb = flat ? t : Math.sin(t * angle) / Math.sin(angle)
    const [x, y, z] = [0, 1, 2].map((k) => sa * a[k] + sb * b[k] + push * Math.sin(t * Math.PI) * right[k])
    let lon = Math.atan2(y, x) / RAD
    lon += Math.round((prevLon - lon) / 360) * 360
    prevLon = lon
    const lat = Math.atan2(z, Math.hypot(x, y)) / RAD
    out.push([lon, lat])
  }
  return out
}
