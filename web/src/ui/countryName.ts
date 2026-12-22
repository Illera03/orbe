import type { CountryFacts } from '../state/data'
import type { Language } from '../state/store'

export interface CountryNames {
  /** En el idioma de la interfaz: el oficial de `facts.json` si lo hay; si no, el corto de `Intl.DisplayNames`. */
  name: string
  /** En el idioma principal del país (`languages[0]`), con su etiqueta BCP 47 para el atributo `lang`. */
  local: { name: string; lang: string } | null
}

/**
 * Nombres del encabezado de la ficha. Sin nombre local si el país no tiene idioma, si el navegador no conoce ese
 * idioma (`Intl.DisplayNames` caería al suyo por defecto), si no sabe nombrar la región (devuelve el código) o si
 * coincide con el nombre ya mostrado.
 */
export function countryNames(a2: string, facts: CountryFacts | undefined, language: Language): CountryNames {
  const name = facts?.officialName?.[language] ?? new Intl.DisplayNames([language], { type: 'region' }).of(a2) ?? a2
  const lang = facts?.languages?.[0]
  let local: string | undefined
  try {
    if (lang && Intl.DisplayNames.supportedLocalesOf([lang]).length > 0) local = new Intl.DisplayNames([lang], { type: 'region' }).of(a2)
  } catch {
    // etiqueta BCP 47 mal formada en los datos: sin nombre local
  }
  return { name, local: lang && local && local !== a2 && local !== name ? { name: local, lang } : null }
}

/**
 * Nombres de idiomas o monedas. Los que el navegador no sabe nombrar (devuelve el propio código, como `zdj` en
 * español, o «nan (tradicional)» con `nan-Hant`) se omiten, salvo que no quede ninguno.
 */
export function displayNames(type: 'language' | 'currency', codes: string[], language: Language): string[] {
  const names = new Intl.DisplayNames([language], { type })
  const known = codes.flatMap((code) => {
    const [base] = code.split('-')
    return names.of(base) === base ? [] : (names.of(code) ?? [])
  })
  return known.length ? known : codes
}
