// The session index as the sidebar shows it: kept current from the folder watcher, with copies
// of one conversation folded into one row and forks nested under the session they came from.
import type { SessionMeta, SessionsChanged } from './omp/types'

/** Apply a watcher report to the index; most recently active first. */
export function mergeSessions(list: readonly SessionMeta[], change: SessionsChanged): SessionMeta[] {
  const gone = new Set([...change.removed, ...change.upserted.map(s => s.file)])
  return [...list.filter(s => !gone.has(s.file)), ...change.upserted].sort((a, b) => b.lastActivityMs - a.lastActivityMs)
}

export interface SessionNode {
  /** The copy shown and opened: the one where the conversation went on last. */
  meta: SessionMeta
  /** Other files holding the same conversation, most recently active first. */
  copies: SessionMeta[]
  /** What the row says: the title, or for a fork titled like its parent, its last prompt. */
  label: string | null
  /** Forks of this session, most recently active first. */
  children: SessionNode[]
  /** Newest activity anywhere in this subtree, so an active fork lifts its parent. */
  latestMs: number
}

/** A copy names the session it continues by id; a fork names its parent's file. omp writes a
 *  copy when it resumes a file another process holds (`continuationOf`); older omp versions and
 *  `/fork` without an entry left only `parentSession` set to an id. Either way it starts with
 *  the parent's whole history, so it is the same conversation, not a branch. */
export function isCopy(s: SessionMeta): boolean {
  return !!s.continuationOf || (!!s.parentSession && !s.parentSession.includes('/') && !s.parentSession.endsWith('.jsonl'))
}

/** Copies fold into one node; forks nest under the node holding their parent file. A session
 *  whose parent is not in `list` (deleted, or another project) is a root. */
export function nestSessions(list: readonly SessionMeta[]): SessionNode[] {
  const byFile = new Map(list.map(s => [s.file, s]))
  const byId = new Map(list.map(s => [s.id, s]))

  // Each copy joins the group of the session it continues, following chains of copies.
  const groupOf = new Map<string, string>()
  const rootFile = (s: SessionMeta): string => {
    const seen = new Set<string>()
    let cur = s
    while (isCopy(cur) && !seen.has(cur.file)) {
      seen.add(cur.file)
      const up = byId.get(cur.continuationOf ?? cur.parentSession ?? '')
      if (!up) break
      cur = up
    }
    return cur.file
  }
  const groups = new Map<string, SessionMeta[]>()
  for (const s of list) {
    const g = rootFile(s)
    groupOf.set(s.file, g)
    groups.set(g, [...(groups.get(g) ?? []), s])
  }

  const nodes = new Map<string, SessionNode>()
  for (const [g, members] of groups) {
    const sorted = [...members].sort(newestFirst)
    nodes.set(g, { meta: sorted[0]!, copies: sorted.slice(1), label: sorted[0]!.title, children: [], latestMs: sorted[0]!.lastActivityMs })
  }

  // A fork's parent is a file: the node of whichever group holds it.
  const parentOf = (n: SessionNode): SessionNode | undefined => {
    const origin = byFile.get(groupOf.get(n.meta.file) ?? '') ?? n.meta
    const p = !isCopy(origin) && origin.parentSession ? groupOf.get(origin.parentSession) : undefined
    return p ? nodes.get(p) : undefined
  }
  const roots: SessionNode[] = []
  for (const node of nodes.values()) {
    const parent = parentOf(node)
    // A cycle (corrupt headers) would hide both sessions: treat the later one as a root.
    if (parent && parent !== node && !descends(parent, node, parentOf)) {
      parent.children.push(node)
      if (node.meta.lastPrompt && node.label === parent.meta.title) node.label = node.meta.lastPrompt
    }
    else {
      roots.push(node)
    }
  }
  const settle = (n: SessionNode): number => {
    for (const c of n.children) n.latestMs = Math.max(n.latestMs, settle(c))
    n.children.sort(byLatest)
    return n.latestMs
  }
  roots.forEach(settle)
  return roots.sort(byLatest)
}

/** Every conversation once (copies folded, forks included), most recently active first: for
 *  flat lists such as the palette and the header's session menu. */
export function distinctSessions(list: readonly SessionMeta[]): SessionNode[] {
  const all = (ns: SessionNode[]): SessionNode[] => ns.flatMap(n => [n, ...all(n.children)])
  return all(nestSessions(list)).sort((a, b) => b.meta.lastActivityMs - a.meta.lastActivityMs)
}

/** Most recent activity first; between equal histories, the newest file, which is where omp
 *  itself resumes a copied session. */
const newestFirst = (a: SessionMeta, b: SessionMeta) =>
  b.lastActivityMs - a.lastActivityMs || b.created.localeCompare(a.created) || b.modifiedMs - a.modifiedMs
const byLatest = (a: SessionNode, b: SessionNode) => b.latestMs - a.latestMs

function descends(node: SessionNode, ancestor: SessionNode, parentOf: (n: SessionNode) => SessionNode | undefined): boolean {
  const seen = new Set<SessionNode>()
  for (let p: SessionNode | undefined = node; p; p = parentOf(p)) {
    if (p === ancestor) return true
    if (seen.has(p)) return false
    seen.add(p)
  }
  return false
}

/** How long ago `ms` was, in the sidebar's short form: `now`, `5m`, `2h`, `3d`, `6w`, `1y`. */
export function shortAgo(ms: number, now = Date.now()): string {
  const min = Math.floor((now - ms) / 60_000)
  if (min < 1) return 'now'
  if (min < 60) return `${min}m`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h}h`
  const d = Math.floor(h / 24)
  if (d < 7) return `${d}d`
  if (d < 365) return `${Math.floor(d / 7)}w`
  return `${Math.floor(d / 365)}y`
}

/** `path` with the home folder as `~`, so it fits. The home folder is read from omp's agent
 *  folder (`/Users/<name>/…` or `/home/<name>/…`), the one path the frontend knows. */
export function tildePath(path: string, agentDir: string | undefined): string {
  const home = /^(\/Users\/[^/]+|\/home\/[^/]+)/.exec(agentDir ?? '')?.[1]
  return home && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path
}

/** Days an activity strip covers: twelve weeks. */
export const ACTIVITY_DAYS = 84
const DAY_MS = 86_400_000

/** Sessions active each day of the last `days`, oldest first, the last entry today (local
 *  time). A session counts on the day it was created and on the day it was last active; omp's
 *  index records nothing of the days between. Copies of a conversation count once. */
export function activityByDay(list: readonly SessionMeta[], now = Date.now(), days = ACTIVITY_DAYS): number[] {
  const out: number[] = Array.from({ length: days }, () => 0)
  const today = new Date(now).setHours(0, 0, 0, 0)
  const slot = (ms: number) => {
    if (!Number.isFinite(ms)) return -1
    // Rounded: a day across a daylight-saving change is 23 or 25 hours long.
    const ago = Math.round((today - new Date(ms).setHours(0, 0, 0, 0)) / DAY_MS)
    return ago >= 0 && ago < days ? days - 1 - ago : -1
  }
  for (const s of list) {
    if (isCopy(s)) continue
    const a = slot(Date.parse(s.created))
    const b = slot(s.lastActivityMs)
    if (a >= 0) out[a]!++
    if (b >= 0 && b !== a) out[b]!++
  }
  return out
}

export interface ProjectFacts {
  /** Conversations, copies folded into one. */
  sessions: number
  lastActivityMs: number
  /** `activityByDay`'s twelve weeks, oldest first. */
  days: number[]
}

/** What a project's card shows, for every project at once: one pass over the session list, by
 *  `projectOf` (a worktree's sessions count with its checkout's). Forks count as conversations
 *  of their own; copies don't. */
export function projectFacts(list: readonly SessionMeta[], now = Date.now(), projectOf = (cwd: string) => cwd): Map<string, ProjectFacts> {
  const byCwd = new Map<string, SessionMeta[]>()
  for (const s of list) {
    const l = byCwd.get(projectOf(s.cwd))
    if (l) l.push(s)
    else byCwd.set(projectOf(s.cwd), [s])
  }
  const out = new Map<string, ProjectFacts>()
  for (const [cwd, l] of byCwd) {
    out.set(cwd, {
      sessions: l.filter(s => !isCopy(s)).length,
      lastActivityMs: Math.max(...l.map(s => s.lastActivityMs)),
      days: activityByDay(l, now),
    })
  }
  return out
}
