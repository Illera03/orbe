import { describe, expect, it } from 'vitest'
import { rankFeatures } from '../src/ui/visibleFeatures'
import type { Layer, LayerField } from '../src/state/data'

const field = (f: Partial<LayerField>) => ({ label: { es: '', en: '' }, format: 'number', ...f }) as LayerField
const layer = (kind: Layer['kind']) => ({
  kind,
  fields: [field({ property: { es: 'n', en: 'n_en' }, format: 'text', title: true }), field({ property: 'v' })],
  style: { color: 'x', size: { property: 'v', domain: [0, 9] as [number, number], range: [1, 2] as [number, number] } },
})
const p = (n: string | null, v: number | null) => ({ n, v })

describe('rankFeatures', () => {
  it('de los tramos de un río queda el de mayor importancia; a igualdad, por nombre; sin nombre, fuera', () => {
    expect(rankFeatures(layer('lines'), [p('Tajo', 5), p('Nilo', 8), p('Ebro', 5), p('Nilo', 9), p(null, 9)], 'es')).toEqual([p('Nilo', 9), p('Ebro', 5), p('Tajo', 5)])
  })
  it('las ciudades que se llaman igual se conservan, sin las copias de otra tesela; sin valor, al final', () => {
    expect(rankFeatures(layer('points'), [p('Rota', null), p('Santiago', 3), p('Santiago', 7), p('Santiago', 7)], 'es')).toEqual([p('Santiago', 7), p('Santiago', 3), p('Rota', null)])
  })
})
