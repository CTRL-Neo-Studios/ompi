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
