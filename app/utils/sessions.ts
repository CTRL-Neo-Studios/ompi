// The session index as the sidebar shows it: kept current from the folder watcher, with
// forks nested under the session they came from.
import type { SessionMeta, SessionsChanged } from './omp/types'

/** Apply a watcher report to the index; newest first. */
export function mergeSessions(list: readonly SessionMeta[], change: SessionsChanged): SessionMeta[] {
  const gone = new Set([...change.removed, ...change.upserted.map(s => s.file)])
  return [...list.filter(s => !gone.has(s.file)), ...change.upserted].sort((a, b) => b.modifiedMs - a.modifiedMs)
}

export interface SessionNode {
  meta: SessionMeta
  /** Forks of this session, newest first. */
  children: SessionNode[]
  /** Newest change anywhere in this subtree, so an active fork lifts its parent. */
  latestMs: number
}

/** Forks under their parent. omp's `parentSession` is the parent's file for a fork, and its
 *  session id for a continuation (a resume while another process held the file). A session
 *  whose parent is not in `list` (deleted, or another project) is a root. Roots and children
 *  are ordered by their subtree's newest change. */
export function nestSessions(list: readonly SessionMeta[]): SessionNode[] {
  const nodes = new Map(list.map(s => [s.file, { meta: s, children: [], latestMs: s.modifiedMs } as SessionNode]))
  const byId = new Map([...nodes.values()].map(n => [n.meta.id, n]))
  const parentOf = (n: SessionNode) => (n.meta.parentSession ? nodes.get(n.meta.parentSession) ?? byId.get(n.meta.parentSession) : undefined)
  const roots: SessionNode[] = []
  for (const node of nodes.values()) {
    const parent = parentOf(node)
    // A cycle (corrupt headers) would hide both sessions: treat the later one as a root.
    if (parent && !descends(parent, node, parentOf)) parent.children.push(node)
    else roots.push(node)
  }
  const settle = (n: SessionNode): number => {
    for (const c of n.children) n.latestMs = Math.max(n.latestMs, settle(c))
    n.children.sort(byLatest)
    return n.latestMs
  }
  roots.forEach(settle)
  return roots.sort(byLatest)
}

const byLatest = (a: SessionNode, b: SessionNode) => b.latestMs - a.latestMs

function descends(node: SessionNode, ancestor: SessionNode, parentOf: (n: SessionNode) => SessionNode | undefined): boolean {
  const seen = new Set<string>()
  for (let p: SessionNode | undefined = node; p; p = parentOf(p)) {
    if (p === ancestor) return true
    if (seen.has(p.meta.file)) return false
    seen.add(p.meta.file)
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
