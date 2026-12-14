import type { SearchHit, SessionMeta } from './omp/types'
import { conversations } from './sessions'
import type { SessionNode } from './sessions'

// Match the host's words and quoted phrases, including an unfinished quote while typing.
export function searchTerms(query: string): string[] {
  return query.toLowerCase().split('"').flatMap((part, i) => i % 2 ? [part.trim()] : part.split(/\s+/)).filter(Boolean)
}

export function matchWords(text: string, words: string[]) {
  const lower = text.toLowerCase()
  return words.every(word => lower.includes(word))
}

/** Only labels and short excerpts are marked. Split into text nodes, never render history as HTML. */
export function matchPattern(words: string[]): RegExp | undefined {
  if (!words.length) return
  const literals = words.toSorted((a, b) => b.length - a.length).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp(`(${literals.join('|')})`, 'iu')
}

export function searchIndex(sessions: SessionMeta[]) {
  const threads = conversations(sessions)
  if (threads[0]?.pinned) threads.sort((a, b) => b.latestMs - a.latestMs)
  const byFile = new Map<string, SessionNode>()
  for (const n of threads) {
    byFile.set(n.meta.file, n)
    for (const m of n.copies) byFile.set(m.file, n)
    for (const m of n.versions) byFile.set(m.file, n)
  }
  return { threads, byFile }
}

export const threadTitle = (n: SessionNode) => n.label || n.meta.lastPrompt || 'Untitled session'

export function matchingTitles(threads: SessionNode[], words: string[], limit: number) {
  if (!words.length) return { exact: [], other: threads.slice(0, limit) }
  const exact: SessionNode[] = []
  const other: SessionNode[] = []
  const phrase = words.join(' ')
  for (const n of threads) {
    const label = threadTitle(n).toLowerCase()
    if (label === phrase) {
      exact.push(n)
      if (exact.length === limit) break
    }
    else if (other.length < limit && words.every(word => label.includes(word))) other.push(n)
  }
  other.length = Math.min(other.length, limit - exact.length)
  return { exact, other }
}

/** A copied file repeats its ancestor's entry ids. Prefer the current file for shared turns. */
export function groupHits(byFile: Map<string, SessionNode>, hits: SearchHit[]) {
  const groups = new Map<SessionNode, Map<string, SearchHit>>()
  for (const hit of hits) {
    const thread = byFile.get(hit.file)
    if (!thread) continue
    let entries = groups.get(thread)
    if (!entries) groups.set(thread, entries = new Map())
    if (!entries.has(hit.entryId) || hit.file === thread.meta.file) entries.set(hit.entryId, hit)
  }
  return Array.from(groups, ([thread, entries]) => ({ thread, matches: [...entries.values()] }))
}
