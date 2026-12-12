// What a tool call shows: omp's tool names and argument shapes, so cards don't need to know them.
import type { ImageBlock } from './schema'
import { KIND_ICON, artifactTargets, kindOf, titleOf } from './artifacts'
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
  recall: 'i-lucide-brain-circuit',
  retain: 'i-lucide-bookmark-plus',
  reflect: 'i-lucide-lightbulb',
  memory_edit: 'i-lucide-brain-cog',
  learn: 'i-lucide-graduation-cap',
  artifact_comments: 'i-lucide-message-square-text',
  github: 'i-lucide-github',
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
  /** What the call was for, in the words omp's tool sent with it ("Drawing the panel's shadow
   *  apart from the panel"): the row says this instead of verb and subject, which stay its
   *  tooltip (plans/W32-work-rows.md §3.2). */
  sentence?: string
  /** The artifact a `write` or `edit` made or changed: the row names it by its title and opens
   *  it (plans/W19-artifact-fold.md §3.1). A failed call keeps its path. */
  artifact?: string
  /** Lines an edit added and removed. */
  added?: number
  removed?: number
  /** The jobs a `wait` call waits on, with how far each has got. */
  jobs?: WaitJob[]
  /** Commits an `eval` cell made with omp's `commit` namespace. */
  commits?: Commit[]
  /** The pull request a `github` call names, which its row opens in the Git view (plans/W33 §3.4). */
  pull?: number
  /** Pictures the result carries: an image `read`, a screenshot, a figure from `eval`. */
  images: ImageBlock[]
}

/** One job in a `wait` call's details (omp's `JobSnapshot`); its live updates refresh them. */
export interface WaitJob {
  id: string
  /** omp 19.4: running, completed, failed, cancelled. */
  status: string
  /** What it is for: the model's words, else omp's label (a command line, an agent's name). */
  title: string
  /** Run time at the snapshot. */
  durationMs?: number
  /** A subagent (`task`) rather than a command or code. */
  agent: boolean
}

function waitJobs(details: Record<string, unknown> | undefined): WaitJob[] | undefined {
  if (!Array.isArray(details?.jobs) || !details.jobs.length) return undefined
  return details.jobs.flatMap((j: Record<string, unknown>) => (typeof j?.id === 'string'
    ? [{ id: j.id, status: str(j.status) ?? 'running', title: str(j.intent) || str(j.label) || j.id, durationMs: typeof j.durationMs === 'number' ? j.durationMs : undefined, agent: j.type === 'task' }]
    : []))
}

/** A wait as what it waits on. While jobs run, the row is those jobs running ("Running sleep 150",
 *  "Running 3 jobs · 1 done"): a wait on commands is the commands working. Agents read as
 *  "Waiting on 2 of 3 agents". omp's wait can return before every job ends, so once done it names
 *  the ones that finished (one or two by name) and counts the rest. */
function waitRow(jobs: WaitJob[], running: boolean): { verb: string, subject: string, after?: string } {
  const noun = (n: number) => (jobs.every(j => j.agent) ? (n === 1 ? 'agent' : 'agents') : n === 1 ? 'job' : 'jobs')
  const ended = jobs.filter(j => j.status !== 'running')
  const open = jobs.filter(j => j.status === 'running')
  const done = ended.length ? `· ${ended.length} done` : undefined
  if (running && open.length && !open.some(j => j.agent)) return { verb: 'Running', subject: jobNames(open.map(j => j.title)), after: done }
  if (running && open.length && open.length <= 2) return { verb: 'Waiting on', subject: open.map(j => j.title).join(' and '), after: done }
  if (running) return { verb: 'Waiting on', subject: `${open.length} of ${jobs.length} ${noun(jobs.length)}`, after: done }
  const named = ended.length ? ended : jobs
  const after = !open.length ? undefined : ended.length ? `· ${open.length} still running` : '· still running'
  return { verb: 'Waited for', subject: named.length <= 2 ? named.map(j => j.title).join(' and ') : `${named.length} ${noun(named.length)}`, after }
}
const jobNames = (titles: string[]) => (titles.length <= 2 ? titles.join(' and ') : `${titles.length} jobs`)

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
  // Before its first update a wait doesn't say what it waits on: jobs, agents or messages.
  wait: ['Waiting', 'Waited'],
}

/** Tools whose row names what they read, looked for or opened: that is clearer than why. Any
 *  other call that came with an intent says the intent (plans/W32-work-rows.md W32.D2). */
const NAMES_TARGET = new Set(['read', 'grep', 'glob', 'find', 'web_search', 'browser', 'task', 'ask'])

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

/** A commit omp's eval `commit` namespace made (plans/W10-git.md §3.3). */
export interface Commit {
  branch: string
  sha: string
  subject: string
  paths: string[]
  amended: boolean
}
// What `commit.commit()` and a draft's `commit()` log into the cell's output, per commit (omp's
// `commit/selective/prelude-definition.ts`): `[main 67ede9ab81] subject`, maybe `amended …`,
// then `5 path(s): a, b`.
const COMMITTED = /^\[(\S+) ([0-9a-f]{7,40})\] (.+)\n(amended .*\n)?\d+ path\(s\): (.*)$/gm
export const commitsOf = (output: string): Commit[] => [...output.matchAll(COMMITTED)].map(m => ({ branch: m[1]!, sha: m[2]!, subject: m[3]!, amended: !!m[4], paths: m[5]!.split(', ') }))

/** An `eval` call that commits: "Committing *subject*", then "Committed *subject* · 3 files"
 *  opening to the hashes and paths, or "Couldn't commit" with the error. Undefined for other
 *  code, and for code that commits nothing after all. */
function commitRow(a: Record<string, unknown>, output: string, status: ToolView['status']): { verb: string, subject: string, after?: string, content?: string, commits?: Commit[] } | undefined {
  const code = str(a.code) ?? ''
  if (!/\bcommit\.(?:draft|commit)\(/.test(code) || !/\.commit\(/.test(code)) return undefined
  const said = /\.commit\(\s*(["'`])((?:\\.|(?!\1).)*)\1/.exec(code)?.[2] ?? ''
  if (status === 'running') return { verb: 'Committing', subject: said }
  if (status === 'error') return { verb: 'Couldn\'t commit', subject: said }
  const commits = commitsOf(output)
  if (!commits.length) return undefined
  const files = new Set(commits.flatMap(c => c.paths)).size
  const one = commits.length === 1 ? commits[0]! : undefined
  return {
    verb: one ? (one.amended ? 'Amended the last commit:' : 'Committed') : 'Made',
    subject: one ? one.subject : `${commits.length} commits`,
    after: `· ${files} ${files === 1 ? 'file' : 'files'}`,
    content: commits.map(c => `${c.sha.slice(0, 7)} on ${c.branch}  ${c.subject}\n${c.paths.map(p => `  ${p}`).join('\n')}`).join('\n\n'),
    commits,
  }
}

/** omp's memory tools: their rows open the Memory view (plans/W9 §3.4). */
export const MEMORY_TOOLS: ReadonlySet<string> = new Set(['recall', 'retain', 'reflect', 'memory_edit', 'learn'])

/** [while running, once done] per `memory_edit` op. */
const MEMORY_EDITS: Record<string, [string, string]> = {
  update: ['Changing a memory to', 'Changed a memory to'],
  forget: ['Forgetting a memory', 'Forgot a memory'],
  invalidate: ['Retiring a memory', 'Retired a memory'],
}

/** omp's memory tools (plans/W9-memory.md §3.1): what was recalled, kept or changed, in words.
 *  `recall` counts its finds from omp's "Found N relevant memories" line. */
function memoryRow(name: string, a: Record<string, unknown>, call: ToolView, output: string, running: boolean): { verb: string, subject: string, after?: string, content?: string } | undefined {
  switch (name) {
    case 'recall': {
      const n = Number(/^Found (\d+) relevant/.exec(output)?.[1] ?? 0)
      const verb = running ? 'Recalling memories about' : n ? `Recalled ${n} ${n === 1 ? 'memory' : 'memories'} about` : /^No relevant/.test(output) ? 'Found no memories about' : 'Recalled memories about'
      return { verb, subject: str(a.query) ?? '' }
    }
    case 'retain': {
      const items = Array.isArray(a.items) ? a.items.flatMap(i => (typeof i?.content === 'string' ? [i.content as string] : [])) : []
      return { verb: running ? 'Remembering' : 'Remembered', subject: items[0] ?? '', after: items.length > 1 ? `+${items.length - 1} more` : undefined, content: items.length > 1 ? items.map(i => `- ${i}`).join('\n') : undefined }
    }
    case 'reflect':
      return { verb: running ? 'Thinking back over' : 'Thought back over', subject: str(a.query) ?? '' }
    case 'learn':
      return { verb: running ? 'Learning' : 'Learned', subject: str(a.memory) ?? '' }
    case 'memory_edit': {
      const verbs = MEMORY_EDITS[str(a.op) ?? ''] ?? ['Changing a memory', 'Changed a memory']
      const status = str(call.result?.details?.status)
      return { verb: verbs[running ? 0 : 1], subject: a.op === 'update' ? str(a.content) ?? '' : '', after: status === 'not_found' ? '· not found' : status === 'not_editable' ? '· can\'t be changed' : undefined }
    }
  }
  return undefined
}

/** The comments tool (plans/W14-artifacts.md §3.3): what it did, on which document. */
function commentRow(a: Record<string, unknown>, running: boolean): { verb: string, subject: string, content?: string } {
  const subject = titleOf(String(a.artifact ?? '').replace(/^local:\/\/artifacts\//, ''))
  if (a.op === 'reply') return { verb: running ? 'Replying to a comment on' : 'Replied to a comment on', subject, content: str(a.text) }
  if (a.op === 'add') return { verb: running ? 'Commenting on' : 'Commented on', subject, content: str(a.text) }
  return { verb: running ? 'Reading the comments on' : 'Read the comments on', subject }
}

const SEARCHES: Record<string, string> = { search_issues: 'issues', search_prs: 'pull requests', search_code: 'code', search_commits: 'commits', search_repos: 'repositories' }
/** omp's `github` tool (plans/W33-git-window.md §3.4): what it did, with the request's number,
 *  instead of a wrench and raw arguments. */
function githubRow(a: Record<string, unknown>, output: string, details: Record<string, unknown> | undefined, running: boolean): { verb: string, subject: string, after?: string, pull?: number } | undefined {
  const op = str(a.op) ?? ''
  const prs = (Array.isArray(a.pr) ? a.pr : [a.pr]).map(p => Number(String(p ?? '').replace(/^.*\/pull\/|#/g, ''))).filter(n => n > 0)
  const n = prs[0] ?? Number(/\/pull\/(\d+)/.exec(output)?.[1] ?? 0)
  const pr = n ? `pull request #${n}` : 'a pull request'
  const both = (doing: string, done: string) => (running ? doing : done)
  if (op === 'pr_create') return { verb: both('Opening', 'Opened'), subject: n ? `${pr}: ${str(a.title) ?? ''}`.replace(/: $/, '') : str(a.title) ?? 'a pull request', pull: n || undefined }
  if (op === 'pr_update') return { verb: both('Updating', 'Updated'), subject: pr, pull: n || undefined }
  if (op === 'pr_checkout') return { verb: both('Checking out', 'Checked out'), subject: prs.length > 1 ? `${prs.length} pull requests` : pr, after: 'into a worktree', pull: prs.length === 1 ? n : undefined }
  if (op === 'pr_push') return { verb: both('Pushing the branch of', 'Pushed the branch of'), subject: pr, pull: n || undefined }
  if (op === 'run_watch') {
    const end = str(details?.conclusion)
    return { verb: both('Watching', 'Watched'), subject: 'the CI run', after: running || !end ? undefined : `· ${end === 'success' ? 'passed' : end === 'failure' ? 'failed' : end}` }
  }
  if (op === 'repo_view') return { verb: both('Reading', 'Read'), subject: str(a.repo) ?? 'the repository', after: 'on GitHub' }
  if (op === 'file_read') return { verb: both('Reading', 'Read'), subject: str(a.path) ?? '/', after: `on GitHub${str(a.repo) ? ` in ${str(a.repo)}` : ''}` }
  if (SEARCHES[op]) return { verb: both('Searching GitHub', 'Searched GitHub'), subject: `${SEARCHES[op]} for ${str(a.query) ?? '…'}` }
  return undefined
}

export function toolCallView(call: ToolView): ToolCallView {
  const a = call.args
  const diff = str(call.result?.details?.diff)
  const lines = diff ? parseDiff(diff) : undefined
  const verbs = VERBS[call.name]
  const running = call.status === 'running'
  const jobs = call.name === 'wait' ? waitJobs(call.result?.details) : undefined
  const output = call.result?.content.map(b => (b.type === 'text' ? b.text : '')).join('') ?? ''
  const memory = memoryRow(call.name, a, call, output, running)
  const commit = call.name === 'eval' ? commitRow(a, output, call.status) : undefined
  // A wait read from a session file has no report yet: the jobs its agent started before it.
  const waiting = !jobs && running && call.waitsOn?.length ? { verb: 'Running', subject: jobNames(call.waitsOn) } : undefined
  // A call that went to the background ended at once; its command goes on as a job.
  const started = call.status === 'done' && (call.result?.details?.async as { state?: unknown } | undefined)?.state === 'running' ? { verb: 'Started', after: 'in the background' } : undefined
  // Tools whose sentence comes from what they did, not a fixed verb.
  const comment = call.name === 'artifact_comments' ? commentRow(a, running) : undefined
  const github = call.name === 'github' ? githubRow(a, output, call.result?.details, running) : undefined
  const own: { verb: string, subject: string, after?: string } | undefined = call.name === 'todo' ? todoRow(a, running) : jobs ? waitRow(jobs, running) : memory ?? commit ?? comment ?? github ?? waiting
  // Agents write to each other at `agent://<name>`: that is a message, not a file.
  const peer = call.name === 'write' ? /^agent:\/\/([^?]+)/.exec(str(a.path) ?? '')?.[1] : undefined
  if (peer) {
    return { verb: running ? 'Sending a message to' : 'Sent a message to', icon: 'i-lucide-send', subject: peer, content: str(a.content), output: '', images: [] }
  }
  const artifacts = call.status === 'error' ? [] : artifactTargets(call)
  return {
    sentence: own || started || artifacts.length || NAMES_TARGET.has(call.name) ? undefined : call.intent?.trim() || undefined,
    verb: own?.verb ?? started?.verb ?? (verbs ? verbs[running ? 0 : 1] : running ? `Running ${call.name}` : call.name),
    after: own ? own.after : started?.after ?? verbs?.[2],
    added: lines?.filter(l => l.kind === 'add').length,
    removed: lines?.filter(l => l.kind === 'del').length,
    icon: commit ? 'i-lucide-git-commit-horizontal' : artifacts[0] ? KIND_ICON[kindOf(artifacts[0])] : ICONS[call.name] ?? 'i-lucide-wrench',
    artifact: artifacts[0],
    // A search names what it looked for, not where.
    subject: own?.subject ?? (artifacts.length ? artifacts.map(titleOf).join(', ') : undefined) ?? (call.name === 'grep' ? str(a.pattern) : undefined) ?? str(a.command) ?? str(a.path) ?? patchPath(str(a.input)) ?? str(call.result?.details?.path) ?? str(a.pattern) ?? str(a.query) ?? str(a.url) ?? call.intent ?? '',
    command: call.name === 'bash' ? str(a.command) : undefined,
    content: call.name === 'write' ? str(a.content) : memory?.content ?? commit?.content ?? comment?.content,
    diff: lines,
    // A commit opens to its hashes and paths; the draft omp printed around them is for the model.
    output: commit?.commits ? '' : output,
    images: call.result?.content.filter((b): b is ImageBlock => b.type === 'image') ?? [],
    // A picture says what the call was for; its raw arguments under it would only be noise.
    rawArgs: ['bash', 'write', 'edit', 'artifact_comments'].includes(call.name) || memory || jobs || commit || github || call.result?.content.some(b => b.type === 'image') ? undefined : a,
    jobs,
    commits: commit?.commits,
    pull: github?.pull,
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
