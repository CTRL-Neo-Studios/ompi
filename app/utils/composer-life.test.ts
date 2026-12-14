import { describe, expect, test } from 'bun:test'
import { ENDING_MS, SEND_MS, chunkPlace, easeHeight, life, rowError, rowTarget, typed } from './composer-life'
import type { LifeInput, RowInput } from './composer-life'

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

  describe('the dancing lights as a spectrum (plans/W62 §3.3)', () => {
    const now = 100_000
    const row = (o: Partial<RowInput> = {}): RowInput => ({ now, focused: false, typedAt: 0, typing: 0, running: false, chunks: 0, chunkAt: 0, toolAt: 0, sentAt: 0, ...o })
    const along = (i: RowInput) => Array.from({ length: 101 }, (_, k) => rowTarget(k / 100, i))
    test('at rest it never stops: low, and moving along the row over time', () => {
      const a = along(row())
      const b = along(row({ now: now + 700 }))
      expect(Math.max(...a)).toBeLessThan(0.35)
      expect(Math.min(...a)).toBeGreaterThan(0.1)
      expect(a.some((h, k) => Math.abs(h - b[k]!) > 0.02)).toBe(true)
    })
    test('typing sets the whole row dancing, highest over the caret', () => {
      const typing = row({ focused: true, caret: 0.3, typedAt: now - 50, typing: 3 })
      const hs = along(typing)
      const peak = hs.indexOf(Math.max(...hs))
      expect(Math.abs(peak - 30)).toBeLessThanOrEqual(4)
      expect(hs[30]!).toBeGreaterThan(0.8)
      // Far from the caret it still moves more than at rest.
      const far = Array.from({ length: 20 }, (_, k) => rowTarget(0.9, { ...typing, now: now + k * 30 }))
      const rest = Array.from({ length: 20 }, (_, k) => rowTarget(0.9, row({ now: now + k * 30 })))
      const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs)
      expect(spread(far)).toBeGreaterThan(spread(rest))
      // A second after the last key it is back to rest.
      expect(rowTarget(0.3, { ...typing, now: now + 2000 })).toBeLessThan(0.35)
    })
    test('typing a follow-up near either edge keeps one rounded peak above the streaming reply', () => {
      for (const caret of [0.03, 0.97]) {
        const hs = along(row({ focused: true, caret, typedAt: now, typing: 3, running: true, chunks: 11, chunkAt: now }))
        expect(hs.indexOf(Math.max(...hs))).toBe(Math.round(caret * 100))
        expect(Math.max(...hs)).toBeLessThan(1)
        expect(hs.every((h, k) => h > rowTarget(k / 100, row()))).toBe(true)
      }
    })
    test('omp\'s chunks lift where its reply has walked to; its chunks walk back and forth', () => {
      const hs = along(row({ running: true, chunks: 4, chunkAt: now - 20 }))
      expect(Math.abs(hs.indexOf(Math.max(...hs)) - Math.round(chunkPlace(4) * 100))).toBeLessThanOrEqual(5)
      expect(chunkPlace(30)).toBeLessThan(chunkPlace(20))
    })
    test('a send ripples from the send button at the right towards the left', () => {
      const peak = (t: number) => {
        const hs = along(row({ sentAt: now - t * SEND_MS }))
        return hs.indexOf(Math.max(...hs))
      }
      expect(peak(0.1)).toBeGreaterThan(80)
      expect(peak(0.5)).toBeLessThan(peak(0.1))
      expect(peak(0.8)).toBeLessThan(peak(0.5))
    })
    test('finished runs two fronts out from the middle; failed sinks into the error colour', () => {
      const fin = along(row({ ending: { kind: 'finished', at: now - 0.5 * ENDING_MS.finished } }))
      expect(fin[22]! > 0.6 && fin[78]! > 0.6).toBe(true)
      const failed = row({ ending: { kind: 'failed', at: now - 0.9 * ENDING_MS.failed } })
      expect(Math.max(...along(failed))).toBeLessThan(0.05)
      expect(rowError(failed)).toBe(1)
      expect(rowError(row())).toBe(0)
    })
    test('a light comes in and goes out smoothly: no jump in one frame either way', () => {
      expect(easeHeight(0, 1, 1 / 60)).toBeLessThan(0.3)
      expect(easeHeight(1, 0, 1 / 60)).toBeGreaterThan(0.85)
      let h = 0
      for (let k = 0; k < 18; k++) h = easeHeight(h, 1, 1 / 60)
      expect(h).toBeGreaterThan(0.95)
    })
  })

  test('with pointer play it leans towards a pointer nearby', () => {
    const l = life(at({ pointer: { x: 0.1, near: 1 } }))
    expect(l.x).toBeLessThan(0.3)
    expect(l.resting).toBe(false)
    expect(life(at({ pointer: { x: 0.1, near: 0 } }))).toMatchObject({ x: 0.5, resting: true })
  })
})
