import { expect, test } from 'bun:test'
import type { SearchHit, SessionMeta } from './omp/types'
import { groupHits, matchingTitles, matchPattern, searchIndex, searchTerms } from './search'

const meta = (file: string, title: string, lastActivityMs: number, continuationOf: string | null = null): SessionMeta => ({
  file, title, lastActivityMs, continuationOf, id: file, cwd: '/app', created: '', modifiedMs: lastActivityMs, lastPrompt: null, parentSession: null,
})
const hit = (file: string, entryId: string): SearchHit => ({ file, entryId, atMs: 1, role: 'user', snippet: 'Tabs' })

test('an exact title beats newer partial matches, and pins do not distort recency', () => {
  const { threads } = searchIndex([{ ...meta('a', 'Tabs', 1), pinned: true }, meta('b', 'Tabs and layout', 3), meta('c', 'More tabs', 2)])
  expect(matchingTitles(threads, [], 2).other.map(n => n.meta.file)).toEqual(['b', 'c'])
  const { exact, other } = matchingTitles(threads, ['tabs'], 2)
  expect(exact.map(n => n.meta.file)).toEqual(['a'])
  expect(other.map(n => n.meta.file)).toEqual(['b'])
})

test('copied messages collapse into one thread without conflating equal titles or reviving out-of-scope hits', () => {
  const { byFile } = searchIndex([meta('a', 'Tabs', 1), meta('copy', 'Tabs', 2, 'a'), meta('b', 'Tabs', 3)])
  const groups = groupHits(byFile, [hit('a', '1'), hit('other', '2'), hit('b', '1'), hit('copy', '1'), hit('copy', '3')])
  expect(groups.map(g => g.matches)).toEqual([[hit('copy', '1'), hit('copy', '3')], [hit('b', '1')]])
})

test('excerpt highlights preserve repeated literal punctuation, Unicode and quoted phrases', () => {
  const words = searchTerms('  [x]   "Üi polish"  C++ "untitled')
  expect(words).toEqual(['[x]', 'üi polish', 'c++', 'untitled'])
  expect('C++ [X] [x] ÜI polish'.split(matchPattern(words)!)).toEqual(['', 'C++', ' ', '[X]', ' ', '[x]', ' ', 'ÜI polish', ''])
})
