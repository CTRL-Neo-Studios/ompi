// The repository around a session, as the bridge reads it with omp's own git engine
// (plans/W10-git.md), and git's unified diffs as lines to draw.
import { z } from 'zod'

export const GitFile = z.object({
  path: z.string(),
  origPath: z.string().nullish(),
  /** modified, added, deleted, renamed, untracked, conflicted */
  kind: z.string(),
  additions: z.number().nullish(),
  deletions: z.number().nullish(),
})
export type GitFile = z.infer<typeof GitFile>

export const GitStatus = z.union([
  z.object({ repo: z.literal(false) }),
  z.object({
    repo: z.literal(true),
    root: z.string(),
    branch: z.string().nullable(),
    head: z.string().nullable(),
    detached: z.boolean(),
    /** merge, rebase, cherry-pick, revert, am: one is in progress. */
    operation: z.string().nullable(),
    /** When the repository was last fetched (ms), from FETCH_HEAD; null when never. */
    fetchedAt: z.number().nullish(),
    /** The main checkout, when this is a linked worktree of it. */
    worktreeOf: z.string().nullable(),
    /** The last commit's message, which Amend starts from. */
    last: z.object({ subject: z.string(), body: z.string() }).nullable(),
    staged: z.array(GitFile),
    unstaged: z.array(GitFile),
  }),
])
export type GitStatus = z.infer<typeof GitStatus>

/** A worktree of the repository (plans/W16 §3.3); `changed` is null when its folder can't be read. */
export const Worktree = z.object({ path: z.string(), branch: z.string().nullable(), head: z.string().nullable(), main: z.boolean(), changed: z.number().nullable() })
export type Worktree = z.infer<typeof Worktree>
export const Worktrees = z.object({ worktrees: z.array(Worktree) })
/** What git or gh printed, and how it ended (the bridge's `git.run`); `cut` when the output
 *  was cut to fit one reply. */
export const RunResult = z.object({ code: z.number(), out: z.string(), err: z.string(), cut: z.boolean() })
export type RunResult = z.infer<typeof RunResult>

export const GitDiff = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), diff: z.string() }),
  z.object({ kind: z.literal('image'), old: z.string().optional(), new: z.string().optional() }),
  z.object({ kind: z.literal('binary') }),
  z.object({ kind: z.literal('conflict'), text: z.string() }),
  z.object({ kind: z.literal('tooLarge'), bytes: z.number() }),
])
export type GitDiff = z.infer<typeof GitDiff>

export interface DiffLine {
  kind: 'add' | 'del' | 'ctx' | 'note'
  text: string
  /** Line number before the change (absent on an added line). */
  old?: number
  /** Line number after it (absent on a removed line). */
  new?: number
}
export interface Hunk {
  /** `@@ -a,b +c,d @@` and the text git puts after it (the enclosing function, say). */
  header: string
  lines: DiffLine[]
}

/** git's unified diff as hunks of numbered lines. File headers (`diff --git`, `index`, `---`,
 *  `+++`, modes, renames) are left out; "\ No newline at end of file" is kept as a note. */
export function parseUnifiedDiff(diff: string): Hunk[] {
  const hunks: Hunk[] = []
  let hunk: Hunk | undefined
  let old = 0
  let now = 0
  for (const line of diff.split(/\r?\n/)) {
    const at = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (at) {
      hunk = { header: line, lines: [] }
      hunks.push(hunk)
      old = Number(at[1])
      now = Number(at[2])
      continue
    }
    // Lines before the first hunk, or after a file's last, are headers.
    if (!hunk || line.startsWith('diff --git ')) {
      hunk = undefined
      continue
    }
    if (line.startsWith('+')) hunk.lines.push({ kind: 'add', text: line.slice(1), new: now++ })
    else if (line.startsWith('-')) hunk.lines.push({ kind: 'del', text: line.slice(1), old: old++ })
    else if (line.startsWith(' ')) hunk.lines.push({ kind: 'ctx', text: line.slice(1), old: old++, new: now++ })
    else if (line.startsWith('\\')) hunk.lines.push({ kind: 'note', text: line.slice(2) })
  }
  return hunks
}

/** What the view does to one hunk. */
export type HunkAction = 'stage' | 'unstage' | 'discard'
const HUNK = /^@@ -\d/
/** Hunk `index` of one file's diff as a patch that applies on its own, so the view can stage,
 *  unstage or throw away just that hunk. Undefined when the diff has no file header to apply
 *  against (an untracked file's, which ompi makes up) or no such hunk. */
export function hunkPatch(diff: string, index: number): string | undefined {
  const lines = diff.split('\n')
  const starts = lines.flatMap((l, i) => (HUNK.test(l) ? [i] : []))
  const at = starts[index]
  const head = lines.slice(0, starts[0])
  if (at === undefined || !head.some(l => l.startsWith('+++ '))) return undefined
  const body = lines.slice(at, starts[index + 1])
  // A diff ends in a newline, so its split ends in an empty string; every real line has a prefix.
  while (body.at(-1) === '') body.pop()
  return `${[...head, ...body].join('\n')}\n`
}

/** What throwing away a file's unstaged changes, or `lines` changed lines of one hunk, costs,
 *  as the question the view asks first. */
export function discardQuestion(f: GitFile, lines?: number): { title: string, description: string, action: string } {
  const name = f.path.slice(f.path.lastIndexOf('/') + 1)
  if (lines !== undefined) return { title: `Throw away ${lines} changed ${lines === 1 ? 'line' : 'lines'} in ${name}?`, description: 'They go back to what is staged, or to the last commit. This can\'t be undone.', action: 'Throw away' }
  if (f.kind === 'untracked') return { title: `Delete ${name}?`, description: 'git doesn\'t track this file, so nothing can bring it back.', action: 'Delete' }
  if (f.kind === 'deleted') return { title: `Bring back ${name}?`, description: 'It comes back as it is staged, or as it was in the last commit.', action: 'Bring back' }
  const n = (f.additions ?? 0) + (f.deletions ?? 0)
  return { title: `Throw away the changes to ${name}?`, description: `${n ? `${n} changed ${n === 1 ? 'line' : 'lines'} go` : 'It goes'} back to what is staged, or to the last commit. This can't be undone.`, action: 'Throw away' }
}

/** What removing a worktree takes: its folder, with its changes; the branch and its commits stay. */
export function removeWorktreeQuestion(w: Worktree, folder: string): { title: string, description: string, action: string } {
  const on = w.branch ?? `the commit ${w.head?.slice(0, 7) ?? ''}`.trim()
  const n = w.changed ?? 0
  const changes = n ? `, and with it ${n === 1 ? 'its uncommitted change' : `its ${n} uncommitted changes`}, which can't be brought back` : ''
  return { title: `Remove the worktree on ${on}?`, description: `Its folder ${folder} goes${changes}. ${w.branch ? `The branch ${w.branch} and its commits stay.` : 'Its commits stay.'}`, action: 'Remove' }
}

const KINDS: Record<string, string> = { added: 'new', untracked: 'new', deleted: 'deleted', conflicted: 'conflict' }
/** What happened to a file, when it isn't a plain edit: "new", "deleted", "conflict",
 *  "renamed from a.ts". */
export const fileNote = (f: GitFile): string | undefined => (f.kind === 'renamed' && f.origPath ? `renamed from ${f.origPath}` : KINDS[f.kind])
const DOING: Record<string, string> = { 'rebase': 'rebasing', 'cherry-pick': 'cherry-picking', 'revert': 'reverting', 'am': 'applying patches' }

/** The branch's name in the Git view's head and the header: else the commit, or none yet. */
export const headName = (s: Extract<GitStatus, { repo: true }>): string => s.branch ?? (s.head ? s.head.slice(0, 7) : 'no commits yet')

/** The view's one line about where the repository stands, beside the branch. */
export function standing(s: Extract<GitStatus, { repo: true }>): string | undefined {
  if (s.operation === 'unmerged-index') return 'conflicts: resolve them, then stage them'
  if (s.operation === 'merge') return 'merging: resolve the conflicts, then Continue'
  if (s.operation) return `${DOING[s.operation] ?? s.operation}: resolve the conflicts, then Continue`
  if (s.detached) return `detached at ${s.head?.slice(0, 7)}`
  if (!s.head) return 'no commits yet'
  return undefined
}
