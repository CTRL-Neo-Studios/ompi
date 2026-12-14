import { describe, expect, test } from 'bun:test'
import { ENDING_MS, life, typed } from './composer-life'
import type { LifeInput } from './composer-life'

const at = (o: Partial<LifeInput> = {}): LifeInput => ({ now: 100_000, focused: false, typedAt: 0, typing: 0, running: false, ...o })

describe('the living composer (plans/W59 §3.2)', () => {
  test('idle, it rests in the middle, dimmer than any other state', () => {
    const l = life(at())
    expect(l).toMatchObject({ x: 0.5, resting: true, steady: true, error: 0 })
    // At the caret, still: steady, so nothing is drawn for it, but not breathing.
    expect(life(at({ focused: true, caret: 0.3 }))).toMatchObject({ resting: false, steady: true })
    expect(l.glow).toBeLessThan(life(at({ focused: true, caret: 0.5 })).glow)
  })

  test('it sits at the caret, and spreads over a selection', () => {
    expect(life(at({ focused: true, caret: 0.2 }))).toMatchObject({ x: 0.2, resting: false })
    const sel = life(at({ focused: true, caret: 0.6, selection: { from: 0.4, to: 0.8, lines: false } }))
    expect(sel.x).toBeCloseTo(0.6)
    expect(sel.spread).toBeCloseTo(0.24)
    expect(life(at({ focused: true, selection: { from: 0.1, to: 0.3, lines: true } }))).toMatchObject({ spread: 0.5, wide: 1 })
  })

  test('a key kicks it, fast typing adds up to a ceiling, and the kick is gone in about a second', () => {
    const now = 100_000
    const one = life(at({ focused: true, caret: 0.5, typedAt: now, typing: typed(0, 0, now) }))
    const many = life(at({ focused: true, caret: 0.5, typedAt: now, typing: [1, 2, 3, 4, 5, 6].reduce(n => typed(n, now, now), 0) }))
    expect(many.glow).toBeGreaterThan(one.glow)
    expect(typed(99, now, now)).toBe(3)
    const later = life(at({ now: now + 1500, focused: true, caret: 0.5, typedAt: now, typing: 3 }))
    expect(later.glow).toBeCloseTo(1.05, 1)
  })

  test('while omp runs it wanders by itself, unless a follow-up is being typed', () => {
    const xs = [0, 2000, 4500, 7000].map(dt => life(at({ now: 100_000 + dt, running: true })).x)
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.3)
    const typing = life(at({ now: 101_000, running: true, focused: true, caret: 0.9, typedAt: 100_500, typing: 1 }))
    expect(typing.x).toBe(0.9)
    expect(life(at({ running: true })).resting).toBe(false)
  })

  test('each ending is one gesture, then rest again', () => {
    const end = (kind: 'finished' | 'failed' | 'stopped', t: number) => life(at({ now: 100_000 + t * ENDING_MS[kind], ending: { kind, at: 100_000 } }))
    // Finished swells to the whole width.
    expect(end('finished', 0.5)).toMatchObject({ spread: 0.5, wide: 1 })
    expect(end('finished', 0.5).glow).toBeGreaterThan(end('finished', 0).glow)
    // Failed dims and takes the error colour.
    expect(end('failed', 0.5).error).toBeCloseTo(1)
    expect(end('failed', 0.5).glow).toBeLessThan(0.5)
    // Stopped is cut off at once and comes back slowly.
    expect(end('stopped', 0.05).glow).toBeLessThan(0.01)
    expect(end('stopped', 0.5).glow).toBeLessThan(end('stopped', 0.9).glow)
    for (const kind of ['finished', 'failed', 'stopped'] as const) expect(end(kind, 1.01)).toMatchObject({ resting: true, error: 0, glow: 0.9 })
  })

  test('with pointer play it leans towards a pointer nearby', () => {
    const l = life(at({ pointer: { x: 0.1, near: 1 } }))
    expect(l.x).toBeLessThan(0.3)
    expect(l.resting).toBe(false)
    expect(life(at({ pointer: { x: 0.1, near: 0 } }))).toMatchObject({ x: 0.5, resting: true })
  })
})
