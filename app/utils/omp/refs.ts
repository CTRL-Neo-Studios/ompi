// Pull requests, issues and merge requests as cards (plans/W44-watching.md §3.8): a `read` of
// `pr://N`, `issue://N` or `mr://N`, and the worktree a `github` `pr_checkout` made.
import type { ToolView } from './transcript'

export interface Ref {
  kind: 'pr' | 'issue' | 'mr'
  number: number
  title?: string
  /** Lowercase: open, draft, closed, merged (GitHub); opened, closed, merged, locked (GitLab). */
  state?: string
  author?: string
  url?: string
  /** A request's source branch. */
  branch?: string
}

export interface Checkout { number?: number, worktreePath: string, branch?: string }

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? v as Rec : undefined)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

/** The request a `read` names, with what its markdown says. omp writes it as a `# Pull Request
 *  #N: title` (`# Issue #N:`, `# Merge Request !N:`) heading, then `Key: value` lines; `read`
 *  may number the lines as `N|`. A list (`pr://`) or a diff (`pr://N/diff`) isn't one. */
export function refOf(call: ToolView): Ref | undefined {
  if (call.name !== 'read' || typeof call.args.path !== 'string') return undefined
  const m = /^(pr|issue|mr):\/\/(?:[^?:]+\/)?(\d+)(?=$|[?:])/.exec(call.args.path.trim())
  if (!m) return undefined
  const ref: Ref = { kind: m[1] as Ref['kind'], number: Number(m[2]) }
  if (call.status === 'error') return ref
  const text = (call.result?.content ?? []).map(b => (b.type === 'text' && typeof b.text === 'string' ? b.text : '')).join('\n')
  const fields: Record<string, string> = {}
  for (const raw of text.split('\n')) {
    const line = raw.replace(/^\d+\|/, '')
    // The body starts at the first `##`: what follows is the author's text, not omp's fields.
    if (line.startsWith('## ')) break
    const title = /^# (?:Pull Request|Issue|Merge Request) [#!]\d+: (.*)$/.exec(line)?.[1]
    if (title) ref.title = title
    const f = /^(State|Draft|Author|URL|Head|Branch): (.+)$/.exec(line)
    if (f) fields[f[1]!] = f[2]!.trim()
  }
  const state = fields.State?.toLowerCase().replace(/ \[draft\]$/, '')
  ref.state = state === 'open' && fields.Draft === 'true' ? 'draft' : state
  ref.author = fields.Author
  ref.url = fields.URL
  // GitLab writes `Branch: source → target`.
  ref.branch = fields.Head ?? fields.Branch?.split(' → ')[0]
  return ref
}

/** The worktree a `github` `pr_checkout` made, from its details. */
export function checkoutOf(call: ToolView): Checkout | undefined {
  if (call.name !== 'github' || call.args.op !== 'pr_checkout') return undefined
  const d = rec(call.result?.details)
  // shortcut: shows the first of several pull requests checked out at once, list them all when that turns up.
  const first = rec(Array.isArray(d?.checkouts) ? d.checkouts[0] : undefined)
  const worktreePath = str(d?.worktreePath) ?? str(first?.worktreePath)
  if (!worktreePath) return undefined
  const n = first?.prNumber ?? Number(String(Array.isArray(call.args.pr) ? call.args.pr[0] : call.args.pr ?? '').replace(/^.*\/pull\/|#/g, ''))
  return { number: typeof n === 'number' && n > 0 ? n : undefined, worktreePath, branch: str(d?.branch) ?? str(first?.branch) }
}
