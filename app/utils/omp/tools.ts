// What a tool call shows: omp's tool names and argument shapes, so cards don't need to know them.
import { imageBlock } from './schema'
import type { ImageBlock } from './schema'
import { KIND_ICON, artifactTargets, kindOf, titleOf } from './artifacts'
import type { Part, ToolView } from './transcript'

const ICONS: Record<string, string> = {
  bash: 'i-lucide-square-terminal',
  ask_in_terminal: 'i-lucide-square-terminal',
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
  ompi_report: 'i-lucide-message-square-warning',
  github: 'i-lucide-github',
  gitlab: 'i-lucide-gitlab',
  ast_edit: 'i-lucide-replace',
  ast_grep: 'i-lucide-scan-search',
  resolve: 'i-lucide-check-check',
  reject: 'i-lucide-x',
  debug: 'i-lucide-bug',
  checkpoint: 'i-lucide-flag',
  rewind: 'i-lucide-undo-2',
  context_notes: 'i-lucide-notebook-pen',
  new_context: 'i-lucide-rotate-ccw',
  manage_skill: 'i-lucide-sparkles',
  security_scan: 'i-lucide-shield-check',
  generate_image: 'i-lucide-image',
  tts: 'i-lucide-volume-2',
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
  /** Facts after the row's sentence: "exit 2", "timed out after 30 s", "2.4 s", "2 errors". */
  marks?: Mark[]
  /** The row's tooltip when it isn't the subject: a service's pid. */
  title?: string
  /** An `eval` cell's code, drawn highlighted in its language. */
  code?: { text: string, lang: string }
  /** An `eval` cell's tables, JSON and Markdown, each in place of the text it printed. */
  views?: CellView[]
  /** Files a command or cell changed, each with its diff. */
  changes?: FileChange[]
  /** Problems the language server found after an edit or write. */
  problems?: string[]
  /** A web search's answer (Markdown), its sources and the engine that answered. */
  answer?: string
  sources?: Source[]
  provider?: string
  /** Where omp kept the whole output of one it cut short: `local://<id>.log`. */
  log?: string
  /** A debugger call that left the program stopped. */
  paused?: boolean
}

export interface Mark { text: string, tone?: 'error' | 'warning' }
export interface FileChange { path: string, diff: DiffLine[] }
export interface Source { title: string, url: string, host: string, date?: string }
export type CellView = { kind: 'table', columns: string[], rows: string[][] } | { kind: 'json', text: string } | { kind: 'markdown', text: string }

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
  ask_in_terminal: ['Running', 'Ran'],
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

/** All of a tool's calls together, where its verb needs an object. */
const CALLS: Record<string, string> = {
  read: 'Read files',
  write: 'Wrote files',
  edit: 'Edited files',
  bash: 'Ran commands',
  ask_in_terminal: 'Asked in the terminal',
  grep: 'Searched text',
  glob: 'Found files',
  find: 'Looked for code',
  web_search: 'Searched the web',
  browser: 'Used the browser',
  task: 'Ran tasks',
  ask: 'Asked you',
}
export const callsLabel = (name: string): string => CALLS[name] ?? VERBS[name]?.[1] ?? name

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

type Rec = Record<string, unknown>
interface Row { verb: string, subject: string, after?: string, content?: string, title?: string }
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined)
const recs = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter((x): x is Rec => !!x && typeof x === 'object') : [])
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const cell = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v) ?? '')

/** How long a run took, once that is worth saying (a second or more). */
function took(ms: unknown): Mark[] {
  if (typeof ms !== 'number' || ms < 1000) return []
  return [{ text: `${ms < 10_000 ? Math.round(ms / 100) / 10 : Math.round(ms / 1000)} s` }]
}

/** The files a `bash` or `eval` changed (omp's `changes[]`, like an edit's per-file results). */
export function fileChanges(details: Rec | undefined): FileChange[] {
  return recs(details?.changes).flatMap((c) => {
    const path = str(c.move) ?? str(c.path)
    const diff = str(c.diff)
    return path ? [{ path, diff: diff ? parseDiff(diff) : [] }] : []
  })
}

/** An edit's or write's problems, from wherever omp put them: per file, overall, or in `meta`. */
function problemsOf(details: Rec | undefined): string[] {
  const meta = details?.meta as Rec | undefined
  const all = [details?.diagnostics, ...recs(details?.perFileResults).map(p => p.diagnostics), meta?.diagnostics]
  return [...new Set(recs(all).flatMap(d => (Array.isArray(d.messages) ? d.messages.filter((m): m is string => typeof m === 'string') : [])))]
}

/** A table, JSON or Markdown view of an `eval` cell; anything else stays the text it printed. */
function cellView(v: Rec): CellView | undefined {
  const view = v.view as Rec | undefined
  const table = view?.table as Rec | undefined
  if (table && Array.isArray(table.columns) && Array.isArray(table.rows)) return { kind: 'table', columns: table.columns.map(cell), rows: table.rows.map(r => (Array.isArray(r) ? r.map(cell) : [cell(r)])) }
  if (view?.json && 'value' in (view.json as Rec)) return { kind: 'json', text: JSON.stringify((view.json as Rec).value, null, 2) }
  const md = str((view?.markdown as Rec | undefined)?.text)
  return md === undefined ? undefined : { kind: 'markdown', text: md }
}

/** A cell's language: its name on the row, its grammar for highlighting. */
const LANGS: Record<string, [string, string]> = { python: ['Python', 'python'], py: ['Python', 'python'], js: ['JavaScript', 'javascript'], javascript: ['JavaScript', 'javascript'], ts: ['TypeScript', 'typescript'], typescript: ['TypeScript', 'typescript'] }

/** [while running, once done] per `lsp` action; the subject is the symbol, query or file. */
const LSP: Record<string, [string, string]> = {
  references: ['Finding references to', 'Found references to'],
  definition: ['Looking up the definition of', 'Looked up the definition of'],
  type_definition: ['Looking up the type of', 'Looked up the type of'],
  implementation: ['Finding implementations of', 'Found implementations of'],
  hover: ['Looking up', 'Looked up'],
  symbols: ['Listing symbols in', 'Listed symbols in'],
  rename: ['Renaming', 'Renamed'],
  rename_file: ['Renaming', 'Renamed'],
  diagnostics: ['Checking problems in', 'Checked problems in'],
  code_actions: ['Looking up fixes in', 'Looked up fixes in'],
  status: ['Checking the language servers', 'Checked the language servers'],
  reload: ['Reloading the language servers', 'Reloaded the language servers'],
}

/** [while running, once done] per `debug` action. */
const DEBUG: Record<string, [string, string]> = {
  launch: ['Starting to debug', 'Started debugging'],
  attach: ['Attaching the debugger to', 'Attached the debugger to'],
  set_breakpoint: ['Setting a breakpoint at', 'Set a breakpoint at'],
  remove_breakpoint: ['Removing the breakpoint at', 'Removed the breakpoint at'],
  continue: ['Continuing', 'Continued'],
  step_over: ['Stepping over', 'Stepped over'],
  step_in: ['Stepping in', 'Stepped in'],
  step_out: ['Stepping out', 'Stepped out'],
  pause: ['Pausing the program', 'Paused the program'],
  evaluate: ['Evaluating', 'Evaluated'],
  stack_trace: ['Reading the stack', 'Read the stack'],
  variables: ['Reading the variables', 'Read the variables'],
  terminate: ['Ending the debug session', 'Ended the debug session'],
  disconnect: ['Ending the debug session', 'Ended the debug session'],
}

/** [while running, once done] per `gitlab` op; the subject is the request, issue or job. */
const GITLAB: Record<string, [string, string]> = {
  mr_update: ['Updating merge request', 'Updated merge request'],
  mr_checkout: ['Checking out merge request', 'Checked out merge request'],
  mr_push: ['Pushing the branch of merge request', 'Pushed the branch of merge request'],
  issue_view: ['Reading issue', 'Read issue'],
  pipeline_watch: ['Watching the pipeline', 'Watched the pipeline'],
  job_log: ['Reading the log of job', 'Read the log of job'],
  job_retry: ['Retrying job', 'Retried job'],
}

/** A debugger's stack frames and variables as lines; omp's shapes vary by adapter, so each
 *  frame or variable shows its name with what it has of a place or value. */
function debugState(d: Rec | undefined): string | undefined {
  const frames = recs(d?.stackFrames).map(f => [str(f.name), [str((f.source as Rec | undefined)?.path) ?? str(f.file), num(f.line)].filter(x => x !== undefined).join(':')].filter(Boolean).join('  '))
  const vars = recs(d?.variables).map(v => `${str(v.name) ?? '?'} = ${cell(v.value)}`)
  const text = [frames.length ? `Stack\n${frames.join('\n')}` : '', vars.length ? `Variables\n${vars.join('\n')}` : ''].filter(Boolean).join('\n\n')
  return text || undefined
}

/** Rows for the tools omp has beyond reading and editing (plans/W44-watching.md §3.3–3.12). */
function wordsRow(name: string, a: Rec, d: Rec | undefined, output: string, running: boolean): Row | undefined {
  const both = (doing: string, done: string) => (running ? doing : done)
  const perFile = (list: unknown) => recs(list).map(f => `${str(f.path) ?? '?'}  ${num(f.count) ?? 0}`).join('\n') || undefined
  switch (name) {
    // The bridge's report of something missing in ompi: what omp reported, in its words.
    case 'ompi_report':
      return { verb: both('Reporting to ompi', 'Reported to ompi'), subject: str(a.title) ?? '', content: str(a.details) }
    case 'bash': {
      const s = d?.service as Rec | undefined
      if (!s) return undefined
      const state = s.ready ? '· ready' : s.timedOut ? '· not ready' : '· waiting'
      return { verb: both('Starting', 'Started'), subject: str(s.name) ?? str(a.name) ?? '', after: state, title: num(s.pid) ? `pid ${s.pid as number}` : undefined }
    }
    case 'lsp': {
      const action = str(a.action) ?? ''
      const verbs = LSP[action]
      if (!verbs) return undefined
      const target = str(a.symbol) ?? str(a.query) ?? str(a.file) ?? (action === 'diagnostics' ? 'the project' : '')
      return { verb: verbs[running ? 0 : 1], subject: action === 'status' || action === 'reload' ? '' : action === 'rename_file' ? str(a.file) ?? '' : target, after: action.startsWith('rename') && str(a.new_name) ? `to ${str(a.new_name)}` : undefined }
    }
    case 'ast_edit': {
      if (running || !d || num(d.totalReplacements) === undefined) return { verb: both('Proposing replacements for', 'Proposed replacements for'), subject: str(a.pattern) ?? '' }
      const files = num(d.filesTouched) ?? recs(d.fileReplacements).length
      const parse = num(d.parseErrors) ?? (Array.isArray(d.parseErrors) ? d.parseErrors.length : 0)
      return { verb: d.applied ? 'Replaced' : 'Proposed', subject: `${count(d.totalReplacements as number, 'replacement')} in ${count(files, 'file')}`, after: parse ? `· ${count(parse, 'file')} not parsed` : undefined, content: perFile(d.fileReplacements) }
    }
    case 'ast_grep': {
      if (running || !d || num(d.matchCount) === undefined) return { verb: both('Searching for', 'Searched for'), subject: str(a.pattern) ?? '' }
      return { verb: 'Found', subject: `${count(d.matchCount as number, 'match', 'matches')} in ${count(num(d.fileCount) ?? 0, 'file')}`, after: d.limitReached ? '· limit reached' : undefined, content: perFile(d.fileMatches) }
    }
    case 'resolve':
    case 'reject': {
      const reason = str(d?.reason) ?? str(a.reason) ?? ''
      return (str(d?.action) ?? (name === 'resolve' ? 'apply' : 'discard')) === 'apply'
        ? { verb: both('Applying the proposal', 'Applied the proposal'), subject: '' }
        : { verb: both('Discarding the proposal', reason ? 'Discarded the proposal:' : 'Discarded the proposal'), subject: reason }
    }
    case 'debug': {
      const action = str(a.action) ?? ''
      const at = /stopped at (.+?)\.?$/im.exec(output)?.[1]
      const content = debugState(d)
      if (!running && at && (action === 'continue' || action.startsWith('step'))) return { verb: 'Stopped at', subject: at, content }
      const verbs = DEBUG[action]
      if (!verbs) return undefined
      const where = str(a.file) && num(a.line) !== undefined ? `${str(a.file)}:${a.line as number}` : str(a.file) ?? ''
      const subject = action === 'launch' || action === 'attach' ? str(a.program) ?? str(a.file) ?? '' : action.endsWith('breakpoint') ? where : action === 'evaluate' ? str(a.expression) ?? '' : ''
      return { verb: verbs[running ? 0 : 1], subject, after: !running && at && action !== 'pause' ? `· stopped at ${at}` : undefined, content }
    }
    case 'gitlab': {
      const op = str(a.op) ?? ''
      const ref = [a.mr, a.iid, a.issue, a.job].find(v => typeof v === 'number' || typeof v === 'string')
      if (op.startsWith('search_')) return { verb: both('Searching GitLab', 'Searched GitLab'), subject: `${op.slice(7).replace(/_/g, ' ')} for ${str(a.query) ?? '…'}` }
      if (op === 'mr_create') return { verb: both('Opening a merge request', 'Opened a merge request'), subject: str(a.title) ?? '' }
      const verbs = GITLAB[op] ?? (op.startsWith('pipeline_') ? ['Checking the pipeline', 'Checked the pipeline'] as [string, string] : undefined)
      return verbs && { verb: verbs[running ? 0 : 1], subject: ref === undefined || op.startsWith('pipeline_') ? '' : `${op.startsWith('mr_') ? '!' : '#'}${String(ref)}` }
    }
    case 'read_attachment': {
      const part = d?.documentRange as Rec | undefined
      return { verb: both('Reading attachment', 'Read attachment'), subject: str(part?.path) ?? '' }
    }
    case 'checkpoint':
      return { verb: both('Setting a checkpoint:', 'Set a checkpoint:'), subject: str(a.goal) ?? str(d?.goal) ?? '' }
    case 'rewind':
      return { verb: both('Rewinding to the checkpoint', 'Rewound to the checkpoint'), subject: '', content: str(d?.report) ?? str(a.report) }
    case 'context_notes':
      return { verb: both('Taking context notes', 'Took context notes'), subject: '' }
    case 'new_context':
      return { verb: both('Starting a new context', 'Started a new context'), subject: '' }
    case 'manage_skill':
      return { verb: both('Managing the skill', 'Managed the skill'), subject: str(a.name) ?? '' }
    case 'security_scan':
      return { verb: both('Scanning for security issues in', 'Scanned for security issues in'), subject: str(a.path) ?? 'the project' }
    case 'generate_image':
      return { verb: both('Making an image of', 'Made an image of'), subject: str(a.prompt) ?? '' }
    case 'tts':
      return { verb: both('Speaking', 'Spoke'), subject: str(a.text) ?? '' }
  }
  return undefined
}

/** Tools whose raw arguments still say more than their row: their shapes aren't known. */
const KEEP_ARGS: Record<string, true> = { context_notes: true, manage_skill: true, security_scan: true, new_context: true }

export function toolCallView(call: ToolView): ToolCallView {
  const a = call.args
  const diff = str(call.result?.details?.diff)
  const lines = diff ? parseDiff(diff) : undefined
  const verbs = VERBS[call.name]
  const running = call.status === 'running'
  const jobs = call.name === 'wait' ? waitJobs(call.result?.details) : undefined
  const details = call.result?.details
  const text = call.result?.content.map(b => (b.type === 'text' ? b.text : '')).join('') ?? ''
  // A cut output ends with where omp kept all of it.
  const log = /\n*\[raw output: (local:\/\/[^\]\s]+)\]\s*$/.exec(text)
  const output = log ? text.slice(0, log.index) : text
  const memory = memoryRow(call.name, a, call, output, running)
  const commit = call.name === 'eval' ? commitRow(a, output, call.status) : undefined
  // A wait read from a session file has no report yet: the jobs its agent started before it.
  const waiting = !jobs && running && call.waitsOn?.length ? { verb: 'Running', subject: jobNames(call.waitsOn) } : undefined
  // A call that went to the background ended at once; its command goes on as a job.
  const started = call.status === 'done' && (call.result?.details?.async as { state?: unknown } | undefined)?.state === 'running' ? { verb: 'Started', after: 'in the background' } : undefined
  // Tools whose sentence comes from what they did, not a fixed verb.
  const comment = call.name === 'artifact_comments' ? commentRow(a, running) : undefined
  const github = call.name === 'github' ? githubRow(a, output, call.result?.details, running) : undefined
  const words = wordsRow(call.name, a, details, output, running)
  const own: Row | undefined = call.name === 'todo' ? todoRow(a, running) : jobs ? waitRow(jobs, running) : memory ?? commit ?? comment ?? github ?? words ?? waiting
  // One `eval` call is one cell; a cell without an intent reads as the language it ran.
  const evalCell = call.name === 'eval' && !commit ? (recs(details?.cells)[0] ?? {}) : undefined
  const lang = evalCell && (str(evalCell.language) ?? str(details?.language) ?? str(a.language) ?? '').toLowerCase()
  const ran = evalCell && { verb: `${running ? 'Running' : 'Ran'} ${LANGS[lang!]?.[0] ?? 'code'}`, subject: str(evalCell.title) ?? str(a.title) ?? '' }
  const views = evalCell ? recs(evalCell.views).flatMap(v => cellView(v) ?? []) : []
  const cellText = evalCell && (str(evalCell.output) ?? output)
  const code = evalCell && (str(evalCell.code) ?? str(a.code))
  const shell = call.name === 'bash' || call.name === 'ask_in_terminal'
  const exit = shell ? details?.exitCode : evalCell?.exitCode
  const problems = problemsOf(details)
  const errors = problems.filter(m => /\berror\b/i.test(m)).length
  const warnings = problems.filter(m => /\bwarn(ing)?\b/i.test(m)).length
  const response = call.name === 'web_search' ? details?.response as Rec | undefined : undefined
  const answer = str(response?.answer)
  // Agents write to each other at `agent://<name>`: that is a message, not a file.
  const peer = call.name === 'write' ? /^agent:\/\/([^?]+)/.exec(str(a.path) ?? '')?.[1] : undefined
  if (peer) {
    return { verb: running ? 'Sending a message to' : 'Sent a message to', icon: 'i-lucide-send', subject: peer, content: str(a.content), output: '', images: [] }
  }
  const artifacts = call.status === 'error' ? [] : artifactTargets(call)
  return {
    sentence: own || started || artifacts.length || NAMES_TARGET.has(call.name) ? undefined : call.intent?.trim() || undefined,
    verb: own?.verb ?? started?.verb ?? ran?.verb ?? (verbs ? verbs[running ? 0 : 1] : running ? `Running ${call.name}` : call.name),
    after: own ? own.after : started?.after ?? verbs?.[2],
    title: own?.title,
    added: lines?.filter(l => l.kind === 'add').length,
    removed: lines?.filter(l => l.kind === 'del').length,
    icon: commit ? 'i-lucide-git-commit-horizontal' : artifacts[0] ? KIND_ICON[kindOf(artifacts[0])] : ICONS[call.name] ?? 'i-lucide-wrench',
    artifact: artifacts[0],
    // A search names what it looked for, not where.
    subject: own?.subject ?? ran?.subject ?? (artifacts.length ? artifacts.map(titleOf).join(', ') : undefined) ?? (call.name === 'grep' ? str(a.pattern) : undefined) ?? str(a.command) ?? str(a.path) ?? patchPath(str(a.input)) ?? str(call.result?.details?.path) ?? str(a.pattern) ?? str(a.query) ?? str(a.url) ?? call.intent ?? '',
    command: shell ? str(a.command) : undefined,
    content: call.name === 'write' ? str(a.content) : memory?.content ?? commit?.content ?? comment?.content ?? own?.content,
    diff: lines,
    // A commit opens to its hashes and paths; the draft omp printed around them is for the model.
    // A cell's views stand in for the text they printed; a search's answer for omp's note around it.
    output: commit?.commits || answer ? '' : cellText === undefined ? output : recs(evalCell!.views).reduce((t, v) => (str(v.text) && cellView(v) ? t.replace(str(v.text)!, '') : t), cellText).trim(),
    images: [
      ...call.result?.content.filter((b): b is ImageBlock => b.type === 'image') ?? [],
      ...(call.name === 'generate_image' ? recs(details?.images).flatMap(i => (str(i.data) && str(i.mimeType) ? [imageBlock(str(i.data)!, str(i.mimeType)!)] : [])) : []),
    ],
    // A picture says what the call was for; its raw arguments under it would only be noise.
    rawArgs: shell || ['write', 'edit', 'artifact_comments', 'eval', 'web_search'].includes(call.name) || memory || jobs || commit || github || (words && !KEEP_ARGS[call.name]) || call.result?.content.some(b => b.type === 'image') ? undefined : a,
    jobs,
    commits: commit?.commits,
    pull: github?.pull,
    marks: [
      ...(typeof exit === 'number' && exit ? [{ text: `exit ${exit}`, tone: 'error' as const }] : []),
      ...(details?.timedOut ? [{ text: num(details.timeoutSeconds) ? `timed out after ${details.timeoutSeconds as number} s` : 'timed out', tone: 'warning' as const }] : []),
      ...took(call.name === 'bash' ? details?.wallTimeMs : evalCell?.durationMs),
      ...(errors ? [{ text: count(errors, 'error'), tone: 'error' as const }] : []),
      ...(warnings ? [{ text: count(warnings, 'warning'), tone: 'warning' as const }] : []),
    ],
    code: code ? { text: code, lang: LANGS[lang!]?.[1] ?? lang! } : undefined,
    views: views.length ? views : undefined,
    changes: call.name === 'bash' || call.name === 'eval' ? fileChanges(details) : undefined,
    problems: problems.length ? problems : undefined,
    answer,
    sources: recs(response?.sources).flatMap(s => (str(s.url) ? [{ title: str(s.title) || str(s.url)!, url: str(s.url)!, host: hostOf(str(s.url)!), date: str(s.publishedDate) }] : [])),
    provider: str(response?.provider),
    log: log?.[1],
    paused: call.name === 'debug' && details?.state === 'stopped',
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '')
  }
  catch {
    return url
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
