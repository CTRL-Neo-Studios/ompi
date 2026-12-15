import { describe, expect, test } from 'bun:test'
import { ENDING_MS, Matrix, easeHeight, pixelHeight, rowOpacity, rowTarget, selectionPoints, typed } from './composer-life'
import type { LifeInput } from './composer-life'

const idle: LifeInput = { focused: false, typedAt: 0, typing: 0, sentAt: 0 }
const tick = (m: Matrix, input: LifeInput, frames: number) => {
  for (let i = 0; i < frames; i++) m.step(input, 720, 120, 0.05, 100_000 + 50 * i, false)
}
const spread = (m: Matrix) => Math.max(...m.blobs.map(b => b.x)) - Math.min(...m.blobs.map(b => b.x))

describe('the living composer', () => {
  test('the leader follows the caret first, ignoring a competing pointer until blur', () => {
    const m = new Matrix()
    const input = { ...idle, focused: true, caret: 0.9, caretY: 0.2, pointer: { x: 0.1, y: 0.8 } }
    tick(m, input, 5)
    expect(m.blobs[0]!.x).toBeGreaterThan(0.75)
    expect(spread(m)).toBeGreaterThan(0.3)
    tick(m, input, 40)
    expect(m.blobs.every(b => b.x > 0.84 && b.y < 0.45)).toBe(true)
    tick(m, { ...input, focused: false }, 60)
    expect(m.blobs.every(b => b.x < 0.3 && b.y > 0.5)).toBe(true)
  })

  test('the mass lingers before dispersing and keeps wandering without input', () => {
    const m = new Matrix()
    tick(m, { ...idle, focused: true, caret: 0.45 }, 60)
    tick(m, idle, 5)
    expect(spread(m)).toBeLessThan(0.1)
    tick(m, idle, 60)
    expect(spread(m)).toBeGreaterThan(0.4)
    const x = m.blobs[0]!.x
    tick(m, idle, 60)
    expect(Math.abs(m.blobs[0]!.x - x)).toBeGreaterThan(0.05)
  })

  test('sparser idle frames preserve drift and still let the leader change course first', () => {
    const regular = new Matrix()
    const sparse = new Matrix()
    tick(regular, idle, 200)
    for (let i = 0; i < 40; i++) sparse.step(idle, 720, 120, 0.25, 100_000 + 250 * i, false)
    for (const [i, b] of sparse.blobs.entries()) {
      const expected = regular.blobs[i]!
      expect(Math.abs(b.x - expected.x) * 720).toBeLessThan(6)
      expect(Math.abs(b.y - expected.y) * 120).toBeLessThan(2)
      expect(b.rx).toBeCloseTo(expected.rx, 0)
    }
    const start = sparse.blobs[0]!.x
    sparse.step({ ...idle, focused: true, caret: 0.05 }, 720, 120, 0.04, 110_000, false)
    expect(sparse.blobs[0]!.x).toBeLessThan(start)
    expect(sparse.fast).toBe(true)
  })

  test('chasing the caret stretches the leader without flooding more of the writing surface', () => {
    const still = new Matrix()
    const moving = new Matrix()
    tick(still, { ...idle, focused: true, caret: 0.5 }, 3)
    tick(moving, { ...idle, focused: true, caret: 0.95 }, 3)
    const a = still.blobs[0]!
    const b = moving.blobs[0]!
    expect(b.rx).toBeGreaterThan(a.rx)
    expect(b.ry).toBeLessThan(a.ry)
    expect(b.rx * b.ry).toBeCloseTo(a.rx * a.ry)
  })

  test('visitors follow visible selected ink across lines, not empty space or clipped paragraphs', () => {
    const box = { left: 100, top: 50, width: 720, height: 120 }
    const lines = [
      { left: 0, right: 600, top: 0, height: 20 },
      { left: 120, right: 720, top: 24, height: 20 },
      { left: 720, right: 720, top: 24, height: 20 }, // WebKit returns the newline separately.
      { left: 0, right: 720, top: 48, height: 24 },
      { left: 0, right: 300, top: 50, height: 20 },
    ]
    const selection = selectionPoints(lines, box, { top: 70, bottom: 140 }, 100, 50)!
    const m = new Matrix()
    tick(m, { ...idle, focused: true, selection, caret: 0.99 }, 60)
    const first = m.blobs.filter(b => b.y < 0.4)
    const last = m.blobs.filter(b => b.y > 0.4)
    expect(first).toHaveLength(4)
    expect(last).toHaveLength(2)
    expect(first.every(b => b.x * 720 > 120)).toBe(true)
    expect(last.every(b => b.x * 720 < 300)).toBe(true)
    expect(spread(m)).toBeGreaterThan(0.75)
    tick(m, { ...idle, focused: true, caret: 0.99 }, 60)
    expect(m.blobs.every(b => b.x > 0.93)).toBe(true)
  })

  test('fast typing adds up to a ceiling, then the kick fades', () => {
    const now = 100_000
    const m = new Matrix()
    const typing = typed(99, now, now)
    expect(typing).toBe(3)
    const input = { ...idle, focused: true, caret: 0.5, typedAt: now, typing }
    m.step(input, 720, 120, 0.05, now, false)
    expect(m.glow).toBeGreaterThan(1.2)
    m.step(input, 720, 120, 0.05, now + 2000, false)
    expect(m.glow).toBeCloseTo(1, 1)
  })

  test('each ending is one gesture, then rest again', () => {
    const end = (kind: 'finished' | 'failed' | 'stopped', t: number) => {
      const m = new Matrix()
      m.step({ ...idle, ending: { kind, at: 100_000 } }, 720, 120, 0.05, 100_000 + t * ENDING_MS[kind], false)
      return m
    }
    expect(end('finished', 0.5).glow).toBeGreaterThan(end('finished', 0).glow)
    expect(end('failed', 0.5).error).toBeCloseTo(1)
    expect(end('failed', 0.5).glow).toBeLessThan(0.5)
    expect(end('stopped', 0.05).glow).toBeLessThan(0.01)
    expect(end('stopped', 0.5).glow).toBeLessThan(end('stopped', 0.9).glow)
    for (const kind of ['finished', 'failed', 'stopped'] as const) expect(end(kind, 1.01)).toMatchObject({ error: 0, glow: 1 })
  })

  describe('the dancing lights as a spectrum (plans/W62 §3.3)', () => {
    test('a pause between keys keeps the lights on, then they fade out completely', () => {
      expect(rowOpacity(200)).toBe(1)
      expect(rowOpacity(400)).toBeGreaterThan(rowOpacity(500))
      expect(rowOpacity(500)).toBeGreaterThan(0)
      expect(rowOpacity(600)).toBe(0)
      expect(rowOpacity(60_000)).toBe(0)
    })
    test('pixel lights keep the same complete squares through small height fluctuations', () => {
      expect([0, 1, 2.8, 3.1, 4.4, 4.6, 11.9].map(pixelHeight)).toEqual([0, 0, 3, 3, 3, 6, 12])
    })
    test('the typing spectrum peaks at the caret, including at either edge', () => {
      for (const caret of [0.03, 0.3, 0.97]) {
        const hs = Array.from({ length: 101 }, (_, k) => rowTarget(k / 100, 100, 1, caret))
        expect(hs.indexOf(Math.max(...hs))).toBe(Math.round(caret * 100))
        expect(Math.max(...hs)).toBeGreaterThan(0.8)
        expect(Math.max(...hs)).toBeLessThan(1)
      }
    })
    test('a light comes in and goes out smoothly: no jump in one frame either way', () => {
      expect(easeHeight(0, 1, 1 / 60)).toBeLessThan(0.3)
      expect(easeHeight(1, 0, 1 / 60)).toBeGreaterThan(0.85)
      let h = 0
      for (let k = 0; k < 18; k++) h = easeHeight(h, 1, 1 / 60)
      expect(h).toBeGreaterThan(0.95)
    })
  })
})
