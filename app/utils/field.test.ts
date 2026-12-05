import { describe, expect, test } from 'bun:test'
import { BANDS, advance, fbm, glowField, hash, noise, palette, patch, rgbToHsl, smooth, tint, wave } from './field'

describe('the field', () => {
  test('noise is deterministic, bounded and continuous', () => {
    expect(hash(3, 4)).toBe(hash(3, 4))
    for (let i = 0; i < 200; i++) {
      const x = i * 0.37
      const y = i * 0.53
      for (const v of [noise(x, y), fbm(x, y), wave(x * 40, y * 40, i * 0.01)]) {
        expect(v).toBeGreaterThanOrEqual(0)
        expect(v).toBeLessThanOrEqual(1)
      }
    }
    expect(Math.abs(noise(1.5, 2.5) - noise(1.5001, 2.5))).toBeLessThan(0.01)
    expect([smooth(0, 1, -1), smooth(0, 1, 0.5), smooth(0, 1, 2)]).toEqual([0, 0.5, 1])
  })

  test('energy eases toward busy and the clock runs about five times faster at full energy', () => {
    let m = { energy: 0, clock: 0 }
    for (let i = 0; i < 100; i++) m = advance(m, true, 0.04)
    expect(m.energy).toBeGreaterThan(0.99)
    const busy = advance(m, true, 1).clock - m.clock
    const idle = advance({ energy: 0, clock: 0 }, false, 1).clock
    expect(busy / idle).toBeCloseTo(0.062 / 0.012, 1)
    // Back to rest faster than it rose.
    let down = m
    for (let i = 0; i < 25; i++) down = advance(down, false, 0.04)
    expect(down.energy).toBeLessThan(0.01)
  })

  test('the palette runs dark to the accent in dark mode and light to the accent in light mode', () => {
    expect(rgbToHsl([255, 106, 51])[0]).toBeCloseTo(16, 0)
    const dark = palette([255, 106, 51], true)
    const light = palette([255, 106, 51], false)
    expect([dark.length, light.length]).toEqual([BANDS + 1, BANDS + 1])
    const lightness = (c: string) => Number(/ ([\d.]+)% \//.exec(c)![1])
    expect(lightness(dark[0]!)).toBeLessThan(lightness(dark[BANDS]!))
    expect(lightness(light[0]!)).toBeGreaterThan(lightness(light[BANDS]!))
    expect(tint(dark, 2)).toBe(dark[BANDS]!)
    expect(tint(dark, -1)).toBe(dark[0]!)
    // A grey accent (the black-and-white option) has no saturation to carry.
    expect(palette([128, 128, 128], true).every(c => / 0\.0% /.test(c))).toBe(true)
  })

  test('a patch stays inside its area and its ellipse, and fades toward the rim', () => {
    const hits: [number, number, number][] = []
    patch({ width: 200, height: 100 }, [100, 50, 80, 40], 1.25, 0.4, 0, (x, y) => [x, y], (x, y, t) => hits.push([x, y, t]))
    expect(hits.length).toBeGreaterThan(20)
    expect(hits.every(([x, y]) => x > 0 && x < 200 && y > 0 && y < 100 && ((x - 100) / 80) ** 2 + ((y - 50) / 40) ** 2 < 1)).toBe(true)
    const centre = hits.filter(([x, y]) => Math.hypot(x - 100, y - 50) < 20).map(h => h[2])
    const edge = hits.filter(([x, y]) => ((x - 100) / 80) ** 2 + ((y - 50) / 40) ** 2 > 0.7).map(h => h[2])
    const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / (a.length || 1)
    expect(mean(centre)).toBeGreaterThan(mean(edge))
  })

  test('the window field lights crests only and dims behind columns of text', () => {
    const area = { width: 400, height: 300 }
    const all: number[] = []
    glowField(area, [], 0, 0, 0, [200, 280], (_x, _y, b) => all.push(b))
    expect(all.length).toBeGreaterThan(50)
    expect(all.length).toBeLessThan((400 / 8) * (300 / 8))
    expect(all.every(b => b >= 1 && b <= BANDS)).toBe(true)
    // A column dimmed fully leaves almost nothing inside it.
    const inside: number[] = []
    glowField(area, [[100, 300, -99, 999, 1]], 0, 0, 0, [200, 280], (x, _y, b) => x > 170 && x < 230 && inside.push(b))
    expect(inside.length).toBe(0)
  })
})
