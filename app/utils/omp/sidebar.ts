// What the right sidebar shows (UI-OVERHAUL §7, Right sidebar): the session tree as turns, and
// the context meter as a 100-dot grid. Pure functions over the parsed session.
import type { ContextBreakdown } from './types'
import type { Tree } from './transcript'
import { activePath, textOf } from './transcript'

/** One of the user's turns: a user message and the work that answered it. */
export interface TurnNode {
  /** The user message's entry id. */
  id: string
  text: string
  /** Assistant messages in this turn before the next user message, on its first branch. */
  steps: number
  /** On the branch the conversation is on now. */
  onPath: boolean
  /** The turn the conversation is in now. */
  here: boolean
  label?: string
  /** Turns that answer this one, in file order. More than one is a branch point. */
  children: TurnNode[]
}

const isUser = (tree: Tree, id: string | null | undefined): boolean => {
  const e = id ? tree.byId.get(id) : undefined
  return e?.type === 'message' && e.message.role === 'user'
}

/** The turn an entry belongs to: the nearest user message at or above it. */
export function turnOf(tree: Tree, entryId: string): string | undefined {
  const seen = new Set<string>()
  for (let e = tree.byId.get(entryId); e && !seen.has(e.id); e = e.parentId ? tree.byId.get(e.parentId) : undefined) {
    seen.add(e.id)
    if (isUser(tree, e.id)) return e.id
  }
  return undefined
}

/** The session as turns: a forest of user messages, each under the turn it followed. */
export function turnTree(tree: Tree, leafId: string | null, labels: ReadonlyMap<string, string>): TurnNode[] {
  const path = activePath(tree, leafId)
  const onPath = new Set(path.map(e => e.id))
  const here = [...path].reverse().find(e => isUser(tree, e.id))?.id
  const nodes = new Map<string, TurnNode>()
  const roots: TurnNode[] = []
  const ids = [...tree.byId.keys()].sort((a, b) => (tree.order.get(a) ?? 0) - (tree.order.get(b) ?? 0))
  for (const id of ids) {
    const e = tree.byId.get(id)!
    if (e.type !== 'message' || e.message.role !== 'user') continue
    const first = textOf(e.message.content).trim().split('\n')[0] ?? ''
    const node: TurnNode = { id, text: first || '(attachments)', steps: stepsOf(tree, id), onPath: onPath.has(id), here: id === here, label: labels.get(id), children: [] }
    nodes.set(id, node)
    const parent = e.parentId ? turnOf(tree, e.parentId) : undefined
    const p = parent ? nodes.get(parent) : undefined
    if (p) p.children.push(node)
    else roots.push(node)
  }
  return roots
}

/** Assistant messages after a user message, following its first child until the next user message. */
function stepsOf(tree: Tree, userId: string): number {
  let steps = 0
  const seen = new Set<string>()
  for (let next = tree.children.get(userId)?.[0]; next && !isUser(tree, next.id) && !seen.has(next.id); next = tree.children.get(next.id)?.[0]) {
    seen.add(next.id)
    if (next.type === 'message' && next.message.role === 'assistant') steps++
  }
  return steps
}

/** A run of turns drawn at one level: a chain continues while each turn has a single answer;
 *  where a turn branches, its answers form the next level. */
export interface TurnChain {
  turns: TurnNode[]
  /** The last turn's branches, when it has more than one. */
  branches: TurnNode[]
}

export function chainOf(start: TurnNode): TurnChain {
  const turns = [start]
  let cur = start
  while (cur.children.length === 1) {
    cur = cur.children[0]!
    turns.push(cur)
  }
  return { turns, branches: cur.children.length > 1 ? cur.children : [] }
}

// --- the context meter

/** One dot of the 100-dot context grid: filled dots belong to a part of the breakdown. */
export interface ContextDot {
  filled: boolean
  /** Index into the parts, for picking out a part's share on hover. */
  part?: number
}

/** 100 dots, one per percent of the window. Filled dots are shared out among the parts by size
 *  (largest remainders get the leftover dots), in order, so each part's dots sit together. */
export function contextDots(parts: readonly { tokens: number }[], window: number): ContextDot[] {
  const dots: ContextDot[] = Array.from({ length: 100 }, () => ({ filled: false }))
  if (window <= 0) return dots
  const used = parts.reduce((n, p) => n + Math.max(0, p.tokens), 0)
  const filled = Math.min(100, Math.round((used / window) * 100))
  if (!filled) return dots
  const exact = parts.map(p => (Math.max(0, p.tokens) / used) * filled)
  const counts = exact.map(Math.floor)
  let left = filled - counts.reduce((a, b) => a + b, 0)
  for (const i of exact.map((x, i) => i).sort((a, b) => (exact[b]! % 1) - (exact[a]! % 1))) {
    if (left <= 0) break
    counts[i]!++
    left--
  }
  let at = 0
  counts.forEach((n, part) => {
    for (let k = 0; k < n; k++) dots[at++] = { filled: true, part }
  })
  return dots
}

/** What fills the context: omp's categories that have tokens. The auto-compact buffer is room
 *  kept free for compaction, not content, so it is not a part (the Overview lists it apart). */
export function contextParts(b: ContextBreakdown): { label: string, tokens: number }[] {
  return b.categories.filter(c => c.tokens > 0)
}
