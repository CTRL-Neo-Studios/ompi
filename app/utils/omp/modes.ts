// omp's modes as ompi shows them (plans/W43-modes.md): which one the Mode button names, a goal's
// line and its end, the loop ompi drives itself (omp has none over RPC), the Advisor's state.
import type { Goal } from './schema'

const k = (n: number) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n).toLowerCase()
/** `45s`, `6m`, `1h 20m`. */
export function spanText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`
}

/** "12.4k of 50k tokens · 6m", or without a budget "12.4k tokens · 6m". */
const spent = (g: Goal) => `${k(g.tokensUsed)}${g.tokenBudget ? ` of ${k(g.tokenBudget)}` : ''} tokens · ${spanText(g.timeUsedSeconds)}`

/** The goal on the live line while there is one to show (§3.2). */
export function goalLine(g: Goal): string | undefined {
  if (g.status === 'active') return `Goal · ${spent(g)}`
  if (g.status === 'paused') return `Goal paused · ${spent(g)}`
  if (g.status === 'budget-limited') return `Goal reached its budget · ${spent(g)}`
  return undefined
}

/** A goal's end as its row in the conversation: complete, or out of budget (§3.2). */
export function goalEnd(g: Goal): { icon: string, text: string } | undefined {
  if (g.status === 'complete') return { icon: 'i-lucide-circle-check', text: `Goal complete · ${spent(g)}` }
  if (g.status === 'budget-limited') return { icon: 'i-lucide-gauge', text: `Goal reached its budget · ${spent(g)}` }
  return undefined
}

export interface ModeFacts { prewalk: boolean, goal?: Goal, loop?: { paused: boolean } }
/** What the Mode button says instead of the chosen mode, in the order omp's status line takes
 *  them (Plan is a chosen mode already, so it shows as it is); `warn` while paused (§3.1). */
export function modeLabel(m: ModeFacts): { name: string, icon: string, warn: boolean } | undefined {
  if (m.prewalk) return { name: 'Prewalk', icon: 'i-lucide-footprints', warn: false }
  if (m.goal && (m.goal.status === 'active' || m.goal.status === 'paused' || m.goal.status === 'budget-limited')) return { name: 'Goal', icon: 'i-lucide-target', warn: m.goal.status !== 'active' }
  if (m.loop) return { name: 'Loop', icon: 'i-lucide-repeat', warn: m.loop.paused }
  return undefined
}

// ── Loop (§3.3): omp's `/loop`, driven by ompi ──

export type LoopStop
  = | { kind: 'never' }
    | { kind: 'rounds', n: number }
    | { kind: 'time', minutes: number }
    | { kind: 'until' | 'while', command: string }
export interface LoopSpec { prompt: string, stop: LoopStop, /** Compact before each new round (omp's `loop.mode: compact`). */ compact: boolean }
/** `rounds`: how many have been sent, the first included. */
export interface Loop { spec: LoopSpec, startedAt: number, rounds: number, paused: boolean }

export type LoopStep = { do: 'send' } | { do: 'check', command: string } | { do: 'stop', why: string, failed?: boolean }

/** After a round, with omp idle: send the prompt again, run the condition first, or stop. */
export function loopStep(l: Loop, now: number): LoopStep {
  const s = l.spec.stop
  if (s.kind === 'rounds' && l.rounds >= s.n) return { do: 'stop', why: `Loop finished after ${s.n} ${s.n === 1 ? 'round' : 'rounds'}` }
  if (s.kind === 'time' && now >= l.startedAt + s.minutes * 60_000) return { do: 'stop', why: `Loop finished: ${spanText(s.minutes * 60)} are up` }
  if (s.kind === 'until' || s.kind === 'while') return { do: 'check', command: s.command }
  return { do: 'send' }
}

/** The condition's answer, as omp reads it: `until` stops on 0 and goes on on 1, `while` the
 *  other way round; any other code (or running out of time, -1) stops the loop as failed. */
export function afterCheck(kind: 'until' | 'while', command: string, code: number, out: string): LoopStep {
  if (code === 0) return kind === 'until' ? { do: 'stop', why: `Loop finished: \`${command}\` succeeded` } : { do: 'send' }
  if (code === 1) return kind === 'while' ? { do: 'stop', why: `Loop finished: \`${command}\` no longer succeeds` } : { do: 'send' }
  const tail = out.trim().split('\n').slice(-3).join(' · ')
  return { do: 'stop', why: `Loop stopped: \`${command}\` ${code < 0 ? 'didn\'t finish' : `exited ${code}`}${tail ? `: ${tail}` : ''}`, failed: true }
}

/** The loop on the live line. */
export function loopLine(l: Loop, now: number): string {
  const s = l.spec.stop
  const head = l.paused ? 'Loop paused' : 'Loop'
  if (s.kind === 'rounds') return `${head} · round ${Math.min(l.rounds, s.n)} of ${s.n}`
  if (s.kind === 'time') return `${head} · ${spanText(Math.max(0, (l.startedAt + s.minutes * 60_000 - now) / 1000))} left`
  if (s.kind === 'until' || s.kind === 'while') return `${head} · round ${l.rounds} · ${s.kind} ${s.command.length > 30 ? `${s.command.slice(0, 29)}…` : s.command}`
  return `${head} · round ${l.rounds}`
}

// ── Advisor (§3.4) ──

export type AdvisorState = 'running' | 'quota' | 'error' | 'idle'
/** One state for all the advisors, worst first, as omp's status line collapses them. */
export function advisorState(advisors: readonly { status: string }[]): AdvisorState {
  if (advisors.some(a => a.status === 'error' || a.status === 'no_model')) return 'error'
  if (advisors.some(a => a.status === 'quota_exhausted')) return 'quota'
  return advisors.some(a => a.status === 'running') ? 'running' : 'idle'
}

/** A token budget as typed: `50000`, `50k`, `1.5m`; undefined when empty or not a number. */
export function parseTokens(s: string): number | undefined {
  const m = /^\s*(\d+(?:\.\d+)?)\s*([km])?\s*$/i.exec(s)
  if (!m) return undefined
  const n = Number(m[1]) * (m[2]?.toLowerCase() === 'k' ? 1e3 : m[2]?.toLowerCase() === 'm' ? 1e6 : 1)
  return n >= 1 ? Math.round(n) : undefined
}
