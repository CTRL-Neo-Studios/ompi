// What the Git view reads from git and gh beyond omp's engine (plans/W33-git-window.md):
// branches, history and pull requests, parsed from the programs' own output, and the words of
// what they refuse. The programs run through the bridge (`session.gitRun`), never asking.
import { z } from 'zod'
import type { RunResult } from './git'

export type Run = (program: 'git' | 'gh', args: string[], cwd?: string) => Promise<RunResult>

/** A run that ended badly, with the program's own words (hints left out). */
export class GitError extends Error {
  constructor(message: string, readonly result: RunResult) {
    super(message)
  }
}

/** What git or gh said about a failure: stderr without its hints and blank lines, else stdout. */
export function gitWords(r: RunResult): string {
  const lines = (r.err.trim() ? r.err : r.out).split('\n').map(l => l.trimEnd()).filter(l => l.trim() && !/^hint:/.test(l))
  return lines.join('\n') || `ended with code ${r.code}`
}

export interface Runner {
  /** git's output; throws `GitError` on a non-zero exit. */
  git: (args: string[], cwd?: string) => Promise<string>
  gh: (args: string[], cwd?: string) => Promise<string>
}
export function runner(run: Run): Runner {
  const call = async (program: 'git' | 'gh', args: string[], cwd?: string) => {
    const r = await run(program, args, cwd)
    if (r.code !== 0) throw new GitError(gitWords(r), r)
    return r.out
  }
  return { git: (args, cwd) => call('git', args, cwd), gh: (args, cwd) => call('gh', args, cwd) }
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
/** git refused because uncommitted changes would be overwritten (plans/W33 §3.1, "Changes in
 *  the way"). */
export const inTheWay = (e: unknown): boolean => /commit your changes or stash them|would be overwritten by|You have unstaged changes|contains uncommitted changes|Your index contains uncommitted/i.test(message(e))
/** `git branch -d` refused: the branch holds commits no other has. */
export const notMerged = (e: unknown): boolean => /not fully merged/.test(message(e))
/** A merge, rebase, cherry-pick, revert or pull stopped on conflicts. */
export const stopped = (e: unknown): boolean => /CONFLICT|Could not apply|fix conflicts|after resolving the conflicts/.test(message(e))
/** `git fetch <remote> <branch>:<branch>` refused: the branch and the remote's have both moved. */
export const diverged = (e: unknown): boolean => /non-fast-forward/.test(message(e))

// Branches (plans/W33 §3.1 "Branches").

/** `git for-each-ref` fields, NUL-separated, one ref a line. */
export const REF_FORMAT = ['%(refname)', '%(objectname)', '%(upstream:short)', '%(upstream:track,nobracket)', '%(HEAD)', '%(worktreepath)', '%(committerdate:unix)', '%(symref)', '%(subject)'].join('%00')
export const refsArgs = (): string[] => ['for-each-ref', `--format=${REF_FORMAT}`, 'refs/heads', 'refs/remotes', 'refs/tags']

export interface Branch {
  /** The full ref: `refs/heads/dev`. */
  ref: string
  /** As git shows it: `dev`, `origin/dev`, `v1.0`. */
  name: string
  kind: 'local' | 'remote' | 'tag'
  sha: string
  /** The branch it follows: `origin/dev`. */
  upstream?: string
  ahead: number
  behind: number
  /** It follows a branch the remote no longer has. */
  gone: boolean
  current: boolean
  /** The worktree it is checked out in, when it is. */
  worktree?: string
  /** Its last commit's time (ms) and subject. */
  date: number
  subject: string
}
export interface Refs {
  branches: Branch[]
  /** The remote's default branch, from `origin/HEAD`: `main`. */
  defaultBranch?: string
}

const SHORT: [string, Branch['kind']][] = [['refs/heads/', 'local'], ['refs/remotes/', 'remote'], ['refs/tags/', 'tag']]
export function parseRefs(out: string): Refs {
  const branches: Branch[] = []
  let defaultBranch: string | undefined
  for (const line of out.split('\n')) {
    if (!line) continue
    const [ref = '', sha = '', upstream = '', track = '', head = '', worktree = '', date = '', symref = '', subject = ''] = line.split('\0')
    const prefix = SHORT.find(([p]) => ref.startsWith(p))
    if (!prefix) continue
    const name = ref.slice(prefix[0].length)
    // `origin/HEAD` names the remote's default branch; it isn't a branch of its own.
    if (prefix[1] === 'remote' && name.endsWith('/HEAD')) {
      if (symref) defaultBranch = symref.replace(/^refs\/remotes\/[^/]+\//, '')
      continue
    }
    if (prefix[1] === 'remote' && !name.includes('/')) continue
    branches.push({
      ref,
      name,
      kind: prefix[1],
      sha,
      upstream: upstream || undefined,
      ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
      behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0),
      gone: track === 'gone',
      current: head === '*',
      worktree: worktree || undefined,
      date: Number(date) * 1000,
      subject,
    })
  }
  return { branches, defaultBranch }
}

/** A full ref as git shows it: `dev` of `refs/heads/dev`, `origin/dev`, `v1.0`. */
export const shortRef = (ref: string): string => ref.replace(/^refs\/(heads|remotes|tags)\//, '')
/** The remote a remote branch is on: `origin` of `origin/feature/x`. */
export const remoteOf = (b: Branch): string => b.name.slice(0, b.name.indexOf('/'))
/** A remote branch's name on its remote: `feature/x` of `origin/feature/x`. */
export const onRemote = (b: Branch): string => b.name.slice(b.name.indexOf('/') + 1)

// The branch list (plans/W57-branch-dropdown.md §3.1).

/** An action the list's field finds. `always`: listed with nothing typed. */
export interface ListAction { id: string, label: string, icon: string, words?: string, always?: boolean }
export type GroupId = 'recent' | 'local' | 'remote' | 'tag'
export type ListRow<A extends ListAction = ListAction>
  = | { kind: 'action', action: A }
    | { kind: 'group', id: GroupId, title: string, count: number, folded: boolean }
    | { kind: 'branch', group: GroupId, branch: Branch, favourite: boolean }
const GROUPS: { id: GroupId, title: string }[] = [{ id: 'recent', title: 'Recent' }, { id: 'local', title: 'Local' }, { id: 'remote', title: 'Remote' }, { id: 'tag', title: 'Tags' }]
/** Recent is left out up to this many local branches, where it would repeat Local (W57.D3). */
export const RECENT = 5

/** The rows, in order: the actions, then each group's header and, unfolded, its branches. Typed
 *  words must all be in a row's name; typing opens every group and leaves Recent out. */
export function branchRows<A extends ListAction>(o: { branches: readonly Branch[], actions: readonly A[], query: string, folded: Partial<Record<GroupId, boolean>>, favourites: readonly string[], recent: readonly string[] }): ListRow<A>[] {
  const words = o.query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const hit = (text: string) => words.every(w => text.toLowerCase().includes(w))
  const rows: ListRow<A>[] = (words.length ? o.actions.filter(a => hit(`${a.label} ${a.words ?? ''}`)) : o.actions.filter(a => a.always)).map(action => ({ kind: 'action', action }))
  const fav = new Set(o.favourites)
  // Favourites first; otherwise git's order, by name.
  const byFavour = (list: Branch[]) => [...list.filter(b => fav.has(b.name)), ...list.filter(b => !fav.has(b.name))]
  const all = o.branches.filter(b => hit(b.name))
  const locals = o.branches.filter(b => b.kind === 'local')
  const recent = !words.length && locals.length > RECENT ? o.recent.flatMap(n => locals.find(b => b.name === n) ?? []).slice(0, RECENT) : []
  const lists: Record<GroupId, Branch[]> = {
    recent,
    local: byFavour(all.filter(b => b.kind === 'local')),
    remote: byFavour(all.filter(b => b.kind === 'remote')),
    tag: all.filter(b => b.kind === 'tag').sort((a, b) => b.date - a.date),
  }
  for (const g of GROUPS) {
    const list = lists[g.id]
    if (!list.length) continue
    const folded = !words.length && !!o.folded[g.id]
    rows.push({ kind: 'group', id: g.id, title: g.title, count: list.length, folded })
    if (!folded) rows.push(...list.map(branch => ({ kind: 'branch' as const, group: g.id, branch, favourite: fav.has(branch.name) })))
  }
  return rows
}

/** The branches lately switched to, newest first, from `git reflog --format=%gs`: each
 *  "checkout: moving from A to B" names B, then A. */
export function recentBranches(reflog: string): string[] {
  const names: string[] = []
  for (const m of reflog.matchAll(/^checkout: moving from (\S+) to (\S+)$/gm)) names.push(m[2]!, m[1]!)
  return [...new Set(names)]
}

/** Favourites before the user picks any: the remote's default branch, here and on the remote. */
export function defaultFavourites(refs: Refs): string[] {
  const d = refs.defaultBranch
  return d ? refs.branches.filter(b => (b.kind === 'local' && b.name === d) || (b.kind === 'remote' && onRemote(b) === d)).map(b => b.name) : []
}

/** Update a local branch that isn't checked out: brought up to what it follows, forward only. */
export function updateArgs(b: Branch): string[] | undefined {
  const up = b.upstream
  const slash = up?.indexOf('/') ?? -1
  // One that follows another local branch (`main`, no remote) has nothing to fetch.
  if (b.kind !== 'local' || !up || b.gone || slash < 0) return undefined
  return ['fetch', up.slice(0, slash), `${up.slice(slash + 1)}:${b.name}`]
}

/** Where a new worktree goes: beside the repository, named after the branch, as a pull
 *  request's (`-pr-<n>`). */
export const worktreeFolder = (root: string, branch: string): string => `${root}-${branch.replace(/[^\w.-]+/g, '-')}`

/** The head's one button (plans/W33 §3.2): the one thing there is to do next. */
export type HeadOp = 'pull' | 'push' | 'publish' | 'fetch'
export function nextOp(cur: Branch | undefined): { op: HeadOp, label: string } {
  if (!cur) return { op: 'fetch', label: 'Fetch' }
  if (!cur.upstream || cur.gone) return { op: 'publish', label: 'Publish' }
  if (cur.behind) return { op: 'pull', label: `Pull ${cur.behind}` }
  if (cur.ahead) return { op: 'push', label: `Push ${cur.ahead}` }
  return { op: 'fetch', label: 'Fetch' }
}

/** Where the branch stands against its upstream, for the head's second line. */
export function tracking(cur: Branch | undefined): string | undefined {
  if (!cur) return undefined
  if (!cur.upstream) return 'not published'
  if (cur.gone) return `${cur.upstream} is gone from the remote`
  const parts = [cur.ahead && `${cur.ahead} to push`, cur.behind && `${cur.behind} to pull`].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'up to date'
}

// History (plans/W33 §3.1 "History").

/** How many commits a page of the history reads. */
export const PAGE = 300
/** `git log` fields: hash, parents, author, email, time, full ref names, subject; a record ends
 *  with RS. */
export const LOG_FORMAT = '%H%x00%P%x00%an%x00%ae%x00%at%x00%D%x00%s%x1e'

export interface RefChip {
  name: string
  kind: 'head' | 'local' | 'remote' | 'tag'
}
export interface Commit {
  sha: string
  parents: string[]
  author: string
  email: string
  /** ms */
  date: number
  refs: RefChip[]
  subject: string
}

/** One decoration from `%D` with `--decorate=full`: `HEAD -> refs/heads/dev`, `tag: refs/tags/v1`. */
function chips(d: string): RefChip[] {
  const out: RefChip[] = []
  for (let part of d.split(', ')) {
    if (!part) continue
    if (part.startsWith('HEAD -> ')) part = part.slice(8)
    else if (part === 'HEAD') {
      out.push({ name: 'HEAD', kind: 'head' })
      continue
    }
    if (part.startsWith('tag: ')) part = part.slice(5)
    const kind = SHORT.find(([p]) => part.startsWith(p))
    if (!kind) continue
    const name = part.slice(kind[0].length)
    if (kind[1] === 'remote' && name.endsWith('/HEAD')) continue
    out.push({ name, kind: kind[1] })
  }
  return out
}

export function parseLog(out: string): Commit[] {
  const commits: Commit[] = []
  for (const rec of out.split('\x1e')) {
    const r = rec.replace(/^\n/, '')
    if (!r) continue
    const [sha = '', parents = '', author = '', email = '', at = '', refs = '', subject = ''] = r.split('\0')
    commits.push({ sha, parents: parents ? parents.split(' ') : [], author, email, date: Number(at) * 1000, refs: chips(refs), subject })
  }
  return commits
}

export interface LogFilter {
  /** `all` (every branch, remote and tag), `current` (HEAD with what it follows), or a ref or
   *  range git takes (`main`, `dev...main` to compare). */
  branch: string
  author?: string
  /** YYYY-MM-DD */
  since?: string
  until?: string
  /** A file or folder, from the repository's top. */
  path?: string
  /** Words in the messages. */
  text?: string
}
export const ALL_BRANCHES: LogFilter = { branch: 'all' }

/** The `git log` arguments for a page of the history. `upstream`: what the current branch
 *  follows, which `current` shows with it. */
export function logArgs(f: LogFilter, skip: number, upstream?: string): string[] {
  const args = ['log', `--format=${LOG_FORMAT}`, '--decorate=full', '--date-order', `-n${PAGE}`]
  if (skip) args.push(`--skip=${skip}`)
  if (f.author) args.push(`--author=${f.author}`, '-i')
  if (f.since) args.push(`--since=${f.since}`)
  if (f.until) args.push(`--until=${f.until} 23:59:59`)
  if (f.text) args.push('-i', '-F', `--grep=${f.text}`)
  // `--all` would list stashes as commits: branches, remotes and tags are what a person means.
  if (f.branch === 'all') args.push('--branches', '--remotes', '--tags', 'HEAD')
  else if (f.branch === 'current') args.push('HEAD', ...(upstream ? [upstream] : []))
  else args.push(f.branch)
  args.push('--')
  if (f.path) args.push(f.path)
  return args
}
/** The filter as chips under the search box, each removing its part. */
export function filterChips(f: LogFilter): { key: keyof LogFilter, text: string }[] {
  const out: { key: keyof LogFilter, text: string }[] = []
  if (f.branch !== 'all') out.push({ key: 'branch', text: f.branch === 'current' ? 'This branch' : f.branch.includes('...') ? `Compare ${f.branch.replace('...', ' with ')}` : f.branch })
  if (f.author) out.push({ key: 'author', text: `By ${f.author}` })
  if (f.since) out.push({ key: 'since', text: `Since ${f.since}` })
  if (f.until) out.push({ key: 'until', text: `Until ${f.until}` })
  if (f.path) out.push({ key: 'path', text: f.path })
  return out
}
/** Text that may be a commit's hash, which the search tries first. */
export const hashLike = (t: string): boolean => /^[0-9a-f]{4,40}$/i.test(t.trim())

/** One row of the graph: the commit's lane (`col`), and segments in lane units, `y` 0 at the
 *  row's top, 0.5 at the commit, 1 at its bottom, each with a colour index (plans/W33 D3). */
export interface LaneRow {
  col: number
  color: number
  lines: [x1: number, y1: number, x2: number, y2: number, color: number][]
  /** Lanes this row draws, the rightmost included. */
  width: number
}
/** The graph for commits in `git log --date-order` order: each lane keeps its place while it
 *  runs, a freed one is taken again, and a lane gets a colour when it starts. Parents that are
 *  past the page run off its bottom. */
export function lanes(commits: readonly Commit[]): LaneRow[] {
  let cur: (string | null)[] = []
  const color: number[] = []
  let nextColor = 0
  const free = (from: (string | null)[]) => {
    const i = from.indexOf(null)
    return i < 0 ? from.length : i
  }
  return commits.map((c) => {
    let col = cur.indexOf(c.sha)
    const fresh = col < 0
    if (fresh) {
      col = free(cur)
      cur[col] = c.sha
      color[col] = nextColor++
    }
    const lines: LaneRow['lines'] = []
    const next = cur.map(s => (s === c.sha ? null : s))
    cur.forEach((s, i) => {
      if (s === null) return
      if (s !== c.sha) lines.push([i, 0, i, 1, color[i]!])
      else if (!(fresh && i === col)) lines.push([i, 0, col, 0.5, color[i]!])
    })
    const rowColor = color[col]!
    c.parents.forEach((p, k) => {
      const at = next.indexOf(p)
      // A first parent another lane to the right waits for comes over to this lane, so a
      // branch's main line runs straight; that lane bends in here.
      if (at > col && k === 0) {
        next[at] = null
        next[col] = p
        const through = lines.find(l => l[0] === at && l[1] === 0 && l[3] === 1)
        if (through) through[2] = col
        lines.push([col, 0.5, col, 1, rowColor])
        return
      }
      if (at >= 0) {
        lines.push([col, 0.5, at, 1, k ? color[at]! : rowColor])
        return
      }
      const j = k === 0 ? col : free(next)
      next[j] = p
      if (k) color[j] = nextColor++
      else color[j] = rowColor
      lines.push([col, 0.5, j, 1, color[j]!])
    })
    while (next.length && next.at(-1) === null) next.pop()
    const width = Math.max(cur.length, next.length, col + 1)
    cur = next
    return { col, color: rowColor, lines, width }
  })
}

/** One commit, opened: its whole message and its files (`git show`, `git diff-tree`). */
export const COMMIT_FORMAT = '%H%x00%P%x00%an%x00%ae%x00%at%x00%B'
export interface CommitFile {
  path: string
  origPath?: string
  additions?: number
  deletions?: number
}
export function parseCommit(out: string): { sha: string, parents: string[], author: string, email: string, date: number, message: string } {
  const [sha = '', parents = '', author = '', email = '', at = '', message = ''] = out.split('\0')
  return { sha, parents: parents ? parents.split(' ') : [], author, email, date: Number(at) * 1000, message: message.trim() }
}
/** `git diff-tree -z --numstat -M`: `adds\tdels\tpath\0`, or for a rename
 *  `adds\tdels\t\0old\0new\0`; binary files count `-`. The commit's own hash line comes first. */
export function parseNumstat(out: string): CommitFile[] {
  const parts = out.split('\0')
  const files: CommitFile[] = []
  for (let i = 0; i < parts.length; i++) {
    const m = /^(?:[0-9a-f]{40}\n)?(-|\d+)\t(-|\d+)\t(.*)$/s.exec(parts[i]!)
    if (!m) continue
    const n = (s: string) => (s === '-' ? undefined : Number(s))
    if (m[3]) files.push({ path: m[3], additions: n(m[1]!), deletions: n(m[2]!) })
    else {
      files.push({ origPath: parts[i + 1], path: parts[i + 2] ?? '', additions: n(m[1]!), deletions: n(m[2]!) })
      i += 2
    }
  }
  return files
}

/** What was put aside (`git stash list`). */
export const STASH_FORMAT = '%gd%x00%gs%x00%ct'
export interface Stash { ref: string, message: string, date: number }
export const parseStashes = (out: string): Stash[] => out.split('\n').filter(Boolean).map((l) => {
  const [ref = '', msg = '', at = ''] = l.split('\0')
  return { ref, message: msg.replace(/^(On|WIP on) [^:]+: /, ''), date: Number(at) * 1000 }
})
/** The stash ompi makes to get changes out of the way (§3.1); its own words say what for. */
export const ASIDE = 'ompi: put aside before '

/** A merge, rebase, cherry-pick or revert that stopped: what Abort and Continue run. */
export function operationArgs(op: string, step: 'abort' | 'continue'): string[] {
  if (op === 'merge' || op === 'unmerged-index') return step === 'abort' ? ['merge', '--abort'] : ['commit', '--no-edit']
  return [op, `--${step}`]
}
/** Which side `git checkout` takes for "mine". During a rebase git's "ours" is the branch being
 *  rebased onto, and when changes put aside come back (`unmerged-index`) "theirs" is those
 *  changes: in both, mine is "theirs". */
export const takeSide = (op: string | null, side: 'mine' | 'theirs'): '--ours' | '--theirs' =>
  (op === 'rebase' || op === 'unmerged-index') === (side === 'mine') ? '--theirs' : '--ours'

// Questions asked first (plans/W33 §3.2 "Questions").

export interface Question { title: string, description: string, action: string }
export function deleteBranchQuestion(b: Branch, unique: number): Question {
  if (b.kind === 'remote') return { title: `Delete ${onRemote(b)} on ${remoteOf(b)}?`, description: `The branch goes from the remote for everyone who uses it. Local branches stay.`, action: 'Delete on the remote' }
  return {
    title: `Delete ${b.name}?`,
    description: unique
      ? `${unique === 1 ? '1 commit is' : `${unique} commits are`} on ${b.name} and no other branch: they go with it.`
      : 'Every commit on it is on another branch too.',
    action: 'Delete',
  }
}
export function resetQuestion(sha: string, branch: string, mode: 'soft' | 'mixed' | 'hard', changed: number): Question {
  const to = `${branch} goes back to ${sha.slice(0, 7)}`
  if (mode === 'hard') return { title: `Reset ${branch} and throw away the changes?`, description: `${to}. The commits after it and ${changed ? `the uncommitted changes to ${changed === 1 ? '1 file' : `${changed} files`}` : 'their changes'} are thrown away.`, action: 'Reset and throw away' }
  return { title: `Reset ${branch} to ${sha.slice(0, 7)}?`, description: `${to}; the changes of the commits after it stay, ${mode === 'soft' ? 'staged' : 'not staged'}.`, action: 'Reset' }
}
export const forcePushQuestion = (b: Branch): Question => ({
  title: `Replace ${b.upstream ?? b.name} with ${b.name}?`,
  description: `The remote branch is set to yours; ${b.behind ? `${b.behind === 1 ? '1 commit' : `${b.behind} commits`} there that you haven't pulled go` : 'commits there you don\'t have go'}. git refuses if someone pushed since you last fetched.`,
  action: 'Push, replacing',
})
export const dropStashQuestion = (s: Stash): Question => ({ title: 'Drop what was put aside?', description: `"${s.message}" is thrown away.`, action: 'Drop' })

// Pull requests (plans/W33 §3.1 "Pull requests").

const Who = z.object({ login: z.string() }).passthrough().nullish()
const Check = z.object({
  __typename: z.string().optional(),
  name: z.string().optional(),
  context: z.string().optional(),
  status: z.string().optional(),
  conclusion: z.string().nullish(),
  state: z.string().optional(),
  detailsUrl: z.string().nullish(),
  targetUrl: z.string().nullish(),
}).passthrough()
export const PR_LIST_FIELDS = 'number,title,state,isDraft,author,headRefName,baseRefName,updatedAt,reviewDecision,statusCheckRollup'
export const PullRow = z.object({
  url: z.string().optional(),
  number: z.number(),
  title: z.string(),
  state: z.string(),
  isDraft: z.boolean(),
  author: Who,
  headRefName: z.string(),
  baseRefName: z.string(),
  updatedAt: z.string(),
  reviewDecision: z.string().nullish(),
  statusCheckRollup: z.array(Check).nullish(),
})
export type PullRow = z.infer<typeof PullRow>
export const PULL_FIELDS = `${PR_LIST_FIELDS},id,headRefOid,baseRefOid,headRepository,headRepositoryOwner,isCrossRepository,mergeStateStatus,maintainerCanModify,mergedAt,body,url,mergeable,reviews,comments,commits,changedFiles,additions,deletions,assignees,labels,milestone,reviewRequests,latestReviews,closingIssuesReferences`
const Label = z.object({ name: z.string(), color: z.string().optional(), description: z.string().nullish() }).passthrough()
export type Label = z.infer<typeof Label>
export const Pull = PullRow.extend({
  id: z.string(),
  headRefOid: z.string(),
  baseRefOid: z.string(),
  headRepository: z.object({ name: z.string(), nameWithOwner: z.string().optional() }).nullish(),
  headRepositoryOwner: Who,
  isCrossRepository: z.boolean().optional(),
  mergeStateStatus: z.string().optional(),
  maintainerCanModify: z.boolean().optional(),
  mergedAt: z.string().nullish(),
  body: z.string(),
  url: z.string(),
  mergeable: z.string().nullish(),
  reviews: z.array(z.object({ author: Who, state: z.string(), body: z.string(), submittedAt: z.string().nullish() }).passthrough()),
  /** `id` names a comment to GitHub, for editing or deleting it (W47 §2.3). */
  comments: z.array(z.object({ id: z.string().optional(), author: Who, body: z.string(), createdAt: z.string(), viewerDidAuthor: z.boolean().optional() }).passthrough()),
  commits: z.array(z.object({ oid: z.string(), messageHeadline: z.string(), committedDate: z.string(), authors: z.array(z.object({ login: z.string().nullish(), name: z.string().nullish() }).passthrough()) }).passthrough()),
  files: z.array(z.object({ path: z.string(), additions: z.number(), deletions: z.number() })).nullish(),
  additions: z.number(),
  deletions: z.number(),
  /** GitHub's total, independent of the files loaded so far. */
  changedFiles: z.number().optional(),
  assignees: z.array(z.object({ login: z.string() }).passthrough()).default([]),
  labels: z.array(Label).default([]),
  milestone: z.object({ number: z.number().optional(), title: z.string() }).passthrough().nullish(),
  /** Reviews asked for and not yet given: a person (`login`) or a team (`name`). */
  reviewRequests: z.array(z.object({ login: z.string().optional(), name: z.string().optional() }).passthrough()).default([]),
  latestReviews: z.array(z.object({ author: Who, state: z.string() }).passthrough()).default([]),
  closingIssuesReferences: z.array(z.object({ number: z.number(), url: z.string().optional() }).passthrough()).default([]),
})
export type Pull = z.infer<typeof Pull>

/** A request's state as its tab shows it (W47 §3.6). */
export type PullState = 'open' | 'draft' | 'merged' | 'closed'
export const pullState = (p: PullRow): PullState => (p.state === 'MERGED' ? 'merged' : p.state === 'CLOSED' ? 'closed' : p.isDraft ? 'draft' : 'open')
/** The request waits on the user `me` (W47 §3, a tab's mark): their review is asked for, or it
 *  is theirs, open, and has changes requested or a check failing. */
export function waitsOn(p: Pull, me: string): boolean {
  if (p.reviewRequests.some(r => r.login === me)) return true
  if (p.author?.login !== me || p.state !== 'OPEN') return false
  return p.reviewDecision === 'CHANGES_REQUESTED' || checksOf(p.statusCheckRollup).some(c => c.state === 'fail')
}
/** `gh pr edit` arguments that take a list from `before` to `after`: `--add-<what>` and
 *  `--remove-<what>`, comma-separated; none when nothing changed. */
export function listEdit(what: 'label' | 'reviewer' | 'assignee', before: string[], after: string[]): string[] {
  const add = after.filter(x => !before.includes(x))
  const drop = before.filter(x => !after.includes(x))
  return [...(add.length ? [`--add-${what}`, add.join(',')] : []), ...(drop.length ? [`--remove-${what}`, drop.join(',')] : [])]
}
/** GitHub's own calls for a comment that isn't the user's last: `gh pr comment` edits and
 *  deletes only that one (W47 §2.3). */
export const editCommentArgs = (id: string, body: string): string[] => ['api', 'graphql', '-f', 'query=mutation($id: ID!, $body: String!) { updateIssueComment(input: {id: $id, body: $body}) { issueComment { id } } }', '-f', `id=${id}`, '-f', `body=${body}`]
export const deleteCommentArgs = (id: string): string[] => ['api', 'graphql', '-f', 'query=mutation($id: ID!) { deleteIssueComment(input: {id: $id}) { clientMutationId } }', '-f', `id=${id}`]

// Issues (plans/W49-more-in-tabs.md §3.3), as a request's tab reads a request.
export const ISSUE_FIELDS = 'number,title,state,stateReason,author,body,url,createdAt,comments,assignees,labels,milestone,closedByPullRequestsReferences'
export const Issue = z.object({
  number: z.number(),
  title: z.string(),
  state: z.string(),
  stateReason: z.string().nullish(),
  author: Who,
  body: z.string(),
  url: z.string(),
  createdAt: z.string(),
  comments: Pull.shape.comments,
  assignees: Pull.shape.assignees,
  labels: Pull.shape.labels,
  milestone: Pull.shape.milestone,
  /** The pull requests that close it when they merge. */
  closedByPullRequestsReferences: z.array(z.object({ number: z.number(), url: z.string().optional() }).passthrough()).default([]),
})
export type Issue = z.infer<typeof Issue>
export type IssueState = 'open' | 'closed'
export const issueState = (i: Issue): IssueState => (i.state === 'CLOSED' ? 'closed' : 'open')
export const RepoInfo = z.object({
  viewerPermission: z.string().nullish(),
  isArchived: z.boolean().optional(),
  isFork: z.boolean().optional(),
  parent: z.object({ name: z.string(), owner: z.object({ login: z.string() }) }).transform(p => ({ nameWithOwner: `${p.owner.login}/${p.name}` })).nullish(),
  nameWithOwner: z.string(),
  url: z.string(),
  defaultBranchRef: z.object({ name: z.string() }).nullish(),
  mergeCommitAllowed: z.boolean(),
  squashMergeAllowed: z.boolean(),
  rebaseMergeAllowed: z.boolean(),
})
export type RepoInfo = z.infer<typeof RepoInfo>
export const REPO_FIELDS = 'nameWithOwner,url,defaultBranchRef,mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed,viewerPermission,isArchived,isFork,parent'

export type PullFilter = 'open' | 'mine' | 'review' | 'all'
export const PULL_FILTERS: { value: PullFilter, label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'mine', label: 'Mine' },
  { value: 'review', label: 'To review' },
  { value: 'all', label: 'All' },
]

export interface CheckState { name: string, state: 'pass' | 'fail' | 'pending' | 'skip', url?: string }
const PASS = new Set(['SUCCESS', 'NEUTRAL'])
const SKIP = new Set(['SKIPPED', 'STALE'])
export function checksOf(rollup: PullRow['statusCheckRollup']): CheckState[] {
  return (rollup ?? []).map((c) => {
    const name = c.name ?? c.context ?? 'check'
    const url = c.detailsUrl ?? c.targetUrl ?? undefined
    // A status (`state`) or a check run (`status` until it completes, then `conclusion`).
    const end = c.status ? (c.status === 'COMPLETED' ? c.conclusion : undefined) : c.state
    if (!end || end === 'PENDING' || end === 'EXPECTED') return { name, state: 'pending' as const, url }
    return { name, state: PASS.has(end) ? 'pass' as const : SKIP.has(end) ? 'skip' as const : 'fail' as const, url }
  })
}
/** The checks in a few words: "checks passing", "2 checks failing", "checks running". */
export function checksLine(checks: CheckState[]): string | undefined {
  if (!checks.length) return undefined
  const failed = checks.filter(c => c.state === 'fail').length
  if (failed) return `${failed === 1 ? '1 check' : `${failed} checks`} failing`
  if (checks.some(c => c.state === 'pending')) return 'checks running'
  return 'checks passing'
}
const REVIEW: Record<string, string> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes requested', REVIEW_REQUIRED: 'review required' }
/** A request's second line: author, what merges into what, the review, the checks. */
export function pullLine(p: PullRow): string {
  return [
    p.author?.login,
    `${p.headRefName} → ${p.baseRefName}`,
    p.isDraft ? 'draft' : p.state === 'OPEN' ? undefined : p.state.toLowerCase(),
    p.reviewDecision ? REVIEW[p.reviewDecision] : undefined,
    checksLine(checksOf(p.statusCheckRollup)),
  ].filter(Boolean).join(' · ')
}
/** Reviews (a request's) and comments in the order they came; a comment keeps its `id`, and
 *  `mine` when the user wrote it, for Edit and Delete (W47 §3.2). */
export function conversation(p: Pick<Pull, 'comments'> & { reviews?: Pull['reviews'] }): { who: string, when: string, text: string, verdict?: string, id?: string, mine?: boolean }[] {
  return [
    ...(p.reviews ?? []).filter(r => r.body || r.state !== 'COMMENTED').map(r => ({ who: r.author?.login ?? 'someone', when: r.submittedAt ?? '', text: r.body, verdict: REVIEW[r.state] ?? (r.state === 'COMMENTED' ? undefined : r.state.toLowerCase()) })),
    ...p.comments.map(c => ({ who: c.author?.login ?? 'someone', when: c.createdAt, text: c.body, id: c.id, mine: c.viewerDidAuthor })),
  ].sort((a, b) => a.when.localeCompare(b.when))
}

/** Why there are no pull requests to show, when gh can't give them: what to do in words. */
export function ghTrouble(e: unknown): string {
  const m = message(e)
  if (/gh isn't installed/.test(m)) return 'GitHub\'s command-line tool, gh, isn\'t installed. Get it from cli.github.com, then sign in with `gh auth login`.'
  if (/GH_TOKEN|gh auth login|not logged in|authentication/i.test(m) && !/known GitHub host/.test(m)) return 'gh isn\'t signed in to GitHub. Sign in with `gh auth login` in a terminal.'
  if (/not a git repository|no git remotes|no remotes/i.test(m)) return 'Choose a Git repository with a GitHub remote, or paste a pull request URL.'
  if (/known GitHub host/i.test(m)) return 'This repository\'s remote isn\'t on GitHub.'
  return m
}

/** owner/repo of a GitHub remote's URL (https, ssh or scp form); undefined elsewhere. */
export function githubSlug(url: string): string | undefined {
  return /^(?:(?:https:\/\/|ssh:\/\/git@)github\.com\/|git@github\.com:)([\w-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(url.trim())?.[1]
}

/** A new request's title and description from the commits going in (oldest first): one commit
 *  gives its own; several give the branch's name and a line each. */
export function draftPull(branch: string, commits: { subject: string, body: string }[]): { title: string, body: string } {
  if (commits.length === 1) return { title: commits[0]!.subject, body: commits[0]!.body }
  const title = branch.replace(/^[^/]+\//, '').replace(/[-_]+/g, ' ')
  return { title: title.charAt(0).toUpperCase() + title.slice(1), body: commits.map(c => `- ${c.subject}`).join('\n') }
}
