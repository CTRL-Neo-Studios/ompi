import { describe, expect, test } from 'bun:test'
import { findMatches, firstFrom, occurrences, promptNear, stepMatch } from './find'
import type { Item } from './omp/transcript'

const items = [
  { kind: 'user', entryId: 'u1', text: 'Fix the Cache' },
  { kind: 'assistant', entryId: 'a1', parts: [{ kind: 'thinking', text: 'cache cache' }, { kind: 'text', text: 'The cache, and a cache.' }] },
  { kind: 'event', entryId: 'e1', text: 'cachecache' },
  { kind: 'user', entryId: 'u2', text: 'thanks' },
] as unknown as Item[]

describe('find', () => {
  test('matches ignore case and thoughts, in order', () => {
    expect(occurrences('aAaA', 'aa')).toEqual([0, 2])
    expect(occurrences('abc', '')).toEqual([])
    expect(findMatches(items, 'CACHE')).toEqual([
      { entryId: 'u1', at: 0, nth: 0 },
      { entryId: 'a1', at: 1, nth: 0 },
      { entryId: 'a1', at: 1, nth: 1 },
      { entryId: 'e1', at: 2, nth: 0 },
      { entryId: 'e1', at: 2, nth: 1 },
    ])
  })

  test('steps wrap around and a search starts at the view', () => {
    expect(stepMatch(4, 5, 1)).toBe(0)
    expect(stepMatch(0, 5, -1)).toBe(4)
    const m = findMatches(items, 'cache')
    expect(firstFrom(m, 2)).toBe(3)
    expect(firstFrom(m, 3)).toBe(0)
  })

  test('prompts before and after an entry', () => {
    expect(promptNear(items, 'e1', -1)).toBe('u1')
    expect(promptNear(items, 'u2', -1)).toBe('u1')
    expect(promptNear(items, 'u1', -1)).toBeUndefined()
    expect(promptNear(items, 'a1', 1)).toBe('u2')
    expect(promptNear(items, 'u2', 1)).toBeUndefined()
    expect(promptNear(items, undefined, -1)).toBe('u2')
  })
})
