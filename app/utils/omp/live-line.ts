// The live line above the composer (plans/W12-focus.md §3.1, AGENTS.md "What earns space"):
// work in progress, each part shown only while it is true, in a fixed order.
import type { TodoSummary } from './todos'

export type LiveKind = 'computer' | 'terminal' | 'goal' | 'loop' | 'git' | 'agents' | 'todo' | 'jobs' | 'services' | 'scheduled' | 'changes' | 'context' | 'room'
export interface LivePart { kind: LiveKind, text: string }

export interface LiveInput {
  /** omp is sending input to the desktop: the app it acts in, "" when unnamed (plans/W36 §3.3). */
  computer?: string
  /** What the Git view is doing that takes a while: "Pushing dev" (plans/W33 §3). */
  git?: string
  /** Agents working, of how many the calls started. */
  agents?: { running: number, total: number }
  todo?: TodoSummary
  jobs?: number
  /** Services omp runs for the project (plans/W44 §3.3). */
  services?: number
  /** A command running in a terminal the user doesn't see, and whether it seems to wait for
   *  input (plans/W41-terminal.md §3). */
  terminal?: { name: string, waiting: boolean }
  /** Messages waiting to be sent later, and when the next goes, as a time to show (plans/W42 §3.8). */
  scheduled?: { count: number, next: string }
  /** A goal's or a loop's line while there is one (`modes.ts`, plans/W43 §3.2, §3.3). */
  goal?: string
  loop?: string
  changed: number
  compacting?: boolean
  /** Context used and the automatic threshold (both in percent of the window); `compactAt` is absent
   *  when omp doesn't compact on its own or it isn't known. */
  context?: { percent: number, compactAt?: number }
  /** Room is made in the context once this turn ends (plans/W82 §4). */
  room?: boolean
}

/** How close to the compaction point context counts as live (W12.D3); with no point, a fixed bar. */
const NEAR = 10
const NO_POINT = 85

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function liveParts(s: LiveInput): LivePart[] {
  const parts: LivePart[] = []
  // First: it's the user's own pointer and keyboard.
  if (s.computer !== undefined) parts.push({ kind: 'computer', text: s.computer ? `omp is using the computer · ${s.computer}` : 'omp is using the computer' })
  if (s.compacting) parts.push({ kind: 'context', text: 'Compacting context…' })
  // A command waiting on the user comes next; one running is work like a job's.
  if (s.terminal?.waiting) parts.push({ kind: 'terminal', text: 'Terminal waits for input' })
  // A goal or a loop is what the session is doing as a whole: before the parts of it.
  if (s.goal) parts.push({ kind: 'goal', text: s.goal })
  if (s.loop) parts.push({ kind: 'loop', text: s.loop })
  if (s.git) parts.push({ kind: 'git', text: s.git })
  if (s.agents?.running) parts.push({ kind: 'agents', text: `${s.agents.running} of ${plural(s.agents.total, 'agent')} running` })
  if (s.todo?.open) parts.push({ kind: 'todo', text: `${s.todo.done} of ${s.todo.total} done` })
  if (s.jobs) parts.push({ kind: 'jobs', text: `${plural(s.jobs, 'job')} running` })
  if (s.services) parts.push({ kind: 'services', text: `${plural(s.services, 'service')} running` })
  if (s.terminal && !s.terminal.waiting) parts.push({ kind: 'terminal', text: `Terminal · ${s.terminal.name}` })
  if (s.scheduled?.count) parts.push({ kind: 'scheduled', text: s.scheduled.count === 1 ? `1 message at ${s.scheduled.next}` : `${s.scheduled.count} messages, the next at ${s.scheduled.next}` })
  if (s.changed) parts.push({ kind: 'changes', text: `${plural(s.changed, 'file')} changed` })
  const c = s.context
  if (s.room) parts.push({ kind: 'room', text: 'Makes room after this turn' })
  else if (!s.compacting && c && c.percent >= (c.compactAt === undefined ? NO_POINT : c.compactAt - NEAR)) {
    parts.push({ kind: 'context', text: c.compactAt === undefined ? `Context ${c.percent}%` : `Context ${c.percent}%, threshold ${c.compactAt}%` })
  }
  return parts
}
