// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import { contextDots, contextParts } from './sidebar'

describe('context grid', () => {
  test('one dot per percent, shared among parts by size, each part together', () => {
    const dots = contextDots([{ tokens: 30_000 }, { tokens: 10_000 }, { tokens: 1_000 }], 100_000)
    expect(dots.length).toBe(100)
    expect(dots.filter(d => d.filled).length).toBe(41)
    expect([0, 1, 2].map(p => dots.filter(d => d.part === p).length)).toEqual([30, 10, 1])
    expect(dots.slice(0, 30).every(d => d.part === 0)).toBe(true)
    expect(contextDots([], 0).some(d => d.filled)).toBe(false)
    // Leftover dots go to the largest remainders: 1/3 each of 50 dots is 16.67.
    expect([0, 1, 2].map(p => contextDots([{ tokens: 1 }, { tokens: 1 }, { tokens: 1 }], 6).filter(d => d.part === p).length)).toEqual([17, 17, 16])
  })

  test('parts are the non-empty categories; the auto-compact buffer is room, not content', () => {
    expect(contextParts({ contextWindow: 10, usedTokens: 3, freeTokens: 7, autoCompactBufferTokens: 2, categories: [{ label: 'Messages', tokens: 1 }, { label: 'Tools', tokens: 0 }] }))
      .toEqual([{ label: 'Messages', tokens: 1 }])
  })
})
