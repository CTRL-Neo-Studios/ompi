// omp's task tool starts agents that work at the same time and message each other. This turns
// what omp says about them into one list per session: live from the subagent frames
// (`set_subagent_subscription`), and for a session read back from disk, from the task call's
// saved result, the `wait` results after it, and each agent's own session file.
// Pure functions; `useSession` feeds them.
import { z } from 'zod'
import type { Frame } from './frames'
import type { Item } from './transcript'

/** `ended`: the session was read back and nothing says how the agent finished. */
export type AgentStatus = 'pending' | 'running' | 'completed' | 'failed' | 'aborted' | 'ended'

export interface AgentStep { tool: string, target: string, error: boolean, at: number }

export interface Agent {
  id: string
  index: number
  /** The task call that started it. */
  callId?: string
  /** omp's agent type: task, scout, reviewer… */
  kind: string
  description?: string
  assignment: string
  status: AgentStatus
  /** Its newest output: what it is writing now, or what it finished with. */
  output?: string
  /** What the model is producing right now. */
  streaming?: 'text' | 'thinking' | 'tool'
  steps: AgentStep[]
  toolCount: number
  requests: number
  cost: number
  /** Tokens it sent and got back over its whole run, cache reads aside (omp's count). */
  tokens?: number
  /** omp's own count for the current (or last) stretch of work. */
  durationMs: number
  model?: string
  contextTokens?: number
  contextWindow?: number
  sessionFile?: string
  /** When it worked, in wall-clock ms; an open stretch ends with `null`. An agent that finished
   *  starts again when a message reaches it, so there can be several. */
  spans: [number, number | null][]
}

export interface AgentMail { from: string, to: string, body: string, at: number }

export interface AgentsState {
  byId: Record<string, Agent>
  mail: AgentMail[]
  /** omp sends subagent frames: the task tool's own progress is then the older copy. */
  bus: boolean
}

export const emptyAgents = (): AgentsState => ({ byId: {}, mail: [], bus: false })

const num = z.number().catch(0)
export const AgentProgress = z.object({
  id: z.string(),
  index: num,
  agent: z.string().catch('task'),
  status: z.string().catch('running'),
  description: z.string().optional().catch(undefined),
  assignment: z.string().catch(''),
  recentTools: z.array(z.object({ tool: z.string(), args: z.string().catch(''), isError: z.boolean().catch(false), endMs: num })).catch([]),
  recentOutput: z.array(z.string()).catch([]),
  streaming: z.object({ kind: z.string() }).optional().catch(undefined),
  toolCount: num,
  requests: num,
  cost: num,
  tokens: num,
  durationMs: num,
  resolvedModel: z.string().optional().catch(undefined),
  contextTokens: z.number().optional().catch(undefined),
  contextWindow: z.number().optional().catch(undefined),
})
export type AgentProgress = z.infer<typeof AgentProgress>

const TaskDetails = z.object({ progress: z.array(z.unknown()) })
const WaitDetails = z.object({ jobs: z.array(z.unknown()) })
const WaitJob = z.object({
  id: z.string(),
  status: z.string(),
  durationMs: num,
  settledAtMs: z.number().optional().catch(undefined),
  cost: z.number().optional().catch(undefined),
  resolvedModel: z.string().optional().catch(undefined),
  resultText: z.string().optional().catch(undefined),
})

const STATUSES: readonly string[] = ['pending', 'running', 'completed', 'failed', 'aborted']
const statusOf = (s: string): AgentStatus => (s === 'started' ? 'running' : STATUSES.includes(s) ? (s as AgentStatus) : 'running')

export const isActive = (a: Agent) => a.status === 'running' || a.status === 'pending'

const blank = (id: string): Agent => ({ id, index: 0, kind: 'task', assignment: '', status: 'pending', steps: [], toolCount: 0, requests: 0, cost: 0, durationMs: 0, spans: [] })

/** Open or close the agent's current stretch of work to match its status. */
function clock(a: Agent, at: number): Agent {
  const open = a.spans.at(-1)?.[1] === null
  if (a.status === 'running' && !open) return { ...a, spans: [...a.spans, [at, null]] }
  if (a.status !== 'running' && open) return { ...a, spans: [...a.spans.slice(0, -1), [a.spans.at(-1)![0], at]] }
  return a
}

function withProgress(a: Agent, p: AgentProgress): Agent {
  const kind = p.streaming?.kind
  return {
    ...a,
    index: p.index,
    kind: p.agent,
    description: p.description ?? a.description,
    assignment: p.assignment || a.assignment,
    status: statusOf(p.status),
    // Each stretch of work starts with no output: keep the last one until there is more.
    output: p.recentOutput.at(-1)?.trim() || a.output,
    streaming: kind === 'text' || kind === 'thinking' || kind === 'tool' ? kind : undefined,
    steps: p.recentTools.length ? p.recentTools.map(t => ({ tool: t.tool, target: t.args, error: t.isError, at: t.endMs })).sort((x, y) => x.at - y.at) : a.steps,
    toolCount: p.toolCount,
    requests: p.requests,
    cost: p.cost,
    tokens: p.tokens,
    durationMs: p.durationMs,
    model: p.resolvedModel ?? a.model,
    contextTokens: p.contextTokens ?? a.contextTokens,
    contextWindow: p.contextWindow ?? a.contextWindow,
  }
}

const put = (s: AgentsState, a: Agent): AgentsState => ({ ...s, byId: { ...s.byId, [a.id]: a } })

/** Apply one frame, received at `at`. Undefined when it says nothing about agents. */
export function agentsOnFrame(s: AgentsState, f: Frame, at: number): AgentsState | undefined {
  switch (f.type) {
    case 'subagent_lifecycle': {
      const p = f.payload
      const a = s.byId[p.id] ?? blank(p.id)
      return put({ ...s, bus: true }, clock({ ...a, index: p.index, kind: p.agent, callId: p.parentToolCallId ?? a.callId, description: p.description ?? a.description, sessionFile: p.sessionFile ?? a.sessionFile, status: statusOf(p.status), streaming: p.status === 'started' ? a.streaming : undefined }, at))
    }
    case 'subagent_progress': {
      const p = f.payload
      const a = s.byId[p.progress.id] ?? blank(p.progress.id)
      return put({ ...s, bus: true }, clock({ ...withProgress(a, p.progress), callId: p.parentToolCallId ?? a.callId, sessionFile: p.sessionFile ?? a.sessionFile }, at))
    }
    case 'tool_execution_update':
    case 'tool_execution_end': {
      if (f.toolName !== 'task' || s.bus) return undefined
      const list = progressOf((f.type === 'tool_execution_end' ? f.result : f.partialResult).details)
      if (!list.length) return undefined
      return list.reduce((acc, p) => put(acc, clock({ ...withProgress(acc.byId[p.id] ?? blank(p.id), p), callId: f.toolCallId }, at)), s)
    }
    case 'irc_message': {
      const d = f.message.details
      // To the main conversation: the session saves it, and shows it as a line of its own.
      if (!('to' in d)) return s
      const m = { ...d, at: f.message.timestamp ?? at }
      if (s.mail.some(x => x.at === m.at && x.from === m.from && x.to === m.to)) return s
      return { ...s, mail: [...s.mail, m] }
    }
    default:
      return undefined
  }
}

/** The process is gone, and its agents with it. */
export function agentsStopped(s: AgentsState, at: number): AgentsState {
  const byId: Record<string, Agent> = {}
  for (const a of Object.values(s.byId)) byId[a.id] = isActive(a) ? clock({ ...a, status: 'ended', streaming: undefined }, at) : a
  return { ...s, byId }
}

function progressOf(details: unknown): AgentProgress[] {
  const d = TaskDetails.safeParse(details)
  if (!d.success) return []
  return d.data.progress.flatMap((p) => {
    const r = AgentProgress.safeParse(p)
    return r.success ? [r.data] : []
  })
}

const RESULT = /<output>\n?([\s\S]*?)\n?<\/output>/

/** Agents as the saved conversation records them: each task call's result names the agents it
 *  started, and `wait` results after it say how they finished. An agent with no such record
 *  reads `ended`. */
export function agentsFromItems(items: readonly Item[]): Agent[] {
  const byId = new Map<string, Agent>()
  for (const item of items) {
    if (item.kind !== 'assistant') continue
    const at = Date.parse(item.time) || 0
    for (const part of item.parts) {
      if (part.kind !== 'tool' || !part.call.result) continue
      const { call } = part
      if (call.name === 'task' && call.status !== 'error') {
        for (const p of progressOf(call.result!.details)) {
          const a = withProgress(blank(p.id), p)
          const done = !isActive(a)
          byId.set(p.id, { ...a, callId: call.id, status: done ? a.status : 'ended', spans: at ? [[at, at + a.durationMs]] : [] })
        }
      }
      else if (call.name === 'wait') {
        const d = WaitDetails.safeParse(call.result!.details)
        if (!d.success) continue
        for (const raw of d.data.jobs) {
          const j = WaitJob.safeParse(raw).data
          const a = j && byId.get(j.id)
          if (!j || !a) continue
          const status = statusOf(j.status)
          const start = a.spans[0]?.[0]
          byId.set(j.id, {
            ...a,
            status: status === 'running' || status === 'pending' ? 'ended' : status,
            durationMs: j.durationMs || a.durationMs,
            cost: j.cost ?? a.cost,
            model: j.resolvedModel ?? a.model,
            output: (j.resultText && RESULT.exec(j.resultText)?.[1]?.trim()) || a.output,
            spans: start ? [[start, j.settledAtMs ?? start + (j.durationMs || a.durationMs)]] : a.spans,
          })
        }
      }
    }
  }
  return [...byId.values()]
}

/** What an agent's own session file adds once it has stopped: when it worked, what it
 *  ended with, and the messages it was sent (the main session doesn't save those). */
const FileEntry = z.object({
  type: z.string(),
  timestamp: z.string().catch(''),
  customType: z.string().optional(),
  details: z.object({ from: z.string(), message: z.string() }).optional().catch(undefined),
  message: z.object({ role: z.string(), content: z.unknown() }).optional().catch(undefined),
})
export interface AgentFileFacts { spans: [number, number][], output?: string, mail: AgentMail[] }
export function agentFileFacts(id: string, entries: readonly unknown[]): AgentFileFacts {
  const out: AgentFileFacts = { spans: [], mail: [] }
  for (const raw of entries) {
    const e = FileEntry.safeParse(raw).data
    if (!e) continue
    const at = Date.parse(e.timestamp)
    // A stretch of work starts with its assignment or a message that reached it, and runs to
    // the last thing written before the next. omp's note that the process ended is not work.
    const starts = e.type === 'custom_message' || (e.type === 'message' && e.message?.role === 'user')
    if (at && !(e.type === 'custom' && e.customType === 'session_exit')) {
      const open = out.spans.at(-1)
      if (starts || !open) out.spans.push([at, at])
      else open[1] = at
    }
    if (e.type === 'custom_message' && e.customType === 'irc:incoming' && e.details) out.mail.push({ from: e.details.from, to: id, body: e.details.message, at: at || 0 })
    if (e.type === 'message' && e.message?.role === 'assistant' && Array.isArray(e.message.content)) {
      const text = e.message.content.flatMap((b: unknown) => (b && typeof b === 'object' && 'type' in b && b.type === 'text' && 'text' in b && typeof b.text === 'string' ? [b.text] : [])).join('').trim()
      if (text) out.output = text
    }
  }
  return out
}

/** A saved agent with what its file says. */
export function withFileFacts(a: Agent, f: AgentFileFacts): Agent {
  return { ...a, output: f.output ?? a.output, spans: f.spans.length ? f.spans : a.spans }
}

/** Saved and live agents as one list, in the order they started. Live wins: it is newer. A live
 *  agent the saved copy adds nothing to is the same object, so lists of them compare equal. */
export function mergeAgents(saved: readonly Agent[], live: AgentsState): Agent[] {
  const byId = new Map(saved.map(a => [a.id, a]))
  for (const a of Object.values(live.byId)) {
    const callId = a.callId ?? byId.get(a.id)?.callId
    const assignment = a.assignment || byId.get(a.id)?.assignment || ''
    byId.set(a.id, callId === a.callId && assignment === a.assignment ? a : { ...a, callId, assignment })
  }
  return [...byId.values()]
}

/** Mail in order, without repeats (a message can be known both live and from a file). */
export function mergeMail(...lists: readonly AgentMail[][]): AgentMail[] {
  const seen = new Set<string>()
  return lists.flat().sort((a, b) => a.at - b.at).filter((m) => {
    // The two sources stamp a message a few ms apart.
    const key = `${m.from}>${m.to}>${m.body}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** How long the agent has worked, up to `now`. */
export function workedMs(a: Agent, now: number): number {
  if (!a.spans.length) return a.durationMs
  return a.spans.reduce((n, [from, to]) => n + Math.max(0, (to ?? now) - from), 0)
}

/** One line for what the agent is doing, or ended with. */
export function doingOf(a: Agent): string {
  if (a.status === 'pending') return 'Waiting to start'
  if (a.status === 'running') {
    const last = a.steps.at(-1)
    if (a.streaming === 'text' && a.output) return lastLine(a.output)
    // omp's wait blocks on the agent's jobs, the agents it asked, or a message: progress doesn't
    // say which, so the line doesn't either. Its thread names the jobs (`markWaits`).
    if (last?.tool === 'wait' && a.streaming !== 'thinking') return 'Waiting'
    if (a.streaming === 'thinking' || !last) return 'Thinking'
    return stepText(last)
  }
  if (a.output) return lastLine(a.output)
  return a.status === 'completed' ? (a.description ?? 'Finished') : a.status === 'failed' ? 'Failed' : a.status === 'aborted' ? 'Stopped' : (a.description ?? 'Ended with the session')
}
const lastLine = (text: string) => text.trim().split('\n').at(-1)!.trim()

/** A step in words: `write agent://Beta` is a message to Beta. */
export function stepText(s: AgentStep): string {
  const to = /^agent:\/\/([^?]+)/.exec(s.target)?.[1]
  if (s.tool === 'write' && to) return `Sent a message to ${to}`
  if (s.tool === 'wait') return 'Waited'
  return s.target ? `${s.tool} ${s.target}` : s.tool
}

export interface AgentRun {
  callId: string
  agents: Agent[]
  mail: AgentMail[]
  /** The run's span on the clock, for the tracks. */
  from: number
  to: number
}

/** The agents one task call started, with the mail between them. */
export function runOf(callId: string, agents: readonly Agent[], mail: readonly AgentMail[], now: number): AgentRun | undefined {
  const mine = agents.filter(a => a.callId === callId).sort((a, b) => a.index - b.index || a.id.localeCompare(b.id))
  if (!mine.length) return undefined
  const ids = new Set(mine.map(a => a.id))
  const post = mail.filter(m => ids.has(m.from) || ids.has(m.to))
  const marks = [...mine.flatMap(a => a.spans.flatMap(([f, t]) => [f, t ?? now])), ...post.map(m => m.at).filter(Boolean)]
  const from = marks.length ? Math.min(...marks) : now
  return { callId, agents: mine, mail: post, from, to: Math.max(from + 1, ...marks) }
}

/** `42s`, `3m 05s`. */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}

/** `provider/model:level` as `model · level`. */
export function modelText(m: string): string {
  const name = m.split('/').at(-1)!
  // A model id can hold a colon of its own (`gemma4:latest`); only a thinking level is split off.
  const level = /:(off|minimal|low|medium|high|xhigh|max|auto)$/.exec(name)
  return level ? `${name.slice(0, level.index)} · ${level[1]}` : name
}
