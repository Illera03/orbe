import { describe, expect, it } from 'vitest'
import { panCenter } from '../src/map/moves'

describe('panCenter', () => {
  // A zoom 0 el mundo mide 512 px: 128 px son 90° en el ecuador.
  it('desplaza la vista hacia donde apunta cada flecha', () => {
    expect(panCenter([10, 0], 0, 0, 64, 0, false)).toEqual([55, 0])
    expect(panCenter([10, 0], 0, 0, 0, 64, false)).toEqual([10, 45])
  })

  it('cuenta con el mapa girado: con el este arriba, subir va al este', () => {
    const [lng, lat] = panCenter([0, 0], 0, 90, 0, 64, false)
    expect(lng).toBeCloseTo(45)
    expect(lat).toBeCloseTo(0)
  })

  it('en plano, ir y volver deja la vista donde estaba', () => {
    const [lng, lat] = panCenter([10, 20], 3, 0, 0, 267, true)
    expect(lat).toBeGreaterThan(35)
    expect(panCenter([lng, lat], 3, 0, 0, -267, true)[1]).toBeCloseTo(20)
  })

  it('no pasa del polo ni da la vuelta al mundo', () => {
    expect(panCenter([0, 80], 0, 0, 0, 200, false)[1]).toBe(85)
    expect(panCenter([0, 80], 0, 0, 512, 0, false)[0]).toBe(90)
  })
})
