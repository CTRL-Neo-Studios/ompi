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

/** Forks under their parent. A fork whose parent is not in `list` (deleted, or another
 *  project) is a root. Roots and children are ordered by their subtree's newest change. */
export function nestSessions(list: readonly SessionMeta[]): SessionNode[] {
  const nodes = new Map(list.map(s => [s.file, { meta: s, children: [], latestMs: s.modifiedMs } as SessionNode]))
  const roots: SessionNode[] = []
  for (const node of nodes.values()) {
    const parent = node.meta.parentSession ? nodes.get(node.meta.parentSession) : undefined
    // A cycle (corrupt headers) would hide both sessions: treat the later one as a root.
    if (parent && !descends(parent, node, nodes)) parent.children.push(node)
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

function descends(node: SessionNode, ancestor: SessionNode, nodes: Map<string, SessionNode>): boolean {
  const seen = new Set<string>()
  for (let p: SessionNode | undefined = node; p; p = p.meta.parentSession ? nodes.get(p.meta.parentSession) : undefined) {
    if (p === ancestor) return true
    if (seen.has(p.meta.file)) return false
    seen.add(p.meta.file)
  }
  return false
}
