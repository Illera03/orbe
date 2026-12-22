import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextSpeed, play, startYear, type Speed } from '../src/ui/playback'

describe('reproducción del año', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function run(speed: Speed, from: number, last = 2005) {
    let year = from
    const onEnd = vi.fn()
    const stop = play({ speed, last, getYear: () => year, setYear: (y) => (year = y), onEnd })
    return { year: () => year, onEnd, stop }
  }

  it.each([
    [0.5, 2000],
    [1, 1000],
    [2, 500],
  ] as const)('a %s× avanza un año cada %i ms', (speed, ms) => {
    const r = run(speed, 2000)
    vi.advanceTimersByTime(ms - 1)
    expect(r.year()).toBe(2000)
    vi.advanceTimersByTime(1)
    expect(r.year()).toBe(2001)
    vi.advanceTimersByTime(ms * 2)
    expect(r.year()).toBe(2003)
    r.stop()
  })

  it('llama a onEnd al llegar al último año', () => {
    const r = run(1, 2003)
    vi.advanceTimersByTime(2000)
    expect(r.year()).toBe(2005)
    expect(r.onEnd).toHaveBeenCalledOnce()
    r.stop()
  })

  it('stop limpia el temporizador', () => {
    const r = run(1, 2000)
    r.stop()
    vi.advanceTimersByTime(5000)
    expect(r.year()).toBe(2000)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('desde el último año vuelve al primero', () => {
    expect(startYear(2023, [1960, 2023])).toBe(1960)
    expect(startYear(2000, [1960, 2023])).toBe(2000)
  })

  it('la velocidad pasa en ciclo por 0,5×, 1× y 2×', () => {
    expect([nextSpeed(0.5), nextSpeed(1), nextSpeed(2)]).toEqual([1, 2, 0.5])
  })
})
