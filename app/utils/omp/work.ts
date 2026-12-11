// Runs of work in a reply (plans/W18-fold.md): steps that hold only thinking and tool calls fold
// under one head, as Tern's "Fold work" does. What the model says or asks is never folded; a
// change to an artifact is work, its tile is at the reply's end (plans/W19-artifact-fold.md).
import { artifactTargets } from './artifacts'
import { toolCallView } from './tools'
import type { Item, ToolView } from './transcript'
import type { Working } from '../settings'

/** A reply's steps, one by one or in a folded run (`from` to before `to`). */
export type Chunk = { kind: 'step', index: number } | { kind: 'run', from: number, to: number }

/** A call the conversation shows as a card of its own: a question, a review, an artifact omp is
 *  writing now. */
const shown = (c: ToolView) => c.name === 'ask' || !!c.review || (c.status === 'running' && artifactTargets(c).length > 0)

/** A step that is only work: thinking and plain tool calls, nothing said or asked. */
function isWork(s: Item): boolean {
  return s.kind === 'assistant' && !s.error && !s.aborted && s.parts.every(p => p.kind === 'thinking' || (p.kind === 'tool' && !shown(p.call)))
}

const callsIn = (steps: readonly Item[]) => steps.reduce((n, s) => n + (s.kind === 'assistant' ? s.parts.filter(p => p.kind === 'tool').length : 0), 0)

/** The steps of a reply, with each run of work that holds two or more calls folded (W18 §3). */
export function workRuns(steps: readonly Item[]): Chunk[] {
  const out: Chunk[] = []
  let from = -1
  const close = (to: number) => {
    if (from < 0) return
    if (callsIn(steps.slice(from, to)) >= 2) out.push({ kind: 'run', from, to })
    else for (let i = from; i < to; i++) out.push({ kind: 'step', index: i })
    from = -1
  }
  steps.forEach((s, i) => {
    if (isWork(s)) {
      if (from < 0) from = i
    }
    else {
      close(i)
      out.push({ kind: 'step', index: i })
    }
  })
  close(steps.length)
  return out
}

export interface RunSummary {
  /** The kinds of step it holds, as icons, in the order they first came. */
  icons: string[]
  /** Its rows: thoughts and calls. */
  rows: number
  added: number
  removed: number
  /** From its first step to its last. */
  ms: number
}

export const THOUGHT = 'i-lucide-brain'

/** What a run's head and strip say. */
export function runSummary(steps: readonly Item[]): RunSummary {
  const icons: string[] = []
  let rows = 0
  let added = 0
  let removed = 0
  for (const s of steps) {
    if (s.kind !== 'assistant') continue
    for (const p of s.parts) {
      if (p.kind === 'thinking' && !p.text.trim()) continue
      rows++
      const icon = p.kind === 'tool' ? toolCallView(p.call).icon : THOUGHT
      if (!icons.includes(icon)) icons.push(icon)
      if (p.kind === 'tool') {
        const v = toolCallView(p.call)
        added += v.added ?? 0
        removed += v.removed ?? 0
      }
    }
  }
  const time = (s: Item | undefined) => (s && s.kind !== 'event' ? Date.parse(s.time) : Number.NaN)
  const ms = time(steps.at(-1)) - time(steps[0])
  return { icons, rows, added, removed, ms: Number.isFinite(ms) && ms > 0 ? ms : 0 }
}

/** A part of a run: a step that opens with a thought and the steps after it, up to the next
 *  thought (plans/W32-work-rows.md §3.3). Steps before a run's first thought are a part
 *  without one. `from` to before `to`, as indices into the reply's steps.
 *  ponytail: a step with two thoughts is one part under its first; split steps if models
 *  interleave them often. */
export interface Segment { from: number, to: number, thought?: string }

const thoughtOf = (s: Item): string | undefined => (s.kind === 'assistant' ? s.parts.flatMap(p => (p.kind === 'thinking' && p.text.trim() ? [p.text.trim()] : []))[0] : undefined)

/** The parts of the run from step `from` to before `to`. */
export function segments(steps: readonly Item[], from: number, to: number): Segment[] {
  const out: Segment[] = []
  for (let i = from; i < to; i++) {
    const thought = thoughtOf(steps[i]!)
    const last = out.at(-1)
    if (thought || !last) out.push({ from: i, to: i + 1, thought })
    else last.to = i + 1
  }
  return out
}

/** Step `k`'s calls follow a thought: its own, or that of the work just before it. They are
 *  set in under it. */
export function underThought(steps: readonly Item[], k: number): boolean {
  for (let i = k; i >= 0 && isWork(steps[i]!); i--) if (thoughtOf(steps[i]!)) return true
  return false
}

/** A thought as one line of plain words: the Markdown marks a line can't draw are left out. */
export const thoughtLine = (text: string): string => text.replace(/\*\*|`|^\s*(#+|>)\s*/gm, '').replace(/\s+/g, ' ').trim()

/** Thoughts' lines a working run shows at most; the rest are behind its strip's count. */
const LINES = 6
/** Steps that stay whole at the end of a working run where it has no thought to fold under. */
const TAIL = 3

export interface WorkingView {
  /** Parts shown as their thought's line. */
  lines: Segment[]
  /** Steps shown whole, by index. */
  whole: number[]
}

const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i)

/** What of a working run shows (plans/W32-work-rows.md §3.3, W32.D3):
 *  - `segments`: earlier parts as their thought's line, the newest whole;
 *  - `thoughts`: every part as its thought's line, no calls;
 *  - `steps`: the last three steps whole (W18).
 *  A part without a thought has no line: at the run's end its last steps show whole instead. */
export function workingView(steps: readonly Item[], from: number, to: number, mode: Working): WorkingView {
  const segs = segments(steps, from, to)
  const newest = segs.at(-1)
  const tail = (s: Segment) => range(Math.max(s.from, s.to - TAIL), s.to)
  if (mode === 'steps' || !newest) return { lines: [], whole: range(Math.max(from, to - TAIL), to) }
  const thought = segs.filter(s => s.thought)
  if (mode === 'thoughts') return thought.length ? { lines: thought.slice(-LINES), whole: [] } : { lines: [], whole: tail(newest) }
  // The newest part whole: its thought's step, and the last steps of a long one.
  const whole = newest.thought && newest.to - newest.from > TAIL + 1 ? [newest.from, ...tail(newest)] : newest.thought ? range(newest.from, newest.to) : tail(newest)
  return { lines: thought.filter(s => s !== newest).slice(-(LINES - 1)), whole }
}
