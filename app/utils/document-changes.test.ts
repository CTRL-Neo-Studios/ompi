// bun test app/utils/document-changes.test.ts
import { describe, expect, test } from 'bun:test'
import { changedLines, wordCount } from './document-changes'

describe('what omp changed in a document', () => {
  const prev = '# Fruit\n\n- apples\n- pears\n- plums\n'
  test('a changed word marks its line; the rest stay unmarked', () => {
    expect(changedLines(prev, '# Fruit\n\n- green apples\n- pears\n- plums\n')).toEqual([3])
  })
  test('added lines are marked, not the line before them', () => {
    expect(changedLines(prev, '# Fruit\n\n- apples\n- pears\n- plums\n- figs\n- kiwis\n')).toEqual([6, 7])
    expect(changedLines(prev, '# Fruit\n\n- apples\n- quince\n- pears\n- plums\n')).toEqual([4])
  })
  test('a deleted line marks where it was', () => {
    expect(changedLines(prev, '# Fruit\n\n- apples\n- plums\n')).toEqual([4])
  })
  test('changes far apart mark only their own lines', () => {
    expect(changedLines(prev, '# Fruits\n\n- apples\n- pears\n- damsons\n')).toEqual([1, 5])
    expect(changedLines(prev, prev)).toEqual([])
  })
})

test('words count as a reader counts them', () => {
  expect(wordCount('# Fruit\n\n- green apples, **don’t** mix well-known `code` 42')).toBe(8)
  expect(wordCount('')).toBe(0)
})
