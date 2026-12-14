import { describe, expect, test } from 'bun:test'
import { ENDING_MS, LIGHTS_MAX, addLights, chunkPlace, endLights, keyLights, life, lightLevel, rowLevel, stepLights, toolSweep, typed } from './composer-life'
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

  describe('the dancing lights (plans/W61 §3.2)', () => {
    const now = 100_000
    test('a key sends a light each way from the caret; they fade and go, leaving where they stopped', () => {
      let lights = keyLights(0.5, now)
      expect(lights.map(l => Math.sign(l.v))).toEqual([1, -1])
      const mid = stepLights(lights, 0.3, now + 300)
      expect(mid.lights.map(l => l.x)).toEqual([0.605, 0.395])
      expect(lightLevel(mid.lights[0]!, now + 300)).toBeLessThan(lightLevel(lights[0]!, now + 80))
      lights = mid.lights
      const gone = stepLights(lights, 0.04, now + 700)
      expect(gone.lights).toEqual([])
      expect(gone.ended.length).toBe(2)
    })
    test('fast typing keeps the newest; one that runs off the row goes without an ember', () => {
      const many = Array.from({ length: 10 }, (_, i) => keyLights(0.5, now + i)).reduce(addLights, [])
      expect(many.length).toBe(LIGHTS_MAX)
      expect(many.at(-1)!.at).toBe(now + 9)
      expect(stepLights([{ x: 0.99, v: 1, at: now, ms: 600 }], 0.1, now + 100)).toEqual({ lights: [], ended: [] })
    })
    test('omp\'s chunks walk along the row and back, inside its ends', () => {
      const xs = Array.from({ length: 60 }, (_, n) => chunkPlace(n))
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(0.06)
      expect(Math.max(...xs)).toBeLessThanOrEqual(0.94)
      expect(chunkPlace(1)).toBeGreaterThan(chunkPlace(0))
      // Past the right end it comes back.
      expect(chunkPlace(30)).toBeLessThan(chunkPlace(20))
    })
    test('a tool sweeps the whole row once', () => {
      const s = toolSweep(now)
      expect(stepLights([s], 0.2, now + 200).lights[0]!.x).toBeCloseTo(0.48)
      expect(stepLights([s], 0.5, now + 500)).toEqual({ lights: [], ended: [] })
    })
    test('finished sends them out to both ends; failed and stopped freeze them, three if none was lit', () => {
      const lit = [{ x: 0.3, v: 0, at: now, ms: 450 }, { x: 0.8, v: 0, at: now, ms: 450 }]
      const done = endLights(lit, 'finished', now)
      expect(done.map(l => Math.sign(l.v))).toEqual([-1, 1, 1, -1])
      const failed = endLights(lit, 'failed', now)
      expect(failed.every(l => l.v === 0 && l.ms === ENDING_MS.failed)).toBe(true)
      expect(endLights([], 'stopped', now).map(l => l.x)).toEqual([0.25, 0.5, 0.75])
    })
    test('the row is lit around each light, and nowhere far from one', () => {
      const lights = [{ x: 0.5, v: 0, at: now - 100, ms: 600 }]
      expect(rowLevel(0.5, lights, now, 0.02)).toBeGreaterThan(0.5)
      expect(rowLevel(0.51, lights, now, 0.02)).toBeLessThan(rowLevel(0.5, lights, now, 0.02))
      expect(rowLevel(0.6, lights, now, 0.02)).toBe(0)
    })
  })

  test('with pointer play it leans towards a pointer nearby', () => {
    const l = life(at({ pointer: { x: 0.1, near: 1 } }))
    expect(l.x).toBeLessThan(0.3)
    expect(l.resting).toBe(false)
    expect(life(at({ pointer: { x: 0.1, near: 0 } }))).toMatchObject({ x: 0.5, resting: true })
  })
})
