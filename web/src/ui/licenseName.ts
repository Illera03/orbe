import type { TFunction } from 'i18next'
import type { IndicatorMeta } from '../state/data'

/** Ids propios: SPDX no tiene uno para el dominio público ni para los términos de una fuente. */
const LICENSE_NAMES = { PD: 'source.publicDomain', 'US-PD': 'source.usPublicDomain', 'GVP-terms': 'source.gvpTerms' } as const

export const licenseName = ({ id }: Pick<IndicatorMeta['license'], 'id'>, t: TFunction) =>
  id in LICENSE_NAMES
    ? t(LICENSE_NAMES[id as keyof typeof LICENSE_NAMES])
    : // Como lo escribe Creative Commons y las atribuciones: CC-BY-NC-SA-3.0-IGO → CC BY-NC-SA 3.0 IGO.
      id.startsWith('CC') ? id.replace(/^CC-/, 'CC ').replace(/-(?=\d|IGO)/g, ' ') : id
