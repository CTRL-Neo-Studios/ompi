// The context meter as a 100-dot grid (UI-OVERHAUL §7, Right sidebar). Pure functions over omp's
// context breakdown.
import type { ContextBreakdown } from './types'

/** One dot of the 100-dot context grid: filled dots belong to a part of the breakdown. */
export interface ContextDot {
  filled: boolean
  /** Index into the parts, for picking out a part's share on hover. */
  part?: number
}

/** 100 dots, one per percent of the window. Filled dots are shared out among the parts by size
 *  (largest remainders get the leftover dots), in order, so each part's dots sit together. */
export function contextDots(parts: readonly { tokens: number }[], window: number): ContextDot[] {
  const dots: ContextDot[] = Array.from({ length: 100 }, () => ({ filled: false }))
  if (window <= 0) return dots
  const used = parts.reduce((n, p) => n + Math.max(0, p.tokens), 0)
  const filled = Math.min(100, Math.round((used / window) * 100))
  if (!filled) return dots
  const exact = parts.map(p => (Math.max(0, p.tokens) / used) * filled)
  const counts = exact.map(Math.floor)
  let left = filled - counts.reduce((a, b) => a + b, 0)
  for (const i of exact.map((x, i) => i).sort((a, b) => (exact[b]! % 1) - (exact[a]! % 1))) {
    if (left <= 0) break
    counts[i]!++
    left--
  }
  let at = 0
  counts.forEach((n, part) => {
    for (let k = 0; k < n; k++) dots[at++] = { filled: true, part }
  })
  return dots
}

/** What fills the context: omp's categories that have tokens. The auto-compact buffer is room
 *  kept free for compaction, not content, so it is not a part (the Overview lists it apart). */
export function contextParts(b: ContextBreakdown): { label: string, tokens: number }[] {
  return b.categories.filter(c => c.tokens > 0)
}

export interface MessagesSplit {
  output: number
  /** The five largest tools. */
  tools: { name: string, tokens: number, calls: number }[]
  others?: { count: number, tokens: number }
  /** Messages, replies and thinking: what is left. omp's own figure for thinking can be far off
   *  what its provider counts (plans/W83-what-fills-the-context.md §1), so it isn't shown. */
  rest: number
}

/** What Messages hold: tool output by tool, and the rest. Nothing when omp's estimate of the
 *  output doesn't fit in them. */
export function messagesSplit(b: ContextBreakdown): MessagesSplit | undefined {
  const messages = b.categories.find(c => c.label === 'Messages')?.tokens ?? 0
  const all = (b.tools ?? []).filter(t => t.tokens > 0).sort((x, y) => y.tokens - x.tokens)
  const sum = (list: typeof all) => list.reduce((n, t) => n + t.tokens, 0)
  const output = sum(all)
  if (!output || output > messages) return undefined
  // One more tool is a row of its own rather than "1 more tool".
  const tools = all.slice(0, all.length === 6 ? 6 : 5)
  const left = all.slice(tools.length)
  return { output, tools, ...(left.length && { others: { count: left.length, tokens: sum(left) } }), rest: messages - output }
}
