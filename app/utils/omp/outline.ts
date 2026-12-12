// The outline of a conversation (plans/W29-conversations.md §3.3): one row per turn of the path
// shown, oldest first, with what the turn did as a folded turn shows it (W18), its steps one line
// each, and the other ways it was taken. Pure functions over the transcript's items.
import type { Entry } from './schema'
import { changesOf } from './insights'
import { toolCallView } from './tools'
import { activePath, newestLeaf, textOf } from './transcript'
import type { Item, ToolView, Tree } from './transcript'
import { runSummary } from './work'
import type { RunSummary } from './work'

type UserItem = Extract<Item, { kind: 'user' }>

/** One turn: a prompt and what follows it until the next. */
export interface OutlineTurn {
  /** The prompt's entry id. */
  id: string
  prompt: UserItem
  /** The prompt's index in the items, for rewinding. */
  index: number
  /** The prompt's first line. */
  text: string
  /** What follows the prompt, up to the next one. */
  reply: Item[]
  /** The strip and lines of the reply's work, as W18's fold head has them: what omp said is not work. */
  summary: RunSummary
  /** Steps that failed: a call that ended in an error, an answer the model couldn't give. */
  failed: number
  /** Calls that changed a file. */
  edits: number
  /** A compaction keeps what the model sees as it was from this turn on (W28). */
  kept: boolean
}

/** One line of a turn opened. */
export interface OutlineStep {
  /** The entry the step is in, to go to. */
  entryId: string
  icon: string
  text: string
  failed: boolean
  edit: boolean
}

export const firstLine = (text: string): string => text.trim().split('\n')[0]?.trim() ?? ''
const KEPT = ':kept'

/** The turns of `items`, oldest first. A turn equal to one in `prev` (the same prompt, index and
 *  reply items) is that object, so a sync recounts only the turns it changed. Items before the
 *  first prompt belong to no turn. */
export function outlineOf(items: readonly Item[], prev?: readonly OutlineTurn[]): OutlineTurn[] {
  const before = new Map(prev?.map(t => [t.id, t]))
  const out: OutlineTurn[] = []
  let cur: { prompt: UserItem, index: number, reply: Item[], kept: boolean } | undefined
  let keptNext = false
  const close = () => {
    if (!cur) return
    const old = before.get(cur.prompt.entryId)
    const same = old && old.prompt === cur.prompt && old.index === cur.index && old.kept === cur.kept
      && old.reply.length === cur.reply.length && old.reply.every((s, i) => s === cur!.reply[i])
    out.push(same ? old : turnOf(cur.prompt, cur.index, cur.reply, cur.kept))
  }
  items.forEach((item, i) => {
    if (item.kind === 'event' && item.entryId.endsWith(KEPT)) {
      keptNext = true
      return
    }
    if (item.kind === 'user') {
      close()
      cur = { prompt: item, index: i, reply: [], kept: keptNext }
    }
    else if (cur) {
      cur.reply.push(item)
      if (keptNext) cur.kept = true
    }
    keptNext = false
  })
  close()
  return out
}

function turnOf(prompt: UserItem, index: number, reply: Item[], kept: boolean): OutlineTurn {
  let failed = 0
  let edits = 0
  for (const s of reply) {
    if (s.kind !== 'assistant') continue
    if (s.error) failed++
    for (const p of s.parts) {
      if (p.kind !== 'tool') continue
      if (p.call.status === 'error') failed++
      else if (isEdit(p.call)) edits++
    }
  }
  return { id: prompt.entryId, prompt, index, text: firstLine(prompt.text) || '(attachments)', reply, summary: runSummary(reply.map(s => (s.kind === 'assistant' ? { ...s, parts: s.parts.filter(p => p.kind !== 'text') } : s))), failed, edits, kept }
}

const isEdit = (c: ToolView) => changesOf(c.name, c.result?.details, c.args, c.status === 'error').length > 0

/** A turn's steps, one line each: what omp said (its first line) and each call with what it
 *  touched. Thinking has no line. */
export function stepsOf(turn: OutlineTurn): OutlineStep[] {
  const out: OutlineStep[] = []
  for (const s of turn.reply) {
    if (s.kind !== 'assistant') continue
    for (const p of s.parts) {
      if (p.kind === 'text' && p.text.trim()) out.push({ entryId: s.entryId, icon: 'i-lucide-message-square', text: firstLine(p.text), failed: false, edit: false })
      else if (p.kind === 'tool') {
        const v = toolCallView(p.call)
        out.push({ entryId: s.entryId, icon: v.icon, text: v.sentence ?? [v.verb, v.subject && firstLine(v.subject), v.after].filter(Boolean).join(' '), failed: p.call.status === 'error', edit: p.call.status !== 'error' && isEdit(p.call) })
      }
    }
    if (s.error) out.push({ entryId: s.entryId, icon: 'i-lucide-circle-alert', text: firstLine(s.error), failed: true, edit: false })
  }
  return out
}

/** The turn each item belongs to, by entry id: the transcript says which entry is in view. */
export function turnIndex(turns: readonly OutlineTurn[]): Map<string, number> {
  const out = new Map<string, number>()
  turns.forEach((t, i) => {
    out.set(t.id, i)
    for (const s of t.reply) out.set(s.entryId, i)
  })
  return out
}

/** Another way a turn's prompt was taken in this file: its first line, when it was last active,
 *  how many prompts it went on for, and whether its last answer finished, as the host tells of
 *  versions in other files (`Version`). */
export interface Branch {
  id: string
  text: string
  lastMs: number
  turns: number
  answered: boolean
}

/** The branch from `id` (a sibling of a prompt), along its newest end. */
export function branchOf(tree: Tree, id: string): Branch {
  const path = activePath(tree, newestLeaf(tree, id))
  const own = path.slice(Math.max(0, path.findIndex(e => e.id === id)))
  const msg = (e: Entry | undefined) => (e?.type === 'message' ? e.message : undefined)
  const last = own.findLast(e => msg(e)?.role === 'assistant')
  const m = msg(last)
  const first = msg(own[0])
  return {
    id,
    text: (first?.role === 'user' && firstLine(textOf(first.content))) || '(attachments)',
    lastMs: Date.parse(own.at(-1)?.timestamp ?? '') || 0,
    turns: own.filter(e => msg(e)?.role === 'user').length,
    answered: m?.role === 'assistant' && m.stopReason !== 'aborted' && m.stopReason !== 'error',
  }
}
