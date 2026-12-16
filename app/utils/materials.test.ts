import { expect, test } from 'bun:test'
import { MATERIALS, SOURCES, lightField, materialMask } from './materials'

const marks = (mask: Uint8Array) => mask.map(v => Number(v > 0))

test('the density endpoints leave only paper or ink in every sample, even for a partial tile', () => {
  for (const source of SOURCES) {
    for (const density of [0, 1]) {
      const light = lightField(13, 5, source, density)
      for (const { patterns } of MATERIALS) {
        for (const pattern of patterns) expect(marks(materialMask(pattern, light, 13))).toEqual(new Uint8Array(65).fill(density))
      }
    }
  }
})

test('ordered grids reveal the same sites as coverage rises; noise stays put on resize', () => {
  const field = lightField(8, 8, 'Solid', 0.25)
  const quarter = marks(materialMask('Bayer 8×8', field, 8))
  expect(quarter.filter(Boolean)).toHaveLength(16)
  const half = marks(materialMask('Bayer 8×8', field.fill(0.5), 8))
  expect(half.filter(Boolean)).toHaveLength(32)
  expect(quarter.every((v, i) => !v || half[i])).toBe(true)
  for (const pattern of ['Seeded', 'Progressive'] as const) {
    const small = marks(materialMask(pattern, field, 8))
    const wide = marks(materialMask(pattern, lightField(13, 8, 'Solid', 0.5), 13))
    expect(small.every((v, i) => v === wide[Math.floor(i / 8) * 13 + i % 8])).toBe(true)
  }
})

test('diffusion does not wrap the right edge into the next row or change the shared source', () => {
  const light = Float32Array.of(0, 0, 0.48, 0.45, 0, 0)
  for (const pattern of ['Atkinson', 'Floyd–Steinberg', 'Sierra'] as const) {
    expect(marks(materialMask(pattern, light, 3))[3]).toBe(0)
    expect(marks(materialMask(pattern, Float32Array.of(0.48, 0.47), 2))[1]).toBe(1)
  }
  expect(light).toEqual(Float32Array.of(0, 0, 0.48, 0.45, 0, 0))
})

test('blue noise separates sparse marks more than uncorrelated white noise', () => {
  const light = lightField(48, 48, 'Solid', 0.2)
  function adjacent(pattern: 'Progressive' | 'Seeded') {
    const bits = marks(materialMask(pattern, light, 48))
    expect(bits.filter(Boolean).length).toBeGreaterThan(400)
    return bits.reduce((n, v, i) => n + (i % 48 && v ? bits[i - 1]! : 0), 0)
  }
  expect(adjacent('Progressive')).toBeLessThan(adjacent('Seeded') / 2)
})
