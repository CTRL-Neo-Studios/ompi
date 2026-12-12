// Find in the conversation (plans/W42-composer.md §3.10). Matches come from the entries, not the
// document: the transcript mounts only the blocks near the view.
import type { Item } from './omp/transcript'

/** One occurrence of the query: its entry, the entry's place in the items, and which occurrence
 *  it is in that entry's text. */
export interface Match { entryId: string, at: number, nth: number }

/** The text find searches in an entry: what the user and the model said, not thoughts or tools. */
export const findText = (item: Item): string => (item.kind === 'assistant' ? item.parts.map(p => (p.kind === 'text' ? p.text : '')).join('\n') : item.text)

/** Where `query` occurs in `text`, ignoring case, without overlaps.
 *  shortcut: offsets are in the lowercased text, off for the few letters whose lowercase is longer (İ); fine until someone searches those. */
export function occurrences(text: string, query: string): number[] {
  const q = query.toLowerCase()
  if (!q) return []
  const t = text.toLowerCase()
  const out: number[] = []
  for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + q.length)) out.push(i)
  return out
}

/** Every match of `query` in the conversation, in order. */
export function findMatches(items: readonly Item[], query: string): Match[] {
  return items.flatMap((item, at) => occurrences(findText(item), query).map((_, nth) => ({ entryId: item.entryId, at, nth })))
}

/** The match after (`dir` 1) or before (-1) match `i` of `count`, wrapping around. */
export const stepMatch = (i: number, count: number, dir: 1 | -1): number => (i + dir + count) % count

/** The first match at or after item `at`, or the first of all: where a new search starts. */
export function firstFrom(matches: readonly Match[], at: number): number {
  return Math.max(0, matches.findIndex(m => m.at >= at))
}

/** The prompt the user sent before (`dir` -1) or after (1) the entry `from`; with no such entry,
 *  before means the last prompt. */
export function promptNear(items: readonly Item[], from: string | undefined, dir: 1 | -1): string | undefined {
  const i = items.findIndex(x => x.entryId === from)
  const at = i < 0 ? items.length : i
  return (dir < 0 ? items.slice(0, at).findLast(x => x.kind === 'user') : items.slice(at + 1).find(x => x.kind === 'user'))?.entryId
}
