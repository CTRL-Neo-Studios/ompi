import { describe, expect, test } from 'bun:test'
import { FRAMES, RING, dotFrame, dotGlyphCss, frameSvg } from './dots'

describe('the dot glyph', () => {
  test('eight distinct frames: one head moving clockwise one cell a step, with a two-dot tail', () => {
    const frames = Array.from({ length: FRAMES }, (_, n) => dotFrame(n))
    expect(new Set(frames.map(f => f.join())).size).toBe(8)
    frames.forEach((f, n) => {
      expect(f.filter(o => o === 1)).toHaveLength(1)
      expect(f.indexOf(1)).toBe(RING[n]!)
      expect(f[RING[(n + 7) % 8]!]).toBeGreaterThan(f[RING[(n + 6) % 8]!]!)
      // The centre never lights.
      expect(f[4]).toBeLessThan(0.2)
    })
    expect(dotFrame(8)).toEqual(dotFrame(0))
    expect(dotFrame(-1)).toEqual(dotFrame(7))
  })

  test('frames become SVG masks and eight keyframes', () => {
    expect(frameSvg(0)).toStartWith('url("data:image/svg+xml,')
    expect(decodeURIComponent(frameSvg(0)).match(/<circle/g)).toHaveLength(9)
    const css = dotGlyphCss()
    expect(css.match(/mask-image:/g)).toHaveLength(16)
    expect(css).toStartWith('@keyframes ompi-dots{0.0%{')
  })
})
