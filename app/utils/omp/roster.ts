// The Agents view (plans/W39-agent-hub.md): omp's registry record of each agent (the bridge's
// `agents`) beside what the frames and the saved conversation said, as one tree with totals.
// Pure functions; `AgentsPanel` feeds them.
import { z } from 'zod'
import type { Agent } from './agents'
import { isActive } from './agents'

const num = z.number().catch(0)
const text = z.string().optional().catch(undefined)
export const RosterEntry = z.object({
  id: z.string(),
  /** `sub`, or `advisor`: an agent omp attaches to watch the session, read-only here (W39.D5). */
  kind: z.string().catch('sub'),
  /** `Main` for the session's own agents. */
  parentId: text,
  /** `running`, `idle`, `parked` (its session closed, its transcript kept) or `aborted`. */
  status: z.string().catch('running'),
  sessionFile: text,
  /** omp's agent type: task, scout, reviewer… */
  agent: text,
  model: text,
  metrics: z.object({ tokens: num, requests: num, tools: num, cost: num, durationMs: num, contextTokens: z.number().optional().catch(undefined), contextWindow: z.number().optional().catch(undefined) }).optional().catch(undefined),
  outputPath: text,
  patchPath: text,
  branchName: text,
})
export type RosterEntry = z.infer<typeof RosterEntry>
export const Roster = z.object({
  agents: z.array(RosterEntry).catch([]),
  /** omp's split of the session's spend: `session` is all of it, `agents` the agents' results. */
  spend: z.object({ session: num, agents: num }).optional().catch(undefined),
})
export type Roster = z.infer<typeof Roster>

/** The agents ompi knows, with what omp's record adds where the saved conversation is silent
 *  (its usage over the whole run), and those only the registry knows (an agent's agents after a
 *  restart, advisors) made from their records. */
export function rosterAgents(agents: readonly Agent[], roster: readonly RosterEntry[]): Agent[] {
  const byId = new Map(roster.map(e => [e.id, e]))
  const known = new Set(agents.map(a => a.id))
  const filled = agents.map((a) => {
    const m = byId.get(a.id)?.metrics
    // Read back from disk, an agent has no counts; live, ompi's own are newer.
    return m && !a.requests ? { ...a, requests: m.requests, toolCount: m.tools, tokens: m.tokens, cost: a.cost || m.cost } : a
  })
  const more = roster.filter(e => !known.has(e.id)).map((e): Agent => ({
    id: e.id,
    index: 0,
    kind: e.kind === 'advisor' ? 'advisor' : e.agent ?? 'task',
    assignment: '',
    // Nothing but a run says how it finished.
    status: e.status === 'running' ? 'running' : 'ended',
    steps: [],
    toolCount: e.metrics?.tools ?? 0,
    requests: e.metrics?.requests ?? 0,
    cost: e.metrics?.cost ?? 0,
    tokens: e.metrics?.tokens,
    durationMs: e.metrics?.durationMs ?? 0,
    model: e.model,
    contextTokens: e.metrics?.contextTokens,
    contextWindow: e.metrics?.contextWindow,
    sessionFile: e.sessionFile,
    spans: [],
  }))
  return [...filled, ...more]
}

/** Who started `a`: omp's record, else its name (an agent's agent is `Outer.Inner`); undefined
 *  for the session's own, or a parent not in the list. */
export function parentOf(a: Agent, byId: ReadonlyMap<string, RosterEntry>, ids: ReadonlySet<string>): string | undefined {
  const named = byId.get(a.id)?.parentId ?? (a.id.includes('.') ? a.id.slice(0, a.id.lastIndexOf('.')) : undefined)
  return named && ids.has(named) ? named : undefined
}

export type AgentFilter = 'all' | 'working' | 'finished' | 'failed'
export const AGENT_FILTERS: { value: AgentFilter, label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'working', label: 'Working' },
  { value: 'finished', label: 'Finished' },
  { value: 'failed', label: 'Failed' },
]
const failed = (a: Agent) => a.status === 'failed' || a.status === 'aborted'
function matches(a: Agent, filter: AgentFilter, query: string): boolean {
  if (filter === 'working' && !isActive(a)) return false
  if (filter === 'failed' && !failed(a)) return false
  if (filter === 'finished' && (isActive(a) || failed(a))) return false
  return !query || [a.id, a.kind, a.description, a.assignment].some(s => s?.toLowerCase().includes(query))
}

export interface AgentRow { agent: Agent, depth: number, /** Agents it started. */ kids: number, folded: boolean }

/** The rows to show, as a tree: working agents first at each level. An agent whose agents have
 *  all stopped is folded unless `toggled` holds it (and a working one open unless it does); a
 *  filter or a search shows every agent it keeps, with the agents above them. */
export function agentRows(agents: readonly Agent[], roster: readonly RosterEntry[], filter: AgentFilter, query: string, toggled: ReadonlySet<string>): AgentRow[] {
  const byId = new Map(roster.map(e => [e.id, e]))
  const ids = new Set(agents.map(a => a.id))
  const kids = new Map<string | undefined, Agent[]>()
  for (const a of agents) {
    const p = parentOf(a, byId, ids)
    kids.set(p, [...kids.get(p) ?? [], a])
  }
  const q = query.trim().toLowerCase()
  const narrowed = filter !== 'all' || !!q
  const kept = new Map<string, boolean>()
  const keep = (a: Agent): boolean => {
    let k = kept.get(a.id)
    if (k === undefined) {
      k = (kids.get(a.id) ?? []).reduce((any, c) => keep(c) || any, matches(a, filter, q))
      kept.set(a.id, k)
    }
    return k
  }
  const working = (a: Agent): boolean => isActive(a) || (kids.get(a.id) ?? []).some(working)
  const rows: AgentRow[] = []
  const walk = (parent: string | undefined, depth: number) => {
    const list = (kids.get(parent) ?? []).filter(keep).sort((x, y) => Number(isActive(y)) - Number(isActive(x)))
    for (const a of list) {
      const n = kids.get(a.id)?.length ?? 0
      const folded = !narrowed && n > 0 && working(a) === toggled.has(a.id)
      rows.push({ agent: a, depth, kids: n, folded })
      if (!folded) walk(a.id, depth + 1)
    }
  }
  walk(undefined, 0)
  return rows
}

export interface AgentTotals { count: number, working: number, cost: number, tokens: number, /** What the whole session spent, the agents' work included; undefined when omp didn't say. */ session?: number }
/** The view's head (W39.D4). The agents' own figures are live; omp counts an agent's spend in
 *  the session's only once its result is in, so the session's is its own part plus theirs. */
export function agentTotals(agents: readonly Agent[], spend?: Roster['spend']): AgentTotals {
  const cost = agents.reduce((n, a) => n + a.cost, 0)
  return {
    count: agents.length,
    working: agents.filter(isActive).length,
    cost,
    tokens: agents.reduce((n, a) => n + (a.tokens ?? 0), 0),
    session: spend && Math.max(0, spend.session - spend.agents) + cost,
  }
}
