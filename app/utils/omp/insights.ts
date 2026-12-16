// What the side panel derives from a session's entries: files the agent changed, the browser's
// activity, and search over the tree. All pure, over the parsed entries.
import { editTargets } from './artifacts'
import type { Entry, ImageBlock } from './schema'
import { parseDiff } from './tools'
import { textOf } from './transcript'
import type { Item, ItemGroup } from './transcript'

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

// ── Changed files ────────────────────────────────────────────────────────────────────────

export type ChangeKind = 'modified' | 'created' | 'deleted' | 'moved'

export interface ChangedFile {
  path: string
  kind: ChangeKind
  /** For a move: where the file was before. */
  from?: string
  adds: number
  dels: number
  /** Successful tool calls that touched it. */
  changes: number
  /** The assistant message that made the latest change, to reveal it in the transcript. */
  entryId: string
  /** Only the turn review keeps the individual patches, in execution order. */
  edits?: Change[]
}

interface Change { path: string, kind: ChangeKind, from?: string, adds: number, dels: number, diff?: string, content?: string }

function countDiff(diff: string | undefined): { adds: number, dels: number } {
  let adds = 0
  let dels = 0
  if (diff) {
    for (const l of parseDiff(diff)) {
      if (l.kind === 'add') adds++
      else if (l.kind === 'del') dels++
    }
  }
  return { adds, dels }
}

/** One `edit` result's file (omp puts several under `perFileResults`). */
function editChange(d: Rec): Change | undefined {
  const path = str(d.move) ?? str(d.path)
  if (!path || d.errorKind !== undefined) return undefined
  const op = str(d.op)
  const from = str(d.sourcePath)
  const kind: ChangeKind = op === 'delete' ? 'deleted' : op === 'create' ? 'created' : from && from !== path ? 'moved' : 'modified'
  const diff = str(d.diff)
  return { path, kind, ...(kind === 'moved' ? { from } : {}), diff, ...countDiff(diff) }
}

/** Changes one tool result made. `args` are its call's arguments. */
export function changesOf(toolName: string, details: Rec | undefined, args: Rec | undefined, isError: boolean): Change[] {
  if (!details || details.__synthetic) return []
  // A command or cell that failed still changed the files it lists.
  if (toolName === 'bash' || toolName === 'eval') return Array.isArray(details.changes) ? details.changes.filter(isRec).flatMap(d => editChange(d) ?? []) : []
  if (isError) return []
  if (toolName === 'edit' || toolName === 'ast_edit') {
    // An edit of omp's internal files only (plans, artifacts: `local://…`) changes no project file.
    const path = str(args?.path)
    const targets = [...(typeof args?.input === 'string' ? editTargets(args.input) : []), ...(path ? [path] : [])]
    if (targets.length && targets.every(t => t.includes('://'))) return []
    const per = Array.isArray(details.perFileResults) ? details.perFileResults.filter(isRec) : [details]
    return per.flatMap(d => editChange(d) ?? [])
  }
  if (toolName === 'write') {
    // `write` also drives omp's internal URLs (plans, messages, processes); those touch no file.
    const path = str(details.resolvedPath)
    const raw = str(args?.path) ?? ''
    if (!path || details.touchesNoFiles || details.xdev || raw.includes('://')) return []
    const content = str(args?.content) ?? ''
    return [{ path, kind: 'created', content, adds: content ? content.replace(/\n$/, '').split('\n').length : 0, dels: 0 }]
  }
  return []
}

function record(files: Map<string, ChangedFile>, c: Change, entryId: string, review: boolean) {
  const prev = files.get(c.path) ?? (c.from ? files.get(c.from) : undefined)
  // Reinserting puts the latest edit last. Creating then deleting leaves nothing to review.
  if (prev) files.delete(prev.path)
  if (prev?.kind === 'created' && c.kind === 'deleted') return
  const kind = !prev || c.kind === 'deleted'
    ? c.kind
    : prev.kind === 'created' || prev.kind === 'moved' ? prev.kind : 'modified'
  const file: ChangedFile = {
    path: c.path, kind,
    ...(kind === 'moved' ? { from: prev?.from ?? c.from } : {}),
    adds: (prev?.adds ?? 0) + c.adds,
    dels: (prev?.dels ?? 0) + c.dels,
    changes: (prev?.changes ?? 0) + 1,
    entryId,
  }
  if (review) {
    file.edits = prev?.edits ?? []
    file.edits.push(c)
  }
  files.set(c.path, file)
}

/** Only the last reply block gets a review. An event can split a turn into several blocks. */
export function reviewSteps(items: readonly Item[], group: ItemGroup): Item[] | undefined {
  if (group.steps[0]?.kind !== 'assistant') return
  const end = group.start + group.steps.length
  let next = end
  while (items[next]?.kind === 'event') next++
  if (items[next]?.kind === 'assistant') return
  if (items[group.start - 1]?.kind !== 'event') return group.steps
  let start = group.start
  while (start && items[start - 1]?.kind !== 'user') start--
  return items.slice(start, end)
}

/** Read the recorded results, never the current working tree. */
export function reviewFiles(steps: readonly Item[]): ChangedFile[] {
  let files: Map<string, ChangedFile> | undefined
  for (const step of steps) {
    if (step.kind !== 'assistant') continue
    for (const part of step.parts) {
      if (part.kind !== 'tool' || !part.call.result) continue
      const { name, result, args, status } = part.call
      for (const c of changesOf(name, result.details, args, status === 'error')) {
        files ??= new Map()
        record(files, c, step.entryId, true)
      }
    }
  }
  return files ? [...files.values()] : []
}

/** Files changed along `path` (the active branch), most recently changed first. A file written
 *  after earlier edits counts as modified; one created and then edited stays created. */
export function changedFiles(path: Entry[]): ChangedFile[] {
  const calls = new Map<string, { args: Rec, entryId: string }>()
  const byPath = new Map<string, ChangedFile>()
  for (const e of path) {
    if (e.type !== 'message') continue
    const m = e.message
    if (m.role === 'assistant') {
      for (const b of m.content) if (b.type === 'toolCall') calls.set(b.id, { args: b.arguments, entryId: e.id })
      continue
    }
    if (m.role !== 'toolResult') continue
    const callOf = calls.get(m.toolCallId)
    for (const c of changesOf(m.toolName, m.details, callOf?.args, m.isError)) {
      record(byPath, c, callOf?.entryId ?? e.id, false)
    }
  }
  return [...byPath.values()].reverse()
}

// ── Browser ──────────────────────────────────────────────────────────────────────────────

export interface BrowserShot { image: ImageBlock, entryId: string }
export interface BrowserActivity {
  /** URLs the agent opened or navigated to, oldest first, without repeats. */
  urls: string[]
  /** The newest screenshot of each tab, by the tab's name, and the assistant message that asked
   *  for it (plans/W20-sidebar-tabs.md §6, W20.0 (a)). */
  shots: Record<string, BrowserShot>
  /** Browser results on the path: a new one may have opened or closed a tab. */
  results: number
}

/** `statusEvents` of an eval result's cells that came from the browser prelude. */
function browserEvents(details: Rec | undefined): string[] {
  const cells = Array.isArray(details?.cells) ? details.cells.filter(isRec) : []
  return cells.flatMap(c => (Array.isArray(c.statusEvents) ? c.statusEvents.filter(isRec) : []))
    .filter(ev => ev.op === 'browser')
    .map(ev => str(ev.detail) ?? '')
}

const URL_IN = /\bhttps?:\/\/\S+/

/** Browser use is code in omp's `eval` tool; each browser call leaves a status event naming its
 *  tab (`one.screenshot({…})`), and the screenshots come back as images in the result, in the
 *  order of those events. omp's `browser` tool names its tab in the details. */
export function browserActivity(path: Entry[]): BrowserActivity {
  const urls: string[] = []
  const shots: Record<string, BrowserShot> = {}
  let results = 0
  let caller = ''
  for (const e of path) {
    if (e.type !== 'message') continue
    if (e.message.role === 'assistant') caller = e.id
    if (e.message.role !== 'toolResult') continue
    const m = e.message
    const direct = m.toolName === 'browser'
    const events = direct ? [] : browserEvents(m.details)
    if (!direct && !events.length) continue
    results++
    for (const ev of events) {
      const url = URL_IN.exec(ev)?.[0]
      if (url && !urls.includes(url)) urls.push(url)
    }
    // ponytail: a tab is named up to its first dot, so a name with a dot in it is cut there;
    // and an image with no `screenshot` event of its own (one taken in a `run` body) goes
    // unattributed, or shifts the pairing. Pair by something sturdier if omp records one.
    const tabs = direct ? [] : events.filter(ev => ev.includes('.screenshot(')).map(ev => ev.slice(0, ev.indexOf('.')))
    const name = direct ? str((m.details as Rec | undefined)?.name) ?? 'main' : undefined
    m.content.filter(b => b.type === 'image').forEach((image, k) => {
      const tab = name ?? tabs[k]
      if (tab && image.type === 'image') shots[tab] = { image, entryId: caller || e.id }
    })
  }
  return { urls, shots, results }
}

// ── Search ───────────────────────────────────────────────────────────────────────────────

export interface TreeHit {
  entryId: string
  role: 'user' | 'assistant'
  /** The matching line, trimmed around the match. */
  snippet: string
}

function snippet(text: string, at: number, len: number, width = 80): string {
  const start = Math.max(0, at - Math.floor((width - len) / 2))
  const s = text.slice(start, start + width).replace(/\s+/g, ' ').trim()
  return `${start > 0 ? '…' : ''}${s}${start + width < text.length ? '…' : ''}`
}

/** User and assistant messages among `entries` (the conversation as it stands, the turns the
 *  page let go of too) whose text or label contains `query`, case-insensitively, in order. */
export function searchEntries(entries: readonly Entry[], labels: ReadonlyMap<string, string>, query: string, limit = 200): TreeHit[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const hits: TreeHit[] = []
  for (const e of entries) {
    if (e.type !== 'message') continue
    const id = e.id
    const role = e.message.role
    if (role !== 'user' && role !== 'assistant') continue
    const text = textOf(e.message.content)
    const label = labels.get(id) ?? ''
    const at = text.toLowerCase().indexOf(q)
    if (at >= 0) hits.push({ entryId: id, role, snippet: snippet(text, at, q.length) })
    else if (label.toLowerCase().includes(q)) hits.push({ entryId: id, role, snippet: `Label: ${label}` })
    if (hits.length >= limit) break
  }
  return hits
}
