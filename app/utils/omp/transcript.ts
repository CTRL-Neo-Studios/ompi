// Turn omp session entries into renderable transcript items for the active branch.
// Pure functions over parsed entries; the session composable feeds them.
import { ProposeDetails } from './schema'
import type { AudioBlock, ContentBlock, Entry, ImageBlock, MessageEntry, ProposedPlan, ToolResult } from './schema'
import { turnText } from './memory'
import { splitAttachments } from './mentions'
import { DOCUMENT_MARKER, DocumentRange } from './documents'
import type { FileRead } from './mentions'
import { reviewOf, taskOutputs } from './review'
import type { Review } from './review'
import { artifactAt, artifactTargets, titleOf } from './artifacts'
import type { ArtifactMove } from './host'
import { goalEnd } from './modes'

export type Part
  = | { kind: 'text', text: string }
    | { kind: 'thinking', text: string }
    | { kind: 'image', data: string, mimeType: string }
    | { kind: 'tool', call: ToolView }

export interface ToolView {
  id: string
  /** Current paths of previously moved artifacts. Never rewrite the saved tool input. */
  artifacts?: string[]
  name: string
  args: Record<string, unknown>
  intent?: string
  status: 'running' | 'done' | 'error'
  result?: ToolResult
  /** A `write` the model is still writing: its arguments' JSON so far (`draftField` reads it).
   *  `args` holds only the path, once its string is complete. Live turn only. */
  draft?: string
  /** A `wait` with no report yet: what the jobs its agent started and hasn't seen end are, as
   *  their row names them (`markWaits`). Saved conversations only. */
  waitsOn?: string[]
  /** A `task` call's review, once its reviewers have ended (plans/W17 §3.1). Saved
   *  conversations only: omp writes it when the agents end. */
  review?: Review
}

export interface Siblings {
  index: number
  count: number
  /** Entry ids of each sibling, in file order. */
  ids: string[]
}

/** A `!cmd` the user ran through omp: what it printed and how it ended. */
export interface ShellRun {
  output: string
  exitCode?: number
  cancelled: boolean
  truncated: boolean
  artifactId?: string
  /** `!!`: kept out of the model's context. */
  excluded: boolean
}

export type Item
  = | {
    kind: 'user'
    entryId: string
    text: string
    images: ImageBlock[]
    audio?: AudioBlock[]
    /** Files the paperclip attached; mentions written in `text` stay there. */
    files: string[]
    /** What omp did with each mentioned path (its `fileMention` message), by the path as
     *  written; absent when it read none, as for a steer. */
    read?: Record<string, FileRead>
    documentMissing?: boolean
    siblings: Siblings
    time: string
  }
  /** `limited`: the turn failed on a usage or rate limit (plans/W44 §3.10). */
  | { kind: 'assistant', entryId: string, parts: Part[], model: string, error?: string, limited?: boolean, aborted: boolean, siblings: Siblings, time: string }
    /** `from`: the event is a message another agent sent (`text` is what it said). `memories`:
     *  what omp recalled, shown when the row opens. `folder`: the session moved there. `shell`: a
     *  `!cmd` the user ran (plans/W41-terminal.md §3.2), `text` its command. `advice`: an
     *  advisor's notes (plans/W43-modes.md §3.4). `more`: text the row opens to, under `label`
     *  (a compaction's summary, a language server's problems; plans/W44 §3.5, §3.9). */
  | { kind: 'event', entryId: string, icon: string, text: string, from?: string, memories?: { id: string, text: string }[], folder?: string, shell?: ShellRun, advice?: Advice[], more?: More }

/** What a row opens to: Markdown (a summary) or plain lines. */
export interface More { label: string, text: string, markdown?: boolean }

/** One advisor note: what it says, how much it matters, and which advisor of a roster gave it. */
export interface Advice { note: string, severity?: 'nit' | 'concern' | 'blocker', advisor?: string }

/** Tool calls on the active path that have no result yet, oldest first. After a webview reload
 *  these are the only record of a call waiting on approval: the live turn starts empty. */
export function pendingCalls(items: readonly Item[]): ToolView[] {
  return items.flatMap(i => (i.kind === 'assistant' ? i.parts.flatMap(p => (p.kind === 'tool' && p.call.status === 'running' ? [p.call] : [])) : []))
}

export interface Tree {
  byId: Map<string, Entry>
  children: Map<string | null, Entry[]>
  order: Map<string, number>
}

export function buildTree(entries: Entry[]): Tree {
  const byId = new Map<string, Entry>()
  const children = new Map<string | null, Entry[]>()
  const order = new Map<string, number>()
  entries.forEach((e, i) => {
    byId.set(e.id, e)
    order.set(e.id, i)
    const list = children.get(e.parentId)
    if (list) list.push(e)
    else children.set(e.parentId, [e])
  })
  return { byId, children, order }
}

/** Root-to-leaf chain. For live context, stop at the branch's latest persisted reset. */
export function activePath(tree: Tree, leafId: string | null, contextOnly = false): Entry[] {
  const out: Entry[] = []
  const seen = new Set<string>()
  let cur = leafId ? tree.byId.get(leafId) : undefined
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    out.push(cur)
    if (contextOnly && cur.type === 'reset_boundary') break
    cur = cur.parentId ? tree.byId.get(cur.parentId) : undefined
  }
  return out.reverse()
}

/** Newest entry in a subtree, by file order: where "switch to this branch" should land. */
export function newestLeaf(tree: Tree, rootId: string): string {
  let best = rootId
  let bestOrder = tree.order.get(rootId) ?? -1
  const stack = [rootId]
  const seen = new Set<string>()
  while (stack.length > 0) {
    const id = stack.pop()!
    if (seen.has(id)) continue
    seen.add(id)
    const o = tree.order.get(id) ?? -1
    if (o > bestOrder) {
      best = id
      bestOrder = o
    }
    for (const c of tree.children.get(id) ?? []) stack.push(c.id)
  }
  return best
}

/** Where "continue from here" lands. navigateTree rewinds to just *before* a user message, so
 *  for one this walks its first-child chain to the end of that exchange (its reply).
 *  Undefined when the entry is missing or a user message has no reply yet. */
export function continueTarget(tree: Tree, entryId: string): string | undefined {
  const e = tree.byId.get(entryId)
  if (!e || messageRole(e) !== 'user') return e?.id
  let cur = e
  for (let next = tree.children.get(cur.id)?.[0]; next && next.type !== 'reset_boundary' && messageRole(next) !== 'user'; next = tree.children.get(cur.id)?.[0]) cur = next
  return cur === e ? undefined : cur.id
}

const messageRole = (e: Entry): string | undefined => (e.type === 'message' ? e.message.role : undefined)

/** Entries the transcript doesn't render (context notices, extension state, …). omp inserts
 *  them between a branch point and the next message, so each resend gets its own one. */
const isHidden = (e: Entry) => e.type === 'other' || e.type === 'custom_message' || e.type === 'custom' || e.type === 'artifacts_edited'

/** The visible branch point above an entry: its parent, skipping hidden entries. */
function branchPoint(tree: Tree, entry: Entry): string | null {
  let p = entry.parentId
  for (let e = p ? tree.byId.get(p) : undefined; e && isHidden(e); e = e.parentId ? tree.byId.get(e.parentId) : undefined) p = e.parentId
  return p
}

/** Same-role messages reached from the same branch point through hidden entries only. */
function descendantsOfRole(tree: Tree, from: string | null, role: string, out: string[]): void {
  for (const c of tree.children.get(from) ?? []) {
    if (messageRole(c) === role) out.push(c.id)
    else if (isHidden(c)) descendantsOfRole(tree, c.id, role, out)
  }
}

/** The alternatives a branch switcher cycles through, in file order. */
function siblingsOf(tree: Tree, entry: MessageEntry): Siblings {
  const ids: string[] = []
  descendantsOfRole(tree, branchPoint(tree, entry), entry.message.role, ids)
  ids.sort((a, b) => (tree.order.get(a) ?? 0) - (tree.order.get(b) ?? 0))
  return { index: Math.max(0, ids.indexOf(entry.id)), count: ids.length, ids }
}

type UserBlock = { type: 'text', text: string } | ImageBlock | AudioBlock | { type: 'other' }

export function textOf(content: string | readonly UserBlock[] | readonly ContentBlock[]): string {
  if (typeof content === 'string') return content
  let out = ''
  for (const b of content) if (b.type === 'text') out += b.text
  return out
}

function mediaOf(content: string | readonly UserBlock[]) {
  const media: { images: ImageBlock[], audio?: AudioBlock[] } = { images: [] }
  if (typeof content !== 'string') {
    for (const b of content) {
      if (b.type === 'image') media.images.push(b)
      else if (b.type === 'audio') (media.audio ??= []).push(b)
    }
  }
  return media
}

function assistantParts(content: readonly ContentBlock[], results: Map<ContentBlock, ToolResult>, entry: string, moves: readonly ArtifactMove[]): Part[] {
  const parts: Part[] = []
  for (const b of content) {
    switch (b.type) {
      case 'text':
        if (b.text) parts.push({ kind: 'text', text: b.text })
        break
      case 'thinking':
        if (b.thinking.trim()) parts.push({ kind: 'thinking', text: b.thinking })
        break
      case 'image':
        parts.push({ kind: 'image', data: b.data, mimeType: b.mimeType })
        break
      case 'toolCall': {
        const r = results.get(b)
        const status = r ? (r.isError ? 'error' : 'done') : 'running'
        const call: ToolView = { id: b.id, name: b.name, args: b.arguments, intent: b.intent, status, result: r }
        if (moves.length && (b.name === 'write' || b.name === 'edit')) {
          const targets = artifactTargets(call)
          if (targets.length) call.artifacts = targets.map(n => artifactAt(n, moves, entry))
        }
        parts.push({ kind: 'tool', call })
        break
      }
    }
  }
  return parts
}

const k = (n: number) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n).toLowerCase()
/** How omp's compaction methods read (plans/W44 §3.9); one it adds later reads as compacted. */
const COMPACTED: Record<string, string> = { remote: 'Compacted remotely', snapcompact: 'Snapcompacted', handoff: 'Handed off', soft: 'Compacted', spotlight: 'Compacted to the essentials', shake: 'Shook out heavy content', smolscan: 'Compacted' }

function event(e: Entry): { icon: string, text: string, memories?: { id: string, text: string }[], more?: More } | undefined {
  switch (e.type) {
    case 'model_change':
      if (e.role === 'prewalk') return { icon: 'i-lucide-cpu', text: `Prewalk handed off to ${e.model} at the first edit` }
      // omp's switch to a fallback model, and its revert (the same role, no `fallback`).
      if (e.role === 'fallback') return { icon: 'i-lucide-arrow-left-right', text: e.fallback ? `Switched to ${e.model}${e.fallback.reason ? `: ${e.fallback.reason}` : ''}` : `Back on ${e.model}` }
      return { icon: 'i-lucide-cpu', text: `Model: ${e.model}` }
    case 'thinking_level_change':
      return e.thinkingLevel ? { icon: 'i-lucide-brain', text: `Thinking: ${e.thinkingLevel}` } : undefined
    case 'compaction': {
      // 0 before: a model that doesn't report its usage.
      const tokens = e.tokensAfter === undefined ? e.tokensBefore && `${k(e.tokensBefore)} tokens before` : e.tokensBefore ? `${k(e.tokensBefore)} → ${k(e.tokensAfter)} tokens` : `${k(e.tokensAfter)} tokens now`
      return {
        icon: 'i-lucide-shrink',
        text: `${(e.method && COMPACTED[e.method]) || 'Context compacted'}${tokens ? ` · ${tokens}` : ''} · the model now sees a summary of what is above${e.firstKeptEntryId ? ' "Kept from here"' : ''}`,
        ...(e.summary.trim() && { more: { label: 'Read the summary', text: e.summary, markdown: true } }),
      }
    }
    case 'reset_boundary':
      return { icon: 'i-lucide-history', text: 'Context cleared · earlier messages are outside the model’s context' }
    case 'branch_summary':
      return { icon: 'i-lucide-git-branch', text: 'Summary of the abandoned branch', ...(e.summary.trim() && { more: { label: 'Read it', text: e.summary, markdown: true } }) }
    case 'ttsr_injection':
      return e.injectedRules.length ? { icon: 'i-lucide-scroll-text', text: `${e.injectedRules.length === 1 ? 'Rule' : 'Rules'} applied: ${e.injectedRules.join(', ')} · omp dropped the reply and tried again` } : undefined
    case 'custom': {
      if (e.customType === 'shake-delta-v1') {
        const m = e.data.marker
        if (!m) return undefined
        const only = (kind: string) => e.data.ops.every(o => o.kind === kind)
        // omp's count of freed thinking can be far off what its provider counts (plans/W83 §1).
        if (only('thinking')) return { icon: 'i-lucide-shrink', text: 'Dropped thinking · the model no longer sees it' }
        const what = only('images') ? 'pictures' : 'old tool output'
        return { icon: 'i-lucide-shrink', text: `Dropped ${what} · ${k(m.tokensBefore)} → ${k(Math.max(0, m.tokensBefore - m.tokensFreed))} tokens · the model no longer sees it` }
      }
      if (e.customType !== 'memory_recall') return undefined
      const n = e.data.memories.length
      return n ? { icon: 'i-lucide-brain-circuit', text: `Started with ${n} ${n === 1 ? 'memory' : 'memories'}`, memories: e.data.memories.map(m => ({ id: m.id, text: turnText(m.text) })) } : undefined
    }
    default:
      return undefined
  }
}

/** Equal as JSON data. Shared objects (an entry's arguments, a result's content) match at once. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a)
  return ka.length === Object.keys(b).length && ka.every(k => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}

/**
 * Transcript items for the active path. Tool results pair with calls by id (adjacency isn't
 * enough on a branched path). The model/thinking entries every session opens with are hidden.
 * An item equal to one in `prev` (by entry id) is that object, and when all of them are, `prev`
 * itself: a sync or a branch switch re-renders only what it changed.
 */
export function buildItems(tree: Tree, leafId: string | null, prev?: Item[], moves: readonly ArtifactMove[] = []): Item[] {
  const path = activePath(tree, leafId, true)
  // Providers sometimes start again at call_1 after a restart.
  const pending = new Map<string, ContentBlock>()
  const results = new Map<ContentBlock, ToolResult>()
  /** Background `task` calls whose agents have ended, by call id, and each agent's answer. */
  const jobs = new Map<string, unknown[]>()
  const outputs = new Map<string, string>()
  /** Where the newest compaction on the path starts keeping messages as they are. */
  let kept: { from: string, by: string } | undefined
  for (const e of path) {
    if (e.type === 'message' && e.message.role === 'assistant') {
      for (const b of e.message.content) if (b.type === 'toolCall') pending.set(b.id, b)
    }
    else if (e.type === 'message' && e.message.role === 'toolResult') {
      const call = pending.get(e.message.toolCallId)
      if (call) {
        results.set(call, { content: e.message.content, details: e.message.details, isError: e.message.isError })
        pending.delete(e.message.toolCallId)
      }
      if (e.message.toolName === 'wait' || e.message.toolName === 'task') taskOutputs(textOf(e.message.content), outputs)
    }
    else if (e.type === 'custom' && e.customType === 'job_result') jobs.set(e.toolCallId, e.progress)
    else if (e.type === 'custom_message' && e.customType === 'async-result') taskOutputs(e.content, outputs)
    else if (e.type === 'compaction') kept = e.firstKeptEntryId ? { from: e.firstKeptEntryId, by: e.id } : undefined
  }
  const items: Item[] = []
  const documents = new Map<string, DocumentRange>()
  let waiting: { id: string, user: Extract<Item, { kind: 'user' }> } | undefined
  function advance(next: DocumentRange) {
    const range = documents.get(next.id)
    if (range?.mode === 'progressive' && range.end === next.start && range.size === next.size && range.path === next.path) range.end = next.end
  }
  let seenMessage = false
  /** The last mode change on the path, and the last goal end shown (by goal and status). */
  let lastMode: string | undefined
  let goalShown: string | undefined
  for (const e of path) {
    // Its id is no entry's: rewind looks past it (`entryAfter`).
    if (e.id === kept?.from) items.push({ kind: 'event', entryId: `${kept.by}:kept`, icon: 'i-lucide-scissors-line-dashed', text: 'Kept from here · the model sees what is above as a summary' })
    if (e.type === 'message') {
      const m = e.message
      if (m.role === 'user') {
        seenMessage = true
        const raw = textOf(m.content)
        const marker = DOCUMENT_MARKER.exec(raw)
        const { text, files } = splitAttachments(marker ? raw.slice(0, marker.index) : raw)
        const user: Extract<Item, { kind: 'user' }> = { kind: 'user', entryId: e.id, text, ...mediaOf(m.content), files, siblings: siblingsOf(tree, e), time: e.timestamp }
        const paths = /(?:^|\n\n)File paths only: (\[.*\])$/.exec(text)
        if (paths) {
          try {
            const list: unknown = JSON.parse(paths[1]!)
            if (Array.isArray(list) && list.length && list.every(f => typeof f === 'string')) {
              user.text = text.slice(0, paths.index)
              user.files = list
              user.read = Object.fromEntries(list.map(f => [f, { kind: 'file', pathOnly: true }]))
            }
          }
          catch { /* Ordinary prose, not a path list. */ }
        }
        items.push(user)
        waiting = marker ? { id: marker[1]!, user } : undefined
        if (marker) user.documentMissing = true
      }
      else if (m.role === 'toolResult' && m.toolName === 'read_attachment' && !m.isError) {
        const range = DocumentRange.safeParse(m.details?.documentRange)
        if (range.success) advance(range.data)
      }
      else if (m.role === 'fileMention') {
        const user = items.at(-1)
        if (user?.kind === 'user') user.read = { ...user.read, ...Object.fromEntries(m.files.map(f => [f.path, { kind: f.kind, lines: f.lines }])) }
      }
      else if (m.role === 'bashExecution') {
        seenMessage = true
        const shell = {
          output: m.output, exitCode: m.exitCode, cancelled: m.cancelled, truncated: m.truncated,
          excluded: m.excludeFromContext, artifactId: m.truncated ? m.meta?.truncation.artifactId : undefined,
        }
        items.push({ kind: 'event', entryId: e.id, icon: 'i-lucide-square-terminal', text: m.command, shell })
      }
      else if (m.role === 'assistant') {
        seenMessage = true
        items.push({
          kind: 'assistant',
          entryId: e.id,
          parts: assistantParts(m.content, results, e.id, moves),
          model: m.model,
          error: m.stopReason === 'error' ? (m.errorMessage ?? 'The model returned an error.') : undefined,
          // shortcut: providers word it differently; the status, else their usual words.
          ...(m.stopReason === 'error' && (m.errorStatus === 429 || /usage limit|rate.?limit|quota|too many requests/i.test(m.errorMessage ?? '')) && { limited: true }),
          aborted: m.stopReason === 'aborted',
          siblings: siblingsOf(tree, e),
          time: e.timestamp,
        })
      }
      continue
    }
    if (e.type === 'artifacts_edited') {
      items.push({ kind: 'event', entryId: e.id, icon: 'i-lucide-pencil-line', text: `You edited ${e.names.map(n => titleOf(n)).join(', ')}` })
      continue
    }
    if (e.type === 'custom_message') {
      if (e.customType === 'async-result') continue
      if (e.customType === 'ompi-document') {
        if (waiting?.id === e.details.id) {
          const { user } = waiting
          delete user.documentMissing
          const reads: Record<string, FileRead> = Object.assign(Object.create(null), user.read)
          for (const file of e.details.files) {
            if (e.details.continued) advance(file)
            else if (file.start === 0) {
              const range = { ...file }
              documents.set(range.id, range)
              if (!user.files.includes(file.path)) user.files.push(file.path)
              reads[file.path] = { kind: 'file', document: range }
            }
          }
          user.read = reads
          waiting = undefined
        }
        continue
      }
      if (e.customType === 'ompi-attachments') {
        const user = items.findLast(item => item.kind === 'user')
        for (const path of e.details.paths) {
          const file = user?.read?.[path]
          if (file?.kind === 'partial') file.kind = 'file'
        }
        continue
      }
      if (e.customType === 'btw-inject') {
        seenMessage = true
        items.push({ kind: 'event', entryId: e.id, icon: 'i-lucide-message-circle-question', text: `btw → main: ${textOf(e.content)}` })
        continue
      }
      if (e.customType === 'lsp-late-diagnostic') {
        for (const f of e.details.files) items.push({ kind: 'event', entryId: `${e.id}:${f.path}`, icon: f.errored ? 'i-lucide-circle-x' : 'i-lucide-triangle-alert', text: `Problems in ${f.path}: ${f.summary}`, ...(f.messages.length && { more: { label: 'Show them', text: f.messages.join('\n') } }) })
        continue
      }
      if (e.customType === 'advisor') {
        if (e.details.notes.length) items.push({ kind: 'event', entryId: e.id, icon: 'i-lucide-eye', text: 'Advisor', advice: e.details.notes })
        continue
      }
      if (e.customType === 'ompi-project') {
        const rows = [['Folder added', 'i-lucide-folder-plus', e.details.added], ['Folder removed', 'i-lucide-folder-minus', e.details.removed], ['Folder not found, left out', 'i-lucide-folder-x', e.details.missing]] as const
        for (const [what, icon, list] of rows) {
          for (const d of list) items.push({ kind: 'event', entryId: `${e.id}:${icon}:${d}`, icon, text: `${what}: ${d}` })
        }
        continue
      }
      if (e.customType === 'ompi-plugin') {
        const failed = e.details.errors.length > 0
        items.push({ kind: 'event', entryId: e.id, icon: failed ? 'i-lucide-puzzle' : 'i-lucide-plug-zap', text: failed ? `Turned on ${e.details.name}; it didn't load: ${e.details.errors.join('; ')}` : `Turned on ${e.details.name}; it loaded` })
        continue
      }
      items.push(e.customType === 'session-move'
        ? { kind: 'event', entryId: e.id, icon: 'i-lucide-folder-input', text: `Moved to ${e.details.cwd}`, folder: e.details.cwd }
        : { kind: 'event', entryId: e.id, icon: 'i-lucide-mail', text: e.details.message, from: e.details.from })
      continue
    }
    // Plan mode on and off; a goal journals each change of it, and only its end shows (§3.2).
    if (e.type === 'mode_change') {
      const g = e.data?.goal
      const end = g && goalEnd(g)
      if (end && goalShown !== `${g.id}:${g.status}`) {
        goalShown = `${g.id}:${g.status}`
        items.push({ kind: 'event', entryId: e.id, ...end })
      }
      else if (e.mode === 'plan' || (e.mode === 'none' && lastMode === 'plan')) items.push({ kind: 'event', entryId: e.id, icon: 'i-lucide-map', text: e.mode === 'plan' ? 'Plan mode on' : 'Plan mode off' })
      lastMode = e.mode
      continue
    }
    if (!seenMessage && (e.type === 'model_change' || e.type === 'thinking_level_change')) continue
    const ev = event(e)
    if (ev) items.push({ kind: 'event', entryId: e.id, ...ev })
  }
  markWaits(items)
  if (jobs.size) attachReviews(items, jobs, outputs)
  if (!prev) return items
  const before = new Map(prev.map(i => [i.entryId, i]))
  let reused = 0
  items.forEach((item, i) => {
    const old = before.get(item.entryId)
    if (old && same(old, item)) {
      items[i] = old
      if (prev[i] === old) reused++
    }
  })
  return reused === items.length && items.length === prev.length ? prev : items
}

/** Render prior contexts only on request, pairing tools separately across each reset. */
export function earlierItems(tree: Tree, boundary: Entry): Item[] {
  const segments: Item[][] = []
  const seen = new Set<string>()
  let reset: Entry | undefined = boundary
  while (reset?.type === 'reset_boundary' && reset.parentId && !seen.has(reset.id)) {
    seen.add(reset.id)
    const items = buildItems(tree, reset.parentId)
    segments.push(items)
    reset = items[0] && tree.byId.get(items[0].entryId)
  }
  return segments.length === 1 ? segments[0]! : segments.reverse().flat()
}

/** A saved conversation's `wait` that is still waiting has no report: omp writes one when it
 *  returns. It waits on the jobs the agent started and hasn't seen end, so those are named on it
 *  (its row then reads "Running sleep 150"): calls that went to the background, less the jobs a
 *  wait since reported finished. */
function markWaits(items: Item[]): void {
  const open = new Map<string, string>()
  for (const item of items) {
    if (item.kind !== 'assistant') continue
    for (const p of item.parts) {
      if (p.kind !== 'tool') continue
      const c = p.call
      const job = c.result?.details?.async as { state?: unknown, jobId?: unknown } | undefined
      if (typeof job?.jobId === 'string' && job.state === 'running') open.set(job.jobId, typeof c.args.command === 'string' ? c.args.command : c.intent ?? c.name)
      const reported = c.name === 'wait' && Array.isArray(c.result?.details?.jobs) ? c.result.details.jobs as { id?: unknown, status?: unknown }[] : []
      for (const j of reported) if (j.status !== 'running' && typeof j.id === 'string') open.delete(j.id)
      if (c.name === 'wait' && c.status === 'running' && open.size) c.waitsOn = [...open.values()]
    }
  }
}

/** A `task` call that started omp's reviewers gets their review, from the `job_result` omp saved
 *  when they ended. */
function attachReviews(items: Item[], jobs: ReadonlyMap<string, unknown[]>, outputs: ReadonlyMap<string, string>): void {
  for (const item of items) {
    if (item.kind !== 'assistant') continue
    for (const p of item.parts) {
      if (p.kind !== 'tool' || p.call.name !== 'task') continue
      const progress = jobs.get(p.call.id)
      const review = progress && reviewOf(progress, outputs)
      if (review) p.call.review = review
    }
  }
}

export interface RewindPlan {
  /** Where `navigate_tree` goes. */
  target: string
  /** Messages that leave the active branch (they stay in the tree). */
  drops: number
  /** The target is a user message: omp moves to just before it and hands its text back. */
  draft: boolean
}

/** What "Rewind to here" on `items[index]` does. On a user message, that message goes too and
 *  its text returns to the composer. On a reply, the conversation keeps the reply and ends
 *  there: the target is the entry just before the next item. Undefined when nothing would go. */
export function rewindPlan(tree: Tree, items: readonly Item[], index: number): RewindPlan | undefined {
  const item = items[index]
  if (!item || item.kind === 'event') return undefined
  const after = items.slice(index + 1).filter(i => i.kind !== 'event').length
  if (item.kind === 'user') return { target: item.entryId, drops: after + 1, draft: true }
  const target = entryAfter(tree, items, index)?.parentId
  return after > 0 && target ? { target, drops: after, draft: false } : undefined
}

/** The entry of the first item after `index` that has one (a "Kept from here" row has none). */
function entryAfter(tree: Tree, items: readonly Item[], index: number): Entry | undefined {
  for (let i = index + 1; i < items.length; i++) {
    const e = tree.byId.get(items[i]!.entryId)
    if (e) return e
  }
  return undefined
}

/** The indices `rewindPlan` has a plan for, in one pass from the end. */
export function rewindable(tree: Tree, items: readonly Item[]): ReadonlySet<number> {
  const out = new Set<number>()
  let after = 0
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!
    if (item.kind === 'event') continue
    if (item.kind === 'user' || (after > 0 && entryAfter(tree, items, i)?.parentId)) out.add(i)
    after++
  }
  return out
}

/** Labels by target entry id; later label entries win, an absent label removes it. */
export function labels(entries: readonly Entry[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const e of entries) {
    if (e.type !== 'label') continue
    if (e.label) out.set(e.targetId, e.label)
    else out.delete(e.targetId)
  }
  return out
}

/** The last `mode_change` on the active path decides whether plan mode should be on. */
export function planModeOnPath(tree: Tree, leafId: string | null): { enabled: boolean, planFilePath?: string } {
  const path = activePath(tree, leafId)
  for (let i = path.length - 1; i >= 0; i--) {
    const e = path[i]!
    if (e.type === 'mode_change') return e.mode === 'plan' ? { enabled: true, planFilePath: e.data?.planFilePath } : { enabled: false }
  }
  return { enabled: false }
}

/** The plan proposed since the last user message on the active path: the newest `propose` result. */
export function proposedPlanOnPath(tree: Tree, leafId: string | null): ProposedPlan | undefined {
  const path = activePath(tree, leafId, true)
  for (let i = path.length - 1; i >= 0; i--) {
    const e = path[i]!
    if (e.type !== 'message') continue
    if (e.message.role === 'user') return undefined
    if (e.message.role !== 'toolResult' || e.message.isError) continue
    const plan = ProposeDetails.safeParse(e.message.details).data
    if (plan) return plan
  }
  return undefined
}

/** Plan slug from `local://<slug>-plan.md`. */
export const planSlug = (planFilePath: string): string | undefined => /^local:\/\/(.+)-plan\.md$/.exec(planFilePath)?.[1]

/** One block of the transcript: a user message, an event, or a reply, which is every assistant
 *  message in a row. omp writes each step of a reply (each round of tool calls) as its own
 *  message; shown apart, one answer reads as many. `start` is the first item's index. */
export interface ItemGroup { id: string, role: 'user' | 'assistant', start: number, steps: Item[] }

/** A group equal to one in `prev` (same id, role, start and step objects) is that object, and
 *  when all of them are, `prev` itself. */
export function groupItems(items: readonly Item[], prev?: ItemGroup[]): ItemGroup[] {
  const out: ItemGroup[] = []
  items.forEach((item, i) => {
    const last = out.at(-1)
    if (item.kind === 'assistant' && last?.steps.at(-1)?.kind === 'assistant') {
      last.steps.push(item)
      return
    }
    out.push({ id: item.kind === 'event' ? `ev-${item.entryId}` : item.entryId, role: item.kind === 'user' ? 'user' : 'assistant', start: i, steps: [item] })
  })
  if (!prev) return out
  const before = new Map(prev.map(g => [g.id, g]))
  let reused = 0
  out.forEach((g, i) => {
    const old = before.get(g.id)
    if (old && old.role === g.role && old.start === g.start && old.steps.length === g.steps.length && old.steps.every((s, k) => s === g.steps[k])) {
      out[i] = old
      if (prev[i] === old) reused++
    }
  })
  return reused === out.length && out.length === prev.length ? prev : out
}

/** Where a step sits in its block, for spacing and which step carries the header and actions. */
export type StepPlace = 'only' | 'first' | 'middle' | 'last'
export function stepPlace(k: number, count: number, continues = false): StepPlace {
  const end = k === count - 1 && !continues
  if (k === 0) return end ? 'only' : 'first'
  return end ? 'last' : 'middle'
}
