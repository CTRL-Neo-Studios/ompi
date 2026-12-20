// The `@` list's other kinds (plans/W42-composer.md §3.1): models, chats, git, pull requests and
// issues, integrations, SSH hosts and secrets, beside the files of W15. omp's own list can't be
// reached from an extension (§6), so ompi gathers each kind; a pick writes the text omp's terminal
// writes, which omp reads when the message is sent (`AgentSession.#prepareUserInput`).
import { mentionAt } from './mentions'

export type MentionKind = 'models' | 'chats' | 'git' | 'github' | 'integrations' | 'ssh' | 'secrets'
export type MentionScope = 'all' | 'files' | MentionKind

export const MENTION_SCOPES: { value: MentionScope, label: string, icon: string }[] = [
  { value: 'all', label: 'All', icon: '' },
  { value: 'files', label: 'Files', icon: 'i-lucide-file' },
  { value: 'models', label: 'Models', icon: 'i-lucide-cpu' },
  { value: 'chats', label: 'Chats', icon: 'i-lucide-messages-square' },
  { value: 'git', label: 'Git', icon: 'i-lucide-git-branch' },
  { value: 'github', label: 'Pull requests', icon: 'i-lucide-git-pull-request' },
  { value: 'integrations', label: 'Integrations', icon: 'i-lucide-plug' },
  { value: 'ssh', label: 'SSH', icon: 'i-lucide-server' },
  { value: 'secrets', label: 'Secrets', icon: 'i-lucide-key-round' },
]

export interface MentionRow {
  kind: MentionKind
  label: string
  detail?: string
  /** What a pick writes, a space after it. */
  insert: string
  icon: string
}

/** omp's namespaces after `@` (`autocomplete/mentions/parse.ts`). */
const NAMESPACES: Record<string, MentionKind> = { m: 'models', chat: 'chats', git: 'git', int: 'integrations', ssh: 'ssh', s: 'secrets' }

export interface MentionToken {
  trigger: '@' | '^' | '#'
  /** How much of it is before the caret, trigger and namespace included. */
  length: number
  query: string
  quoted: boolean
  /** A kind the token names: `@m:`, `@git:`, `^` (models), `#` (pull requests and issues). */
  scope?: MentionKind
}

/** The mention being typed before the caret: `@[namespace:]query`, `^query`, or `#query`. */
export function mentionToken(before: string): MentionToken | undefined {
  const at = mentionAt(before)
  if (at) {
    const ns = at.quoted ? undefined : /^([a-z]+):/.exec(at.query)?.[1]
    const scope = ns ? NAMESPACES[ns] : undefined
    return scope ? { trigger: '@', length: at.length, quoted: false, query: at.query.slice(ns!.length + 1), scope } : { trigger: '@', ...at }
  }
  const m = /(?:^|[\s([{<"'`])([\^#])([^\s^#@]*)$/.exec(before)
  if (!m) return undefined
  return { trigger: m[1] as '^' | '#', length: m[2]!.length + 1, query: m[2]!, quoted: false, scope: m[1] === '^' ? 'models' : 'github' }
}

/** How well `row` matches `query`: 0 exact, 1 a start of its label or a word in it, 2 inside
 *  it; undefined for no match. */
function score(query: string, row: MentionRow): number | undefined {
  if (!query) return 2
  const q = query.toLowerCase().replace(/^#/, '')
  const hay = [row.label, row.insert, row.detail ?? ''].map(s => s.toLowerCase())
  if (hay[0] === q) return 0
  if (hay.some(h => h.startsWith(q) || h.includes(` ${q}`) || h.includes(`/${q}`) || h.includes(`-${q}`))) return 1
  return hay.some(h => h.includes(q)) ? 2 : undefined
}

/** The rows for `token`, best first, each kind in its own order among equals. Without a kind,
 *  only strong matches of the other kinds join the files, as in omp's list where files lead. */
export function mentionRows(token: MentionToken, rows: readonly MentionRow[], scope: MentionScope, limit = 30): MentionRow[] {
  const kind = token.scope ?? (scope === 'all' || scope === 'files' ? undefined : scope)
  if (scope === 'files' && !token.scope) return []
  const pool = kind ? rows.filter(r => r.kind === kind) : rows
  const strongOnly = !kind
  if (strongOnly && !token.query) return []
  return pool
    .map((r, i) => ({ r, i, s: score(token.query, r) }))
    .filter((x): x is { r: MentionRow, i: number, s: number } => x.s !== undefined && (!strongOnly || x.s <= 1))
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .slice(0, strongOnly ? 8 : limit)
    .map(x => x.r)
}

/** A link a sent message carries, as a chip (plans/W42 §3.1). */
export interface LinkPiece { link: string, kind: MentionKind, label: string, icon: string }

const LINK = /(?:pr|issue):\/\/(?:[\w-]+\/[\w.-]+\/)?\d+(?![\w/])|git:\/\/(?:branch|tag|commit)\/[^\s)\]}>,;]+|git:\/\/diff(?:\/[^\s)\]}>,;]+)?|(?:session|agent):\/\/[^\s)\]}>,;]+|mcp:\/\/[^\s)\]}>,;]+|ssh:\/\/[^\s)\]}>,;]+|help:\/\/eval\/\w+|(?<![\w/])\^[\w.-]+\/[\w.:-]+|(?<![\w/])@s:[\w.-]+/g

function linkPiece(link: string): LinkPiece {
  const icon = (k: MentionKind) => MENTION_SCOPES.find(s => s.value === k)!.icon
  const tail = link.replace(/^[a-z]+:\/\//, '')
  if (/^(?:pr|issue):/.test(link)) return { link, kind: 'github', label: tail.replace(/(?:\/|^)(\d+)$/, '#$1'), icon: link.startsWith('pr') ? icon('github') : 'i-lucide-circle-dot' }
  if (link.startsWith('git://diff')) return { link, kind: 'git', label: tail === 'diff' ? 'uncommitted changes' : tail === 'diff/staged' ? 'staged changes' : tail === 'diff/unstaged' ? 'unstaged changes' : `changes since ${tail.slice(5)}`, icon: 'i-lucide-file-diff' }
  if (link.startsWith('git://')) return { link, kind: 'git', label: tail.replace(/^(?:branch|tag|commit)\//, '').replace(/^([0-9a-f]{7})[0-9a-f]+$/, '$1'), icon: link.startsWith('git://commit') ? 'i-lucide-git-commit-horizontal' : link.startsWith('git://tag') ? 'i-lucide-tag' : icon('git') }
  if (/^(?:session|agent):/.test(link)) return { link, kind: 'chats', label: link.startsWith('agent') ? tail : 'a conversation', icon: icon('chats') }
  if (link.startsWith('mcp://')) return { link, kind: 'integrations', label: tail, icon: icon('integrations') }
  if (link.startsWith('ssh://')) return { link, kind: 'ssh', label: tail, icon: icon('ssh') }
  if (link.startsWith('help://eval/')) return { link, kind: 'integrations', label: link.slice('help://eval/'.length), icon: icon('integrations') }
  if (link.startsWith('^')) return { link, kind: 'models', label: link.slice(link.indexOf('/') + 1), icon: icon('models') }
  return { link, kind: 'secrets', label: link.slice(3), icon: icon('secrets') }
}

/** `text` cut at the links omp's mentions write. */
export function linkPieces(text: string): (string | LinkPiece)[] {
  const out: (string | LinkPiece)[] = []
  let from = 0
  for (const m of text.matchAll(LINK)) {
    if (m.index > from) out.push(text.slice(from, m.index))
    out.push(linkPiece(m[0]))
    from = m.index + m[0].length
  }
  if (from < text.length) out.push(text.slice(from))
  return out
}
