// Runs of work in a reply (plans/W18-fold.md): steps that hold only thinking and tool calls fold
// under one head, as Tern's "Fold work" does. What the model says or asks is never folded; a
// change to an artifact is work, its tile is at the reply's end (plans/W19-artifact-fold.md).
import { artifactTargets } from './artifacts'
import { toolCallView } from './tools'
import type { Item, ToolView } from './transcript'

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

const THOUGHT = 'i-lucide-brain'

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
