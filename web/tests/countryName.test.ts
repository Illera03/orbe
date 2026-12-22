import { describe, expect, it } from 'vitest'
import { countryNames } from '../src/ui/countryName'

describe('countryNames', () => {
  it('usa el nombre oficial del idioma de la interfaz y el local en el idioma principal', () => {
    const esp = { officialName: { es: 'Reino de España', en: 'Kingdom of Spain' }, languages: ['es'] }
    expect(countryNames('ES', esp, 'es')).toEqual({ name: 'Reino de España', local: { name: 'España', lang: 'es' } })
    expect(countryNames('ES', esp, 'en')).toEqual({ name: 'Kingdom of Spain', local: { name: 'España', lang: 'es' } })
  })

  it('sin oficial en ese idioma, el corto de Intl.DisplayNames', () => {
    expect(countryNames('JP', { officialName: { es: 'Japón' }, languages: ['ja'] }, 'en')).toEqual({
      name: 'Japan',
      local: { name: '日本', lang: 'ja' },
    })
    expect(countryNames('DE', undefined, 'es')).toEqual({ name: 'Alemania', local: null })
  })

  it('sin nombre local si no hay idioma, si es desconocido o mal formado, o si repite el nombre mostrado', () => {
    expect(countryNames('TF', { languages: [] }, 'es').local).toBeNull()
    expect(countryNames('TF', {}, 'es').local).toBeNull()
    expect(countryNames('XX', { languages: ['zzz'] }, 'es').local).toBeNull()
    expect(countryNames('ES', { languages: ['not a tag'] }, 'es').local).toBeNull()
    expect(countryNames('ES', { languages: ['es'] }, 'es')).toEqual({ name: 'España', local: null })
  })
})
