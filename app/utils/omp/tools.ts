// What a tool call shows: omp's tool names and argument shapes, so cards don't need to know them.
import type { Part, ToolView } from './transcript'

const ICONS: Record<string, string> = {
  bash: 'i-lucide-square-terminal',
  read: 'i-lucide-file-text',
  write: 'i-lucide-file-plus',
  edit: 'i-lucide-file-pen',
  grep: 'i-lucide-text-search',
  glob: 'i-lucide-folder-search',
  find: 'i-lucide-search-code',
  task: 'i-lucide-users',
  todo: 'i-lucide-list-checks',
  web_search: 'i-lucide-globe',
  browser: 'i-lucide-app-window',
  eval: 'i-lucide-code',
  ask: 'i-lucide-message-circle-question',
  lsp: 'i-lucide-braces',
}

export interface DiffLine {
  text: string
  kind: 'add' | 'del' | 'ctx'
}

export interface ToolCallView {
  icon: string
  /** One line: the command, path, pattern, query or URL. */
  subject: string
  /** A shell command to show as `$ …`. */
  command?: string
  /** File content a `write` creates. */
  content?: string
  diff?: DiffLine[]
  output: string
  /** Raw arguments, for tools with no dedicated view. */
  rawArgs?: Record<string, unknown>
  /** The row's sentence: `verb subject after`, e.g. "Edited app.vue" or "Opened x in the browser". */
  verb: string
  after?: string
  /** Lines an edit added and removed. */
  added?: number
  removed?: number
}

/** [while running, once done] per tool. Unknown tools read as their name. */
const VERBS: Record<string, [string, string, string?]> = {
  read: ['Reading', 'Read'],
  write: ['Writing', 'Wrote'],
  edit: ['Editing', 'Edited'],
  bash: ['Running', 'Ran'],
  grep: ['Searching for', 'Searched for'],
  glob: ['Finding', 'Found'],
  find: ['Finding', 'Found'],
  web_search: ['Searching the web for', 'Searched the web for'],
  browser: ['Opening', 'Opened', 'in the browser'],
  task: ['Running a task:', 'Ran a task:'],
  todo: ['Updating the to-do list', 'Updated the to-do list'],
  ask: ['Asking', 'Asked'],
  eval: ['Running code', 'Ran code'],
  lsp: ['Asking the language server', 'Asked the language server'],
  wait: ['Waiting for the agents', 'Waited for the agents'],
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

/** omp's edit diffs number each line: `-12|old`, `+12|new`. */
export function parseDiff(diff: string): DiffLine[] {
  return diff.split('\n').map(l => ({ text: l, kind: /^\s*-\d+\|/.test(l) ? 'del' : /^\s*\+\d+\|/.test(l) ? 'add' : 'ctx' }))
}

/** omp's edit tool takes a patch whose sections open with `[path#hash]`: the first path, or
 *  "a.ts and 2 more" when it touches several files. */
function patchPath(input: string | undefined): string | undefined {
  const paths = [...new Set([...(input ?? '').matchAll(/^\[([^\]#\n]+)#[^\]\n]*\]$/gm)].map(m => m[1]!))]
  if (!paths.length) return undefined
  return paths.length === 1 ? paths[0] : `${paths[0]} and ${paths.length - 1} more`
}

/** [while running, once done] per `todo` op: the row says what changed, not "Updated the list". */
const TODO_VERBS: Record<string, [string, string]> = {
  init: ['Planning', 'Planned'],
  append: ['Adding', 'Added'],
  start: ['Starting', 'Started'],
  done: ['Finishing', 'Finished'],
  drop: ['Dropping', 'Dropped'],
  rm: ['Removing', 'Removed'],
  view: ['Reading the to-do list', 'Read the to-do list'],
}

/** omp's todo tool names tasks in `task` (one or several), else `items`; `init` may pass phases
 *  as `list: [{ phase, items }]`. One task reads as itself, several as a count. */
function todoRow(a: Record<string, unknown>, running: boolean): { verb: string, subject: string } | undefined {
  const verbs = TODO_VERBS[str(a.op) ?? '']
  if (!verbs) return undefined
  const named = [a.task].flat().filter((t): t is string => typeof t === 'string')
  const listed = Array.isArray(a.list) ? a.list.flatMap(p => (Array.isArray(p?.items) ? p.items : [])) : []
  const tasks = named.length ? named : Array.isArray(a.items) ? a.items.filter((t): t is string => typeof t === 'string') : listed
  const subject = a.op === 'view' ? '' : tasks.length === 1 ? tasks[0]! : tasks.length ? `${tasks.length} tasks` : str(a.phase) ?? ''
  return { verb: verbs[running ? 0 : 1], subject }
}

export function toolCallView(call: ToolView): ToolCallView {
  const a = call.args
  const diff = str(call.result?.details?.diff)
  const lines = diff ? parseDiff(diff) : undefined
  const verbs = VERBS[call.name]
  const running = call.status === 'running'
  const todo = call.name === 'todo' ? todoRow(a, running) : undefined
  // Agents write to each other at `agent://<name>`: that is a message, not a file.
  const peer = call.name === 'write' ? /^agent:\/\/([^?]+)/.exec(str(a.path) ?? '')?.[1] : undefined
  if (peer) {
    return { verb: running ? 'Sending a message to' : 'Sent a message to', icon: 'i-lucide-send', subject: peer, content: str(a.content), output: '' }
  }
  return {
    verb: todo?.verb ?? (verbs ? verbs[running ? 0 : 1] : running ? `Running ${call.name}` : call.name),
    after: verbs?.[2],
    added: lines?.filter(l => l.kind === 'add').length,
    removed: lines?.filter(l => l.kind === 'del').length,
    icon: ICONS[call.name] ?? 'i-lucide-wrench',
    subject: todo?.subject ?? str(a.command) ?? str(a.path) ?? patchPath(str(a.input)) ?? str(call.result?.details?.path) ?? str(a.pattern) ?? str(a.query) ?? str(a.url) ?? call.intent ?? '',
    command: call.name === 'bash' ? str(a.command) : undefined,
    content: call.name === 'write' ? str(a.content) : undefined,
    diff: lines,
    output: call.result?.content.map(b => (b.type === 'text' ? b.text : '')).join('') ?? '',
    rawArgs: ['bash', 'write', 'edit'].includes(call.name) ? undefined : a,
  }
}

/** The streaming turn's status line (QoL1 §3.6): the newest running tool's sentence ("Reading
 *  src/app.vue", "Running bun test"), else "Writing" while reply text arrives, else "Thinking".
 *  One line, at most 80 characters: it scrambles letter by letter on a change. */
export function liveStatus(parts: readonly Part[]): string {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]!
    if (p.kind !== 'tool' || p.call.status !== 'running') continue
    const v = toolCallView(p.call)
    const line = [v.verb, v.subject.split('\n', 1)[0], v.after].filter(Boolean).join(' ')
    return line.length > 80 ? `${line.slice(0, 79)}…` : line
  }
  return parts.at(-1)?.kind === 'text' ? 'Writing' : 'Thinking'
}
