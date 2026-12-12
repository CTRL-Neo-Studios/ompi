// The live line above the composer (plans/W12-focus.md §3.1, AGENTS.md "What earns space"):
// work in progress, each part shown only while it is true, in a fixed order.
import type { TodoSummary } from './todos'

export type LiveKind = 'git' | 'agents' | 'todo' | 'jobs' | 'changes' | 'context'
export interface LivePart { kind: LiveKind, text: string }

export interface LiveInput {
  /** What the Git view is doing that takes a while: "Pushing dev" (plans/W33 §3). */
  git?: string
  /** Agents working, of how many the calls started. */
  agents?: { running: number, total: number }
  todo?: TodoSummary
  jobs?: number
  /** Files the latest turn changed. */
  changed: number
  /** Context used, and where omp compacts (both in percent of the window); `compactAt` is absent
   *  when omp doesn't compact on its own or it isn't known. */
  context?: { percent: number, compactAt?: number }
}

/** How close to the compaction point context counts as live (W12.D3); with no point, a fixed bar. */
const NEAR = 10
const NO_POINT = 85

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function liveParts(s: LiveInput): LivePart[] {
  const parts: LivePart[] = []
  if (s.git) parts.push({ kind: 'git', text: s.git })
  if (s.agents?.running) parts.push({ kind: 'agents', text: `${s.agents.running} of ${plural(s.agents.total, 'agent')} running` })
  if (s.todo?.open) parts.push({ kind: 'todo', text: `${s.todo.done} of ${s.todo.total} done` })
  if (s.jobs) parts.push({ kind: 'jobs', text: `${plural(s.jobs, 'job')} running` })
  if (s.changed) parts.push({ kind: 'changes', text: `${plural(s.changed, 'file')} changed` })
  const c = s.context
  if (c && c.percent >= (c.compactAt === undefined ? NO_POINT : c.compactAt - NEAR)) {
    parts.push({ kind: 'context', text: c.compactAt === undefined ? `Context ${c.percent}%` : `Context ${c.percent}%, compacts at ${c.compactAt}%` })
  }
  return parts
}
