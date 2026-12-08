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
    /** The main checkout, when this is a linked worktree of it. */
    worktreeOf: z.string().nullable(),
    staged: z.array(GitFile),
    unstaged: z.array(GitFile),
  }),
])
export type GitStatus = z.infer<typeof GitStatus>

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
  for (const line of diff.split('\n')) {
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

const KINDS: Record<string, string> = { added: 'new', untracked: 'new', deleted: 'deleted', conflicted: 'conflict' }
/** What happened to a file, when it isn't a plain edit: "new", "deleted", "conflict",
 *  "renamed from a.ts". */
export const fileNote = (f: GitFile): string | undefined => (f.kind === 'renamed' && f.origPath ? `renamed from ${f.origPath}` : KINDS[f.kind])
const DOING: Record<string, string> = { 'rebase': 'rebasing', 'cherry-pick': 'cherry-picking', 'revert': 'reverting', 'am': 'applying patches' }

/** The view's one line about where the repository stands, beside the branch. */
export function standing(s: Extract<GitStatus, { repo: true }>): string | undefined {
  if (s.operation === 'merge' || s.operation === 'unmerged-index') return 'merging: resolve the conflicts, then commit'
  if (s.operation) return `${DOING[s.operation] ?? s.operation}: finish it in a terminal, or ask omp`
  if (s.detached) return `detached at ${s.head?.slice(0, 7)}`
  if (!s.head) return 'no commits yet'
  return undefined
}
