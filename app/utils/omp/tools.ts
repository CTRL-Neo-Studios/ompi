// What a tool call shows: omp's tool names and argument shapes, so cards don't need to know them.
import type { ToolView } from './transcript'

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
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

/** omp's edit diffs number each line: `-12|old`, `+12|new`. */
export function parseDiff(diff: string): DiffLine[] {
  return diff.split('\n').map(l => ({ text: l, kind: /^\s*-\d+\|/.test(l) ? 'del' : /^\s*\+\d+\|/.test(l) ? 'add' : 'ctx' }))
}

export function toolCallView(call: ToolView): ToolCallView {
  const a = call.args
  const diff = str(call.result?.details?.diff)
  return {
    icon: ICONS[call.name] ?? 'i-lucide-wrench',
    subject: str(a.command) ?? str(a.path) ?? str(a.pattern) ?? str(a.query) ?? str(a.url) ?? call.intent ?? '',
    command: call.name === 'bash' ? str(a.command) : undefined,
    content: call.name === 'write' ? str(a.content) : undefined,
    diff: diff ? parseDiff(diff) : undefined,
    output: call.result?.content.map(b => (b.type === 'text' ? b.text : '')).join('') ?? '',
    rawArgs: ['bash', 'write', 'edit'].includes(call.name) ? undefined : a,
  }
}
