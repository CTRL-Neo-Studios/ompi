// The session index as the sidebar shows it: kept current from the folder watcher, with every
// file of one conversation folded into one row (plans/W29-conversations.md §3.1).
import { sameFolder } from './paths'
import type { SessionMeta, SessionsChanged } from './omp/types'

/** Apply a watcher report to the index; most recently active first. */
export function mergeSessions(list: readonly SessionMeta[], change: SessionsChanged): SessionMeta[] {
  const gone = new Set([...change.removed, ...change.upserted.map(s => s.file)])
  return [...list.filter(s => !gone.has(s.file)), ...change.upserted].sort((a, b) => b.lastActivityMs - a.lastActivityMs)
}

/** One conversation, however many files hold it. */
export interface SessionNode {
  /** The file shown and opened: the one where the conversation went on last. */
  meta: SessionMeta
  /** Files omp copied it into when it was open in two places, most recently active first. */
  copies: SessionMeta[]
  /** Files it went back from (an edit, a retry, a rewind made a new file), most recently active
   *  first. Their turns are versions at the message where it went back. */
  versions: SessionMeta[]
  /** What the row says: the title, or for a fork titled like its origin, its last prompt. */
  label: string | null
  /** A conversation forked from another on purpose: that one. */
  forkedFrom?: SessionNode
  latestMs: number
  /** One of its files is in omp's pins: it lists first (plans/W50-sessions.md §3.3). */
  pinned: boolean
}

/** omp's words for a fork made on purpose (`forkTrigger`). The others (`rewind`, `edit`,
 *  `retry`), and a fork that doesn't say, went back in the conversation (W29.D2). */
const DELIBERATE: Record<string, true> = { fork: true, btw: true, tan: true, transfer: true, collab: true, task: true, linked: true }
export const isDeliberate = (s: SessionMeta): boolean => !!s.forkTrigger && DELIBERATE[s.forkTrigger] === true

/** A copy names the session it continues by id; a fork names its parent's file. omp writes a
 *  copy when it resumes a file another process holds (`continuationOf`); older omp versions and
 *  `/fork` without an entry left only `parentSession` set to an id. Either way it starts with
 *  the parent's whole history, so it is the same conversation, not a branch. */
export function isCopy(s: SessionMeta): boolean {
  return !!s.continuationOf || (!!s.parentSession && !/[\\/]/.test(s.parentSession) && !s.parentSession.endsWith('.jsonl') && !isDeliberate(s))
}

/** The file folds into another's row: a copy, or a fork that went back. */
export const folds = (s: SessionMeta): boolean => isCopy(s) || (!!s.parentSession && !isDeliberate(s))

/** Every conversation once, most recently active first. A file joins the conversation of the one
 *  it copies or went back from, following chains; a fork made on purpose, or one whose origin
 *  is not in `list` (deleted, or another project), starts its own. */
export function conversations(list: readonly SessionMeta[]): SessionNode[] {
  const byFile = new Map(list.map(s => [sameFolder(s.file), s]))
  const byId = new Map(list.map(s => [s.id, s]))
  const originOf = (s: SessionMeta): SessionMeta | undefined => {
    const p = s.continuationOf ?? s.parentSession
    return p ? byFile.get(sameFolder(p)) ?? byId.get(p) : undefined
  }
  const rootOf = (s: SessionMeta): SessionMeta => {
    // A cycle (corrupt headers) ends the walk where it closes.
    const seen = new Set<SessionMeta>()
    let cur = s
    while (folds(cur) && !seen.has(cur)) {
      seen.add(cur)
      const up = originOf(cur)
      if (!up) break
      cur = up
    }
    return cur
  }
  const groups = new Map<SessionMeta, SessionMeta[]>()
  for (const s of list) {
    const r = rootOf(s)
    groups.set(r, [...(groups.get(r) ?? []), s])
  }
  const nodes = new Map<SessionMeta, SessionNode>()
  for (const [r, members] of groups) {
    const [meta, ...rest] = [...members].sort(newestFirst)
    nodes.set(r, { meta: meta!, copies: rest.filter(isCopy), versions: rest.filter(s => !isCopy(s)), label: meta!.title, latestMs: meta!.lastActivityMs, pinned: members.some(s => s.pinned) })
  }
  for (const [r, node] of nodes) {
    const origin = isDeliberate(r) ? originOf(r) : undefined
    const from = origin && nodes.get(rootOf(origin))
    if (!from || from === node) continue
    node.forkedFrom = from
    if (node.meta.lastPrompt && node.label === from.meta.title) node.label = node.meta.lastPrompt
  }
  return [...nodes.values()].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.latestMs - a.latestMs)
}

/** The conversation `file` belongs to. */
export function conversationOf(list: readonly SessionMeta[], file: string): SessionNode | undefined {
  const key = sameFolder(file)
  return conversations(list).find(n => [n.meta, ...n.copies, ...n.versions].some(s => sameFolder(s.file) === key))
}

/** Keep the current conversation and outstanding requests in reach without mounting every
 *  intervening row. A copy or an earlier version still belongs to its parent's row. */
export function sidebarPage(threads: SessionNode[], limit: number, keep?: ReadonlySet<string>): SessionNode[] {
  if (threads.length <= limit) return threads
  const page = threads.slice(0, limit)
  if (!keep?.size) return page
  const kept = (m: SessionMeta) => keep.has(m.file)
  const includesKept = (n: SessionNode) => kept(n.meta) || n.copies.some(kept) || n.versions.some(kept)
  if (keep.size === 1 && page.some(includesKept)) return page
  for (let i = limit; i < threads.length; i++) {
    const n = threads[i]!
    if (includesKept(n)) page.push(n)
  }
  return page
}

/** Most recent activity first; between equal histories, the newest file, which is where omp
 *  itself resumes a copied session. */
const newestFirst = (a: SessionMeta, b: SessionMeta) =>
  b.lastActivityMs - a.lastActivityMs || b.created.localeCompare(a.created) || b.modifiedMs - a.modifiedMs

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

/** Days an activity strip covers: twelve weeks. */
export const ACTIVITY_DAYS = 84
const DAY_MS = 86_400_000

/** Sessions active each day of the last `days`, oldest first, the last entry today (local
 *  time). A session counts on the day it was created and on the day it was last active; omp's
 *  index records nothing of the days between. A conversation counts once, however many files hold it. */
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
    if (folds(s)) continue
    const a = slot(Date.parse(s.created))
    const b = slot(s.lastActivityMs)
    if (a >= 0) out[a]!++
    if (b >= 0 && b !== a) out[b]!++
  }
  return out
}

export interface ProjectFacts {
  /** Conversations, each counted once however many files hold it. */
  sessions: number
  lastActivityMs: number
  /** `activityByDay`'s twelve weeks, oldest first. */
  days: number[]
}

/** A card counts only this project's sessions, already ordered by activity. */
export function projectFacts(list: readonly SessionMeta[], now = Date.now()): ProjectFacts | undefined {
  if (!list.length) return
  return {
    sessions: list.filter(s => !folds(s)).length,
    lastActivityMs: list[0]!.lastActivityMs,
    days: activityByDay(list, now),
  }
}

/** A size as dialogs say it: a session file to delete, omp's store (plans/W50-sessions.md §3.6). */
export const sizeText = (n: number): string => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(1)} GB`)
