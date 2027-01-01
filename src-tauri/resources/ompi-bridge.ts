// ompi bridge: an omp extension loaded with `-e` into every process ompi spawns.
// It exposes session operations that omp's RPC protocol lacks: plan mode, assistant-message
// edits and a structured context breakdown. Tree navigation and labels are native RPC
// (`navigate_tree`, `set_label`) since omp 19.4, which is ompi's minimum.
//
// Wire: the host sends the prompt `/ompi <base64url JSON {req, op, ...args}>`; the bridge
// replies with `ctx.ui.notify("ompi:" + JSON {req, ok, ...})`. Slash commands are not
// written to the session file or to omp's prompt history.
//
// The interfaces below describe omp internals that are not public API. `hello` reports
// which ones exist so ompi can hide features whose functions disappeared in a newer omp.

import { basename as pathBase, dirname as pathDirname, isAbsolute, join as pathJoin, resolve as pathResolve, sep as pathSep } from 'node:path'
import { homedir } from 'node:os'
import { documentDelivery } from './document-delivery'
import { existingFiles, lookAt, peekDocument } from './documents'
import { constants, realpathSync, statSync } from 'node:fs'
import { appendFile, lstat, mkdir, open, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { conflictDiff, hasUnmerged, listConflicts, readConflict, saveConflict } from './git-conflicts'

const VERSION = 33
/** omp's composer prediction prompt (`prompts/system/composer-prediction-user.md`) as omp renders
 *  it for one suggestion, word for word (plans/W35-empty-composer.md, W35.D2). */
const PREDICTION_PROMPT = `<composer-prediction>
Predict the user's next message in this conversation. Reply with that message only, exactly as the user would type it.
- Write as the user: their voice, language, tone, and typical length, judged only from messages they typed themselves. Mirror how they phrase requests.
- Follow up on the latest assistant reply: approve, redirect, ask for the next step, or report a result.
- One line. No quotes, preamble, or markdown.
- Keep it short; usually under 20 words.
- The user is the person at the keyboard. Messages attributed to another agent, session, or tool are relayed, not theirs: \`<irc>\` blocks, and pasted notes headed with a sender (e.g. "Note from the build session: …", "From LEAD: …"). Never predict a relay or write in its sender's voice.
- No confident guess: reply exactly NO_PREDICTION
</composer-prediction>`
/** omp's deadline for a suggestion (`composer.predictionTimeoutMs`). */
const PREDICTION_TIMEOUT_MS = 15_000
/** What tells ompi a side turn's reply is in the session file (W35). */
const SIDE_PREFIX = 'ompi-side:'
/** The messages waiting to be sent later, pushed on each change (plans/W42 §3.8). */
const SCHEDULE_PREFIX = 'ompi-schedule:'
const DEFAULT_PLAN_URL = 'local://PLAN.md'
/** The most a git reply carries: omp drops a frame past 1 MiB without a word (plans/W10 §6). */
const DIFF_MAX = 900_000
/** Each side of a changed picture; two fit under the frame limit once in base64. */
const IMAGE_MAX = 300_000
const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif' }
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|ico|avif)$/i
const dataUrl = (path: string, data: Uint8Array): string => `data:${IMAGE_TYPES[path.split('.').pop()!.toLowerCase()]};base64,${Buffer.from(data).toString('base64')}`
/** git and gh as ompi runs them (plans/W33 §2.2): never asking, as omp runs gh
 *  (`FORGE_NON_INTERACTIVE_ENV`). No password or passphrase prompt, no editor, no browser
 *  sign-in; git's words in English, so the host can tell a refusal from another. */
const QUIET_ENV: Record<string, string | undefined> = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: 'true',
  GIT_EDITOR: 'true',
  GIT_SEQUENCE_EDITOR: 'true',
  GCM_INTERACTIVE: 'never',
  SSH_ASKPASS: 'false',
  SSH_ASKPASS_REQUIRE: 'force',
  GH_PROMPT_DISABLED: '1',
  GH_NO_UPDATE_NOTIFIER: '1',
  LC_ALL: undefined,
  LC_MESSAGES: 'C',
  LANGUAGE: undefined,
}
/** As long as omp gives gh (`GH_COMMAND_TIMEOUT_MS`). */
const RUN_MS = 5 * 60_000

/** Run `program` in `cwd`; never throws on a non-zero exit. What it printed is cut to fit one
 *  bridge reply (`cut`). A program that isn't installed throws "<program> isn't installed". */
function runQuiet(program: 'git' | 'gh', args: string[], cwd: string, input?: string): Promise<{ code: number, out: string, err: string, cut: boolean }> {
  return new Promise((done, fail) => {
    const p = spawn(program, args, { cwd, env: QUIET_ENV, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], windowsHide: true })
    // git can be gone before it has read all of it; its exit says why.
    p.stdin?.on('error', () => {})
    p.stdin?.end(input)
    const out: Buffer[] = []
    const err: Buffer[] = []
    let outBytes = 0
    let errBytes = 0
    let cut = false
    p.stdout.on('data', (b: Buffer) => {
      if (outBytes >= DIFF_MAX) return void (cut = true)
      out.push(b)
      outBytes += b.length
    })
    p.stderr.on('data', (b: Buffer) => {
      if (errBytes < 20_000) err.push(b)
      errBytes += b.length
    })
    const timer = setTimeout(() => p.kill(), RUN_MS)
    p.on('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      fail(e.code === 'ENOENT' ? new Error(`${program} isn't installed`) : e)
    })
    p.on('close', (code) => {
      clearTimeout(timer)
      const text = Buffer.concat(out).toString('utf8')
      done({ code: code ?? -1, out: cut ? text.slice(0, DIFF_MAX) : text, err: Buffer.concat(err).toString('utf8').slice(0, 20_000), cut })
    })
  })
}

/** How the project's words start (plans/W56-projects.md §3.4): a message holding it told omp. */
const PROJECT_MARK = '# Project: '

/** What omp is told about artifacts (plans/ARTIFACTS.md §3.2, plans/W13 §3): files the user asks
 *  for, shown beside the chat. ompi turns it off with `artifacts.set`. */
const ARTIFACTS = `# Artifacts

An artifact is a file the user keeps and opens beside the chat: a page, a document, a standalone program, a data file. Make one only when the user asks for it ("make it an artifact", "as a page", "a file I can keep") or asks you to change one they have. Everything else is answered in the conversation, as the Visuals section says: diagrams as \`mermaid\` or \`svg\` code blocks, numbers as a Markdown table, code as a code block, explanations as prose. Changes to the project's own files are made where those files are.

When asked, write one file with the \`write\` tool to \`local://artifacts/<name>.<ext>\` (not the project folder, not bare \`local://\`). Name it like a title: \`local://artifacts/pomodoro-timer.html\`. Keep it at the root unless the user asks for a folder. Include the requested folders in the path, e.g. \`local://artifacts/Research/June/notes.md\`; write creates the folders. Use / between names, never backslashes, hidden names, . or ..

Pick the kind by extension:
- \`.html\` page: one self-contained file with its CSS and JS inline. It has no network: no CDN scripts or styles, no web fonts, no remote images; write what you need yourself. It has no storage either (localStorage, cookies): keep state in variables.
- \`.md\` document.
- \`.svg\` or \`.png\` image. Give an SVG a width, a height and a viewBox.
- \`.csv\` or \`.tsv\` table: the first row names the columns.
- any other text extension: code.

To change an artifact, use \`edit\` with its full current \`local://artifacts/…\` path: not \`bash\`, not a second file. The user edits artifacts too: read one again before you change it, and keep their changes.

The user can comment on a document artifact. Read and answer comments with the \`artifact_comments\` tool, not by editing files: for each, change the document, reply, or both, and say in the reply what you changed.

Reply with one line saying what you made or changed, naming the artifact by its full path in code (\`local://artifacts/Research/June/notes.md\`): the user sees it as a link that opens it. Don't repeat its content in the reply.`

/** How to show things in a reply. omp's own prompt has this only for its terminal (`tui.renderSvg`,
 *  `renderMermaid`, `autoGraph`), so in RPC mode the model isn't told; ompi draws ```svg and
 *  ```mermaid blocks, maths and charts under number tables (`utils/markdown-visuals.ts`), in the
 *  colours named here. Joins every system prompt, artifacts on or off. */
const DRAWINGS = `# Visuals

The reader sees your reply rendered. Pick the first form that fits, one form per idea, never the same content twice:
- Numbers to compare: a Markdown table with a label column and number columns (one unit per column); a bar chart is drawn under it. Don't chart it again.
- Flow, sequence, state, classes or entities: a \`mermaid\` code block (flowchart, sequenceDiagram, stateDiagram-v2, classDiagram, erDiagram; xychart-beta for line and bar charts). It shows as a diagram.
- A drawing mermaid can't make (layout, mockup, geometry): an \`svg\` code block; it shows as a picture.
  - The viewBox sets the size: 1 unit is about 1 px, font-size 14 is body text, at most 1000 wide.
  - Colours only through currentColor and var(--fg), var(--muted), var(--border), var(--surface), var(--accent), var(--success), var(--warning), var(--error); for series var(--c1) to var(--c6). They follow the reader's theme. Never paint a background.
  - Static and self-contained: no scripts, animation, foreignObject or links to other files.
- Maths: LaTeX in $…$ inline or $$…$$ on its own line.
Don't describe a drawing again in words; add only what it doesn't say.`

/** Creator Mode's instructions (plans/W24-creator-mode.md §3.1), for the folder made plugins
 *  live in. They join the system prompt while the mode is on, as a custom mode's do. */
const creatorInstructions = (root: string) => `The user wants to change their own harness: omp, and ompi, the app they use it in. You make what they ask for as an omp plugin, and offer it; the user turns it on.

1. Before writing, read ${root}/GUIDE.md (ompi's guide: a plugin's layout, the smallest one that works, views in ompi), then omp's own docs on what you need: omp://skills/authoring-extensions.md, omp://extensions.md. They match the omp that is running.
2. Write each plugin in a folder of its own: ${root}/<name>/, the name in lowercase letters, digits and dashes. Make the smallest thing that works first.
3. Call \`offer_plugin\` with the folder. Never run \`omp plugin\` yourself (link, install, enable), and don't write in omp's own folders.
4. If the user turns it on, end your turn: ompi starts this session again so the plugin loads, then tells you whether it did. Then try what you made, and say in a line or two how to use it. To change a plugin, edit its files and offer it again.`
const OFFER_ON = 'Turn it on'
const OFFER_NOT_NOW = 'Not now'
/** The title of a terminal command's question: ompi runs it (`app/utils/terminal.ts`). */
const TERMINAL_PREFIX = 'ompi-terminal:'
/** The title of the offer's question: ompi draws its own card for it (`app/utils/omp/requests.ts`). */
const OFFER_PREFIX = 'ompi-offer:'
/** What a plugin's extension sends its view, or asks to open (plans/W24 §3.4), to ompi. */
const VIEW_PREFIX = 'ompi-view:'
/** What omp drops past 1 MiB a frame; a view message is cut off well before. */
const VIEW_MAX = 512_000

interface ContentBlock {
  type: string
  text?: string
  textSignature?: string
  id?: string
}

interface AgentMessage {
  role: string
  content: ContentBlock[] | string
  toolCallId?: string
  [key: string]: unknown
}

interface Entry {
  type: string
  id: string
  parentId: string | null
  message?: AgentMessage
  customType?: string
  content?: unknown
}

interface PlanModeState {
  enabled: boolean
  planFilePath: string
  workflow?: 'parallel' | 'iterative'
  reentry?: boolean
}

interface SessionManager {
  getSessionFile?(): string | undefined
  getCwd?(): string
  getSessionId?(): string
  getAdditionalDirectories?(): string[]
  addWorkspaceDirectory?(directory: string): Promise<string | null>
  removeWorkspaceDirectory?(directory: string): Promise<string | null>
  getEntry?(id: string): Entry | undefined
  getEntries?(): Entry[]
  appendMessageToBranch?(message: AgentMessage, parentId: string | null): string
  appendModeChange?(mode: string, data?: object): void
  /** `cost` is everything, the agents' results included; `subagentCost` their part. */
  getUsageStatistics?(): { cost: number, subagentCost: number }
}

/** A changed file as omp's git model lists it (`cli/git-tui/model/state.ts`). */
interface GitFile {
  readonly path: string
  readonly origPath?: string
  /** modified, added, deleted, renamed, untracked, conflicted */
  readonly kind: string
  readonly additions?: number
  readonly deletions?: number
}

interface GitModelLike {
  branch: string | null
  staged: GitFile[]
  unstaged: GitFile[]
  headCommit: { subject: string, body: string } | null
  refresh(): Promise<boolean>
  loadChangeStats(): Promise<unknown>
  /** Both take every file when `files` is absent or empty. */
  stage(files?: readonly { path: string }[]): Promise<void>
  unstage(files?: readonly { path: string }[]): Promise<void>
  discard(files: readonly GitFile[]): Promise<void>
  commit(message: string, options?: { amend?: boolean }): Promise<void>
  applyPatch(patch: string, options?: { cached?: boolean, reverse?: boolean }): Promise<void>
}

/** omp's native git repository (`@oh-my-pi/pi-natives/vcs`), the calls ompi makes. */
interface GitRepo {
  info(): { repoRoot: string, commonDir: string }
  linkedWorktree(): { root: string, primaryRoot: string } | null
  headSync(): { kind: string, branch?: string, commit?: string }
  operationKind(): Promise<string | null>
  diffText(options: { files?: string[], cached?: boolean }): Promise<string>
  showBlob(spec: string, maxBytes?: number): Promise<{ data: Uint8Array, truncated: boolean }>
  /** The main checkout first (plans/W16 §6). Absent from an omp that predates them. */
  worktrees?(): Promise<{ path: string, head?: string, branch?: string, detached: boolean }[]>
  /** False, and nothing removed, when the worktree has changes and `force` is off. */
  worktreeRemove?(path: string, force: boolean): Promise<boolean>
  /** Forgets worktrees whose folders are gone. */
  worktreePrune?(): Promise<unknown>
}

/** A memory kind's hooks, as `/memory` calls them (`memory-backend/types.ts`). */
interface MemoryBackend {
  stats?(agentDir: string, cwd: string, session: AgentSession): Promise<string | undefined>
  diagnose?(agentDir: string, cwd: string, session: AgentSession): Promise<string | undefined>
  enqueue(agentDir: string, cwd: string, session: AgentSession): Promise<void>
  clear(agentDir: string, cwd: string, session: AgentSession): Promise<void>
}

interface ActiveModel { id: string, provider: string, contextWindow: number }
interface AgentSession {
  sessionManager?: SessionManager
  getPlanModeState?(): PlanModeState | undefined
  setPlanModeState?(state: PlanModeState | undefined): void
  setPlanProposalHandler?(handler: ((title: string) => Promise<unknown>) | null): void
  preparePlanForReview?(title: string): Promise<unknown>
  setPlanReferencePath?(path: string): void
  hasBuiltInTool?(name: string): boolean
  getEnabledToolNames?(): string[]
  forceHeadFold?(): Promise<void>
  refreshBaseSystemPrompt?(): Promise<void>
  /** Resolves once a memory setting change has restarted the session's memory. */
  settleMemoryBackend?(): Promise<void>
  /** mnemopi's state while it is the memory in use (`mnemopi/state.ts`). */
  getMnemopiSessionState?(): { editScopedMemory(op: 'update' | 'forget' | 'invalidate', id: string, options?: { content?: string }): Promise<{ status: string, bank?: string, store?: string }> } | undefined
  setActiveToolsByName?(names: string[]): Promise<void>
  /** omp's settings, read with its `cfg…` handles (`extensibility/settings`). */
  settings?: unknown
  /** Registers the agents saved under this session's file as parked, once per stay (omp 19.5). */
  hydratePersistedSubagents?(): Promise<void>
  /** The session's extension-package lanes, so plugin modules are listed too. */
  effectiveExtensionRoots?: unknown
  /** Where each provider's credential comes from (`auth/cascade.ts`). */
  model?: ActiveModel
  isStreaming?: boolean
  agent?: { setModel?(model: ActiveModel): void }
  getContextUsage?(): { contextWindow: number, tokens: number } | undefined
  modelRegistry?: {
    authStorage?: { keys?: { source?(provider: string): { kind: string } | undefined } }
    modelsConfigPath?(): string
    reapplyModelPolicies?(): Promise<void>
    find?(provider: string, id: string): ActiveModel | undefined
    fitContextWindow?(model: ActiveModel, settings: unknown): ActiveModel
  }
  /** `/reload keep` in omp 19.7.1+, and its predecessor. */
  reloadContext?(keepCache: boolean): Promise<boolean>
  refreshSkillsAndCommands?(): Promise<void>
  promptCustomMessage?(message: { customType: string, content: string, display: boolean, attribution: 'user' }, options: {
    streamingBehavior: 'steer'
    queueChipText: string
    throwOnDrop: boolean
    onPromptAdmitted(): void
  }): Promise<boolean>
  /** omp's `/schedule`: inert until started (plans/W42 §3.8). */
  scheduledPrompts?: {
    readonly prompts: { id: number, text: string, dueAt: number }[]
    add(text: string, dueAt: number): { id: number, dueAt: number }
    cancel(id: number): unknown
    subscribe(fn: () => void): () => void
    start(): void
    stop(): void
  }
  resolveRateLimitResetAt?(signal?: AbortSignal): Promise<number | undefined>
  /** The session's `local://` folder. */
  readonly localRoot?: string
  /** omp's saved secrets, by name only (`@s:` mentions, plans/W42 §3.1). */
  userSecretStore?: Promise<{ listMeta(): Promise<unknown[]> } | undefined>
  /** A side turn on the session's model and context, which its history doesn't keep; `purpose`
   *  journals its reply as a `model_usage` entry (omp's suggestion and recap use it). */
  runEphemeralTurn?(args: { promptText: string, minimizeEffort?: boolean, purpose?: string, signal?: AbortSignal }): Promise<{ replyText: string }>
  /** omp's idle recap (and idle compaction, which ompi's run overlay turns off). */
  enableIdleMaintenance?(options: { isBlocked?: () => boolean, onRecap?: (recap: string) => void }): void
  refreshIdleMaintenance?(): void
  // ── Modes (plans/W43-modes.md) ──
  /** omp's goal mode; budgets change only through it (no RPC op). */
  goalRuntime?: { onBudgetMutated(budget: number | undefined): unknown }
  /** The role models the plan review offers to carry a plan out, in `cycleOrder`. */
  getRoleModelCycle?(order: string[]): { models: { role: string, model: { provider: string, id: string, name?: string }, thinkingLevel?: string, explicitThinkingLevel?: boolean }[] } | undefined
  /** Prewalk's pending handoff; undefined when none is armed. */
  getPrewalkState?(): { target?: { provider: string, id: string, name?: string }, thinkingLevel?: string } | undefined
  isAdvisorEnabled?(): boolean
  getAdvisorStatusOverview?(): { configured: boolean, advisors: { name: string, status: string, yielded?: boolean, backlog?: number, isPaused?: boolean }[] }
  getAdvisorStats?(): { model?: { provider: string, id: string, name?: string }, contextTokens?: number, contextWindow?: number, tokens?: { total?: number }, cost?: number }
  /** A tool as the agent calls it: services and language servers are reached through `read`,
   *  `write`, `bash` and `lsp`, as omp offers no RPC for them (plans/W44 §3.3, §3.5). */
  getToolByName?(name: string): { execute(id: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<{ content?: { type: string, text?: string }[], details?: Record<string, unknown>, isError?: boolean }> } | undefined
}

/** A service as `read proc://` reports it (`details.proc.daemons`). */
interface Daemon { key: string, state: string, pids?: number[], startedAt?: number, readyAt?: number, restartCount?: number, command?: string }
/** The command a service was started with: omp runs it through its worker shell, after ` -- `. */
const serviceCommand = (c: string | undefined) => (c && c.includes(' -- ') ? c.slice(c.indexOf(' -- ') + 4) : c)

/** How long a loop's condition command may run, as omp's `loop.conditionTimeoutMs` default. */
const LOOP_CHECK_MS = 30_000

/** A loop's `--until`/`--while` command in `cwd`, through the user's shell (plans/W43 §3.3):
 *  its exit code, -1 when it ran out of time, and the end of what it printed. */
function runCheck(command: string, cwd: string): Promise<{ code: number, out: string }> {
  return new Promise((done) => {
    const p = spawn(command, { cwd, shell: true, env: QUIET_ENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let out = ''
    const keep = (b: Buffer) => void (out = (out + b.toString('utf8')).slice(-4000))
    p.stdout.on('data', keep)
    p.stderr.on('data', keep)
    let late = false
    const timer = setTimeout(() => {
      late = true
      p.kill()
    }, LOOP_CHECK_MS)
    p.on('error', (e) => {
      clearTimeout(timer)
      done({ code: -1, out: e.message })
    })
    p.on('close', (code) => {
      clearTimeout(timer)
      done({ code: late ? -1 : (code ?? -1), out: late ? `${out}\n(stopped after ${LOOP_CHECK_MS / 1000} s)` : out })
    })
  })
}

/** One thing omp loaded, as its `/extensions` lists it (`extensibility/inventory/types.ts`). */
interface InventoryItem {
  id: string
  kind: string
  name: string
  displayName?: string
  description?: string
  trigger?: string
  path: string
  source: { provider: string, providerName: string, level: string }
  state: string
  disabledReason?: string
  shadowedBy?: string
}

interface AgentRef {
  id: string
  kind: string
  session: AgentSession | null
  /** The agent that started it (plans/W39 §2.2); absent for the session's own. */
  parentId?: string
  /** `running`, `idle`, `parked` (session closed, transcript kept) or `aborted`. */
  status?: string
  sessionFile?: string | null
  displayName?: string
  activity?: string
  lastActivity?: number
  /** What omp keeps once the agent's session is gone (`registry/agent-registry.ts`). */
  history?: {
    rootSessionId?: string
    agent?: string
    resolvedModel?: string
    metrics?: { tokens: number, requests: number, tools: number, cost: number, durationMs: number, contextTokens?: number, contextWindow?: number }
    outputPath?: string
    patchPath?: string
    branchName?: string
  }
}

interface CommandContext {
  sessionManager?: SessionManager
  ui: {
    notify(message: string, type?: 'info' | 'warning' | 'error'): void
    select?(title: string, options: string[]): Promise<string | undefined>
    input?(title: string, placeholder?: string, options?: { signal?: AbortSignal }): Promise<string | undefined>
  }
  cwd?: string
  navigateTree(targetId: string, options?: { summarize?: boolean }): Promise<{ cancelled: boolean }>
  /** Public extension API since omp 19.3. */
  getAsyncJobSnapshot?(): { running: Job[], recent: Job[] } | null
  cancelAsyncJob?(id: string): boolean
  /** omp's memory, whichever kind `memory.backend` picks (`memory-backend/runtime.ts`). */
  memory?: { status(): Promise<{ backend: string } & Record<string, unknown>>, search(query: string, options?: { limit?: number }): Promise<unknown> }
}

/** One background job, as `getAsyncJobSnapshot` lists it (the fields ompi shows). */
interface Job {
  id: string
  type: string
  status: string
  label: string
  intent?: string
  caption?: string
  startTime: number
  endTime?: number
  completionPercent?: number
}

interface ApprovalRequested {
  approvalId?: string
  toolCallId: string
  toolName: string
  prompt?: { full: string }
}

interface ExtensionApi {
  pi?: { AgentRegistry?: { global?(): { list?(): AgentRef[] } } }
  /** omp's TypeBox, for tool parameters. */
  typebox?: { Type: TypeBuilder }
  registerCommand(name: string, options: { description: string, handler(args: string, ctx: CommandContext): Promise<void> }): void
  registerTool?(tool: ToolDefinition): void
  getActiveTools?(): string[]
  setActiveTools?(names: string[]): Promise<void>
  sendMessage?(message: { customType: string, content: string, display: boolean, details?: unknown }, options?: { triggerTurn?: boolean }): void
  /** The bus every extension of the process shares (W24.0). */
  events?: { on(channel: string, listener: (data: unknown) => void): () => void, emit(channel: string, data: unknown): void }
  on?(event: 'tool_approval_requested', handler: (event: ApprovalRequested, ctx: CommandContext) => void): void
  on?(event: 'tool_call', handler: (event: ToolCall, ctx: CommandContext) => Promise<ToolCallResult | undefined>): void
  on?(event: 'before_agent_start', handler: (event: { systemPrompt: string[] }, ctx?: { sessionManager?: { getSessionId?(): string } }) => BeforeAgentStart | undefined): void
  on?(event: 'tool_execution_end' | 'agent_end', handler: (event: unknown, ctx: CommandContext) => void): void
  on?(event: 'session_shutdown' | 'session_switch' | 'session_clear', handler: () => void): void
  on?(event: 'session_start', handler: (event: unknown, ctx: CommandContext) => Promise<void>): void
}

/** The parts of TypeBox the bridge's tool uses. */
interface TypeBuilder {
  Object(props: Record<string, unknown>): unknown
  String(opts?: object): unknown
  Optional(t: unknown): unknown
  Union(ts: unknown[]): unknown
  Literal(v: string): unknown
}

interface ToolDefinition {
  name: string
  label: string
  description: string
  parameters: unknown
  loadMode?: 'essential' | 'discoverable'
  approval?: 'read' | 'write' | 'exec'
  formatApprovalDetails?(params: Record<string, unknown>): string[]
  execute(toolCallId: string, params: Record<string, unknown>, signal?: AbortSignal, onUpdate?: unknown, ctx?: CommandContext): Promise<{ content: { type: 'text', text: string }[], details?: unknown }>
}

function artifactName(value: unknown): string {
  const name = str(value, 'artifact')
  if (/[\\\p{Cc}]/u.test(name) || name.split('/').some(p => !p || p.startsWith('.') || /^[a-z]:/i.test(p)
    || (process.platform === 'win32' && /:|[. ]$/.test(p)))) throw new Error('Invalid artifact path. Use local://artifacts/ followed by a relative file name.')
  return name
}

/** Both the document and its log must stay in this session. Walk one directory at a time:
 *  recursive mkdir would follow a link even when the final file doesn't exist yet. */
async function artifactFile(folder: string, parts: string[], action: 'check' | 'read' | { append: string }): Promise<string> {
  if (!(await lstat(folder)).isDirectory()) throw new Error('Unsafe session folder.')
  const root = await realpath(folder)
  let dir = root
  const writing = typeof action === 'object'
  for (const part of parts.slice(0, -1)) {
    dir = pathJoin(dir, part)
    if (writing) await mkdir(dir).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'EEXIST') throw e
    })
    if (!(await lstat(dir)).isDirectory()) throw new Error('Unsafe artifact folder.')
  }
  if (!inside(await realpath(dir), root)) throw new Error('Outside this session.')
  const path = pathJoin(dir, parts.at(-1)!)
  const info = await lstat(path).catch((e: NodeJS.ErrnoException) => {
    if (!writing || e.code !== 'ENOENT') throw e
  })
  if (info && (!info.isFile() || info.nlink !== 1)) throw new Error('Unsafe artifact file.')
  if (action === 'check') return ''
  const flags = writing ? constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT : constants.O_RDONLY
  const file = await open(path, flags | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const current = await file.stat()
    if (!current.isFile() || current.nlink !== 1 || (info && (current.dev !== info.dev || current.ino !== info.ino))) throw new Error('Artifact changed. Try again.')
    if (!writing) return await file.readFile('utf8')
    await file.writeFile(action.append)
    return ''
  }
  finally { await file.close() }
}

/** A thread of comments, as `app/utils/omp/comments.ts` folds them (keep the two in step). */
interface CommentThread {
  id: string
  quote: string
  messages: { by: string, text: string }[]
  resolved: boolean
}

function foldComments(log: string): CommentThread[] {
  const threads = new Map<string, CommentThread>()
  for (const line of log.split('\n')) {
    let e: Record<string, unknown>
    try {
      e = JSON.parse(line) as Record<string, unknown>
    }
    catch {
      continue
    }
    const id = String(e.id)
    const t = threads.get(id)
    if (e.type === 'thread' && !t) threads.set(id, { id, quote: String(e.quote ?? ''), messages: [{ by: String(e.by), text: String(e.text) }], resolved: false })
    else if (e.type === 'reply' && t) t.messages.push({ by: String(e.by), text: String(e.text) })
    else if (e.type === 'resolve' && t) t.resolved = true
    else if (e.type === 'reopen' && t) t.resolved = false
    else if (e.type === 'delete') threads.delete(id)
  }
  return [...threads.values()]
}

interface BeforeAgentStart {
  systemPrompt?: string[]
  message?: { customType: string, content: string | { type: 'text', text: string }[], display: boolean, attribution?: 'user', details?: unknown }
}

interface ToolCall {
  toolCallId: string
  toolName: string
  input: Record<string, unknown>
}

interface ToolCallResult {
  block?: boolean
  reason?: string
}

interface BrowserTab {
  name: string
  url?: string
  title?: string
  kind?: unknown
  targetId?: unknown
}

interface ContextBreakdown {
  contextWindow: number
  usedTokens: number
  autoCompactBufferTokens?: number
  freeTokens?: number
  categories?: { label: string, tokens: number }[]
}

type Args = Record<string, unknown>
type Op = (args: Args, ctx: CommandContext) => Promise<object>

/** Tools whose `path`/`paths` name files or folders they read or change. */
const GUARDED_TOOLS = new Set(['read', 'write', 'edit', 'grep', 'glob', 'ast_grep', 'ast_edit'])
const GUARD_ALLOW = 'Allow this folder'
const GUARD_FULL = 'Switch to full access'
const GUARD_DENY = 'Deny'

/** The access mode omp runs with, from ompi's run overlay (`--config …/run-*.yml`, JSON).
 *  It is rewritten when the user changes access, so it is read on every guarded call. */
async function approvalMode(): Promise<string | undefined> {
  const argv = process.argv
  for (let i = 0; i < argv.length - 1; i++) {
    const file = argv[i + 1]!
    if (argv[i] !== '--config' || !/[\\/]run-[\w-]+\.yml$/.test(file)) continue
    try {
      const body = JSON.parse(await readFile(file, 'utf8')) as { tools?: { approvalMode?: string } }
      return body.tools?.approvalMode
    }
    catch {
      return undefined
    }
  }
  return undefined
}

/** Resolve links in an existing target, or in the parents of a file about to be created. */
function targetPath(path: string): string {
  try {
    return realpathSync.native(path)
  }
  catch (error) {
    const parent = pathDirname(path)
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === path) throw error
    return pathJoin(targetPath(parent), pathBase(path))
  }
}

/** Edit hooks give exact names; only read accepts a trailing line range. */
function callPaths({ input, toolName }: ToolCall, cwd: string): string[] {
  const raw = [input.path, ...(Array.isArray(input.paths) ? input.paths : [])]
  const out: string[] = []
  for (const p of raw) {
    if (typeof p !== 'string' || p === '' || /^[a-z][\w+.-]*:\/\//i.test(p)) continue
    const bare = toolName === 'read' ? p.replace(/:\d+(?:-\d+)?$/, '') : p
    const home = homedir()
    const expanded = bare === '~' ? home : /^~[/\\]/.test(bare) ? home + bare.slice(1) : bare
    out.push(targetPath(pathResolve(cwd, expanded)))
  }
  return out
}

const inside = (p: string, root: string): boolean => p === root || p.startsWith(root.endsWith(pathSep) ? root : root + pathSep)

// A workspace or memory change must take effect even while omp keeps the prompt cache warm.
const refreshPrompt = (s?: AgentSession) => s?.forceHeadFold ? s.forceHeadFold() : s?.refreshBaseSystemPrompt?.()

const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || v === '') throw new Error(`${name} must be a non-empty string`)
  return v
}

export default function ompiBridge(pi: ExtensionApi): void {
  const main = (): AgentSession | undefined =>
    pi.pi?.AgentRegistry?.global?.()?.list?.().find(r => r.kind === 'main')?.session ?? undefined

  const requireSession = (): AgentSession => {
    const s = main()
    if (!s) throw new Error('no live main session')
    return s
  }

  /** Runs one of the agent's own tools (plans/W44 §3.3, §3.5); a failed call is an error. The
   *  user's click is the approval, so it runs inside omp's approval wrapper
   *  (`ExtensionToolWrapper.tool`); asking "Write proc://web/kill?" after they pressed Stop
   *  would ask twice.
   *  shortcut: the wrapper's field is private in omp's types; falls back to the wrapper, which asks. */
  const runTool = async (name: string, id: string, params: Record<string, unknown>) => {
    const t = requireSession().getToolByName?.(name)
    if (!t) throw new Error(`this session has no ${name} tool`)
    const r = await ((t as typeof t & { tool?: typeof t }).tool ?? t).execute(id, params)
    if (r.isError) throw new Error((r.content ?? []).map(c => c.text ?? '').join('\n') || `${name} failed`)
    return r
  }

  // Loaded on first use. Dynamic on purpose: a static import of this omp internal would stop
  // the whole bridge from loading if a future omp moves it. omp only resolves literal specifiers.
  let contextModule: Promise<{ computeSessionContextBreakdown?(s: AgentSession): ContextBreakdown }> | undefined
  const loadContext = () => (contextModule ??= import('@oh-my-pi/pi-coding-agent/session/context-usage-runtime'))
  let contextViewModule: Promise<{ buildSessionContextView?(s: AgentSession, b: ContextBreakdown): { categories: { id: string, children?: { label: string, tokens: number, entries: unknown[] }[] }[] } }> | undefined
  const loadContextView = () => (contextViewModule ??= import('@oh-my-pi/pi-coding-agent/session/context-view'))
  // omp's registry of the browser tabs its `eval` prelude manages. Module state: this import
  // resolves to the instance omp itself uses.
  let tabsModule: Promise<{ listTabs?(): BrowserTab[], releaseTab?(name: string): Promise<boolean> }> | undefined
  const loadTabs = () => (tabsModule ??= import('@oh-my-pi/pi-coding-agent/tools/browser/tab-supervisor'))
  // omp's prompt history (`history.db`), which its terminal recalls with ↑ (plans/W35 §3.2).
  let historyModule: Promise<{ HistoryStorage?: { open(): { getRecent(limit: number, filter?: { cwd?: string }): { prompt: string }[], search(query: string, limit: number, filter?: { cwd?: string }): { prompt: string }[], add(prompt: string, cwd?: string, sessionId?: string): Promise<void> } } }> | undefined
  const loadHistory = () => (historyModule ??= import('@oh-my-pi/pi-coding-agent/session/history-storage'))
  // What ompi's mention list needs from inside omp (plans/W42 §3.1, §6): omp's own engine isn't
  // among the modules an extension may load, so its kinds are gathered here and in ompi.
  let mcpModule: Promise<{ MCPManager?: { instance(): { getConnectedServers(): string[], getServerResources(server: string): { resources: { uri: string, name?: string, title?: string, description?: string }[] } | undefined } | undefined } }> | undefined
  const loadMcp = () => (mcpModule ??= import('@oh-my-pi/pi-coding-agent/mcp/manager'))
  let secretsModule: Promise<{ isSecretsPasteEnabled?(v: unknown): boolean, cfgSecretsEnabled?: { get(settings: unknown): unknown } }> | undefined
  const loadSecrets = () => (secretsModule ??= import('@oh-my-pi/pi-coding-agent/secrets/settings'))
  // omp's magic keywords (`ultrathink`, …), read by the session in any mode (plans/W42 §3.9).
  let keywordsModule: Promise<{ MAGIC_KEYWORDS?: { id: string, word: string, description: string }[] }> | undefined
  const loadKeywords = () => (keywordsModule ??= import('@oh-my-pi/pi-coding-agent/modes/magic-keywords'))
  // omp's agents (plans/W39-agent-hub.md): bringing one back and messaging it as its Agent Hub's chat does.
  let agentChatModule: Promise<{ sendOperatorMessage?(id: string, text: string, options: { lifecycle: { ensureLive(id: string): Promise<unknown> } }): Promise<string> }> | undefined
  const loadAgentChat = () => (agentChatModule ??= import('@oh-my-pi/pi-coding-agent/registry/agent-chat'))
  let lifecycleModule: Promise<{ AgentLifecycleManager?: { global(): { ensureLive(id: string): Promise<unknown> } } }> | undefined
  const loadLifecycle = () => (lifecycleModule ??= import('@oh-my-pi/pi-coding-agent/registry/agent-lifecycle'))
  // What omp's `/extensions` lists, built by the same function, and the off-list it reads.
  let inventoryModule: Promise<{ loadAllExtensions?(cwd: string | undefined, disabled: string[], roots?: unknown): Promise<InventoryItem[]> }> | undefined
  const loadInventory = () => (inventoryModule ??= import('@oh-my-pi/pi-coding-agent/modes/components/extensions/state-manager'))
  let settingsModule: Promise<{ cfgDisabledExtensions?: { get(settings: unknown): string[] } }> | undefined
  const loadSettings = () => (settingsModule ??= import('@oh-my-pi/pi-coding-agent/extensibility/settings'))
  // The providers omp reads an API key for, from the environment or its credential store. From
  // the package root: `pi-ai/env-api-key` doesn't resolve inside omp 19.4.8's binary (why is unknown).
  let envKeysModule: Promise<{ listProvidersWithEnvKey?(): string[], getEnvApiKeyName?(provider: string): string | undefined }> | undefined
  const loadEnvKeys = () => (envKeysModule ??= import('@oh-my-pi/pi-ai'))
  // Every setting omp declares, by id: the memory options live in modules an extension can't
  // import (`mnemopi/*`, `sharpshooter/*`), but they all register here (plans/W9 §6).
  let registryModule: Promise<{ all?(): { id: string, override(settings: unknown, value: unknown): void }[], lookup?(id: string): { get?(settings: unknown): unknown } | undefined }> | undefined
  const loadRegistry = () => (registryModule ??= import('@oh-my-pi/pi-coding-agent/config/registry'))
  let memoryModule: Promise<{ resolveMemoryBackend?(settings: unknown): Promise<MemoryBackend> }> | undefined
  const loadMemory = () => (memoryModule ??= import('@oh-my-pi/pi-coding-agent/memory-backend'))
  // Where the `local` kind keeps its files for a project; its parent holds every kind's folder.
  let memoriesModule: Promise<{ getMemoryRoot?(agentDir: string, cwd: string): string }> | undefined
  const loadMemories = () => (memoriesModule ??= import('@oh-my-pi/pi-coding-agent/memories'))
  // omp's plugin roots and their caches (`discovery/helpers`).
  let discoveryModule: Promise<{ clearPluginRootsAndCaches?(extra?: readonly string[]): void, resolveActiveProjectRegistryPath?(cwd: string): Promise<string | null> }> | undefined
  const loadDiscovery = () => (discoveryModule ??= import('@oh-my-pi/pi-coding-agent/discovery/helpers'))
  /** The session's memory backend with the folder and project its hooks take. */
  const memoryOf = async (s: AgentSession, ctx: CommandContext) => {
    const backend = await (await loadMemory()).resolveMemoryBackend?.(s.settings)
    if (!backend) throw new Error('this omp version has no memory backends')
    const agentDir = (s.settings as { getAgentDir?(): string }).getAgentDir?.() ?? ''
    return { backend, agentDir, cwd: s.sessionManager?.getCwd?.() ?? ctx.cwd ?? '' }
  }
  const requireMemory = (ctx: CommandContext) => {
    if (!ctx.memory) throw new Error('this omp version has no memory API')
    return ctx.memory
  }
  const requireMnemopi = () => {
    const st = requireSession().getMnemopiSessionState?.()
    if (!st) throw new Error('omp\'s memory isn\'t running in this session')
    return st
  }
  let utilsModule: Promise<{ getFastembedCacheDir?(): string, getFastembedRuntimeDir?(): string }> | undefined
  const loadUtils = () => (utilsModule ??= import('@oh-my-pi/pi-utils'))
  // omp's own git engine, the one its `/git` view runs on (plans/W10-git.md §2): `GitModel` for
  // the lists, the native `vcs` binding for diffs and blobs. Both load from an extension (§6).
  let gitModule: Promise<{ GitModel?: new (cwd: string) => GitModelLike }> | undefined
  const loadGit = () => (gitModule ??= import('@oh-my-pi/pi-coding-agent/cli/git-tui/state'))
  let vcsModule: Promise<{ requireGit?(dir: string): GitRepo, gitInfo?(dir: string): unknown }> | undefined
  const loadVcs = () => (vcsModule ??= import('@oh-my-pi/pi-natives/vcs'))
  const canGit = () => Promise.all([loadGit(), loadVcs()]).then(([g, v]) => typeof g.GitModel === 'function' && typeof v.requireGit === 'function', () => false)
  /** The folder the session works in. */
  const sessionCwd = (ctx: CommandContext): string => str(main()?.sessionManager?.getCwd?.() ?? ctx.cwd, 'the session\'s folder')
  /** Another of the project's folders the Git view shows (plans/W56-projects.md §3.6), set by
   *  `git.folder`; this process only, ompi sets it again at every start. */
  let gitFolder: string | undefined
  /** The repository the Git view shows: the one around the session's folder, or `gitFolder`'s. */
  const gitCwd = (ctx: CommandContext): string => gitFolder ?? sessionCwd(ctx)
  const requireRepo = async (ctx: CommandContext): Promise<GitRepo> => {
    const vcs = await loadVcs()
    if (!vcs.requireGit) throw new Error('this omp version has no git engine ompi can use')
    return vcs.requireGit(gitCwd(ctx))
  }
  // GitModel can implicitly add every file, including the unresolved ones.
  const requireResolved = async (ctx: CommandContext) => {
    if (await hasUnmerged((await requireRepo(ctx)).info().repoRoot)) throw new Error('Resolve conflicts first.')
  }
  const gitModel = async (ctx: CommandContext): Promise<GitModelLike> => {
    const { GitModel } = await loadGit()
    if (!GitModel) throw new Error('this omp version has no git engine ompi can use')
    return new GitModel(gitCwd(ctx))
  }
  /** How many files a worktree has changed, untracked ones too; `null` when its folder can't be
   *  read (a worktree whose folder is gone). */
  const worktreeChanges = async (path: string): Promise<number | null> => {
    const { GitModel } = await loadGit()
    if (!GitModel) return null
    try {
      const m = new GitModel(path)
      await m.refresh()
      return new Set([...m.staged, ...m.unstaged].map(f => f.path)).size
    }
    catch {
      return null
    }
  }
  /** The files an op names. Never empty: omp's model reads an empty list as every file. */
  const gitPaths = (v: unknown): { path: string }[] => {
    if (!Array.isArray(v) || !v.length) throw new Error('paths must name at least one file')
    return v.map(p => ({ path: str(p, 'path') }))
  }
  let commitModule: Promise<{ generateGitCommit?(o: { cwd: string, stageIfEmpty?: boolean }): Promise<{ commit: { type: string, scope: string | null, summary: string, body: string[], footers?: string[] }, validationError: string | null }> }> | undefined
  const loadCommit = () => (commitModule ??= import('@oh-my-pi/pi-coding-agent/commit/conventional/service'))
  // omp's own file search, the one its terminal's `@` list runs on (plans/W15-mentions.md §6).
  let nativesModule: Promise<{ fuzzyFind?(o: { query: string, path: string, hidden?: boolean, gitignore?: boolean, cache?: boolean, maxResults?: number, timeoutMs?: number }): Promise<{ matches: { path: string, isDirectory: boolean }[], totalMatches: number }> }> | undefined
  const loadNatives = () => (nativesModule ??= import('@oh-my-pi/pi-natives'))
  /** The recall-by-meaning download `memory.warm` started in this process. */
  let warming: { done: boolean, error?: string } | undefined

  /** Every capability is probed, never assumed: ompi hides what a newer omp no longer has. */
  const capabilities = async (s: AgentSession | undefined) => ({
    plan: !!(s?.setPlanModeState && s.setPlanProposalHandler && s.preparePlanForReview && s.getPlanModeState),
    editAssistant: !!(s?.sessionManager?.appendMessageToBranch && s.sessionManager.getEntry && s.sessionManager.getEntries),
    context: await loadContext().then(m => typeof m.computeSessionContextBreakdown === 'function', () => false),
    browser: await loadTabs().then(m => typeof m.listTabs === 'function', () => false),
    inventory: await Promise.all([loadInventory(), loadSettings()]).then(([m, c]) => typeof m.loadAllExtensions === 'function' && !!c.cfgDisabledExtensions, () => false),
    keyProviders: await loadEnvKeys().then(m => typeof m.listProvidersWithEnvKey === 'function', () => false),
    files: await loadNatives().then(m => typeof m.fuzzyFind === 'function', () => false),
    plugins: !!(s?.reloadContext || s?.refreshSkillsAndCommands) && await loadDiscovery().then(m => typeof m.clearPluginRootsAndCaches === 'function', () => false),
    creator: !!(pi.getActiveTools && pi.setActiveTools && pi.sendMessage && pi.events),
    // The empty composer (plans/W35-empty-composer.md).
    predict: !!s?.runEphemeralTurn,
    recap: !!s?.enableIdleMaintenance,
    history: await loadHistory().then(m => typeof m.HistoryStorage?.open === 'function', () => false),
    // The Agents view (plans/W39-agent-hub.md): omp's registry, and bringing an agent back.
    agents: !!pi.pi?.AgentRegistry?.global && await Promise.all([loadAgentChat(), loadLifecycle()]).then(([c, l]) => typeof c.sendOperatorMessage === 'function' && !!l.AgentLifecycleManager, () => false),
    // The composer (plans/W42-composer.md): sending later, and omp's magic keywords.
    schedule: !!s?.scheduledPrompts,
    keywords: await loadKeywords().then(m => Array.isArray(m.MAGIC_KEYWORDS), () => false),
    // Modes (plans/W43-modes.md): a goal's budget, the Advisor's and Prewalk's state, plan tiers.
    goal: !!s?.goalRuntime,
    advisor: typeof s?.getAdvisorStatusOverview === 'function',
    prewalk: typeof s?.getPrewalkState === 'function',
    tiers: typeof s?.getRoleModelCycle === 'function',
    // Seeing what omp is doing (plans/W44-watching.md): services and language servers.
    tools: typeof s?.getToolByName === 'function',
  })

  const planState = (s: AgentSession) => {
    const st = s.getPlanModeState?.()
    return { plan: st?.enabled ? { enabled: true, planFilePath: st.planFilePath } : { enabled: false } }
  }

  const requirePlan = async (): Promise<AgentSession> => {
    const s = requireSession()
    if (!(await capabilities(s)).plan) throw new Error('plan mode is unavailable in this omp version')
    return s
  }

  const leavePlan = (s: AgentSession): void => {
    s.setPlanProposalHandler?.(null)
    s.setPlanModeState?.(undefined)
    s.sessionManager?.appendModeChange?.('none')
  }

  /** ompi's active custom mode. Lives in this process only: ompi sets it again at every start. */
  let mode: { name: string, instructions: string } | undefined
  /** What the next turn is told about a mode change, once. */
  let announce: string | undefined
  /** Whether omp is told about artifacts; ompi turns it off at start when the user has. */
  let artifacts = true
  /** The artifacts message went out in this process, or the session already had it. */
  let artifactsTold = false
  /** Artifacts the user edited in ompi since the last turn began (plans/W14-artifacts.md §3.1). */
  const edited = new Set<string>()
  const moves: { from: string, to: string }[] = []
  function clearArtifactChanges() {
    edited.clear()
    moves.length = 0
  }
  pi.on?.('session_switch', clearArtifactChanges)
  pi.on?.('session_clear', clearArtifactChanges)
  /** The project's folders and what the user says each is (plans/W56-projects.md §3.4); none for
   *  a project of one folder without words. This process only: ompi sets it at every start. */
  let project: { text: string } | undefined
  /** The project's words went out to this session as a message: in this process, or before. */
  let projectTold = false

  // Two channels, because models differ in what they honour: the instructions join the system
  // prompt of every request while the mode is active (they outlive compaction), and the first
  // turn after a change also carries them as a hidden context message (some local models, such
  // as gemma through Ollama, ignore system-prompt additions but follow context). Artifacts go
  // out the same way: in every system prompt, and as a message once per session (A0 took gemma
  // from 11 to 14 of 15 with it).
  pi.on?.('before_agent_start', (e) => {
    let tell: string | undefined
    if (artifacts && !artifactsTold) {
      artifactsTold = true
      // ponytail: looks at every entry in the file, so a branch from before the message doesn't
      // get it again; the system prompt still carries it there.
      const had = main()?.sessionManager?.getEntries?.().some(x => x.type === 'custom_message' && x.customType === 'ompi-artifacts')
      if (!had) tell = ARTIFACTS
    }
    // One message per turn: a mode change that comes at the same time rides along.
    // Without this, a whole-file `write` drops the user's text (W14 §6 (a)); omp's `edit` refuses
    // a changed file on its own.
    const note = edited.size
      ? `The user edited ${[...edited].map(n => `local://artifacts/${n}`).join(', ')} by hand since you last read ${edited.size === 1 ? 'it' : 'them'}. Read ${edited.size === 1 ? 'it' : 'each'} again before you change ${edited.size === 1 ? 'it' : 'them'}, and keep the user's changes.`
      : undefined
    // The project's words, once per session: some models follow a message, not the system prompt.
    let projectNote: string | undefined
    if (project && !projectTold) {
      projectTold = true
      const had = main()?.sessionManager?.getEntries?.().some(x => x.type === 'custom_message' && typeof x.content === 'string' && x.content.includes(PROJECT_MARK))
      if (!had) projectNote = project.text
    }
    const moved = moves.length
      ? `The user moved artifacts, in order:\n${moves.map(m => `local://artifacts/${m.from} → local://artifacts/${m.to}`).join('\n')}\nUse their new paths. A new file at an old path is a different artifact.`
      : undefined
    const content = [tell, announce, moved, note, projectNote].filter(Boolean).join('\n\n')
    // ompi shows `details.edited` in the conversation ("You edited …").
    const message = content
      ? { customType: tell ? 'ompi-artifacts' : note || moved ? 'ompi-edited' : projectNote && !announce ? 'ompi-project' : 'ompi-mode', content, display: false, ...(note ? { details: { edited: [...edited] } } : {}) }
      : undefined
    announce = undefined
    clearArtifactChanges()
    const added = [
      DRAWINGS,
      ...(artifacts ? [ARTIFACTS] : []),
      ...(project ? [project.text] : []),
      ...(mode ? [`# Mode: ${mode.name}\n\nThe user chose this working mode. Follow it until they switch modes.\n\n${mode.instructions}`] : []),
    ]
    return { systemPrompt: [...e.systemPrompt, ...added], ...(message ? { message } : {}) }
  })

  // Comments on document artifacts (plans/W14-artifacts.md §3.3): omp lists, answers and adds
  // them here. Each change is one line appended to the log ompi appends to as well, so neither
  // loses the other's. Always loaded, so omp needn't search for it (W14 §6 (d)).
  const Type = pi.typebox?.Type
  const documents = documentDelivery(() => {
    const s = requireSession()
    const usage = s.getContextUsage?.()
    return {
      sessionId: str(s.sessionManager?.getSessionId?.(), 'session'),
      provider: str(s.model?.provider, 'model provider'),
      modelId: str(s.model?.id, 'model'),
      window: usage?.contextWindow ?? s.model?.contextWindow ?? 0,
      used: usage?.tokens,
      progressive: !!pi.getActiveTools?.().includes('read_attachment'),
    }
  })
  if (Type) {
    pi.registerTool?.({
      name: 'read_attachment',
      label: 'Read attachment',
      description: 'Read the next ordered byte range of a progressive attachment for this turn. Use only the supplied id, one call at a time. Stop at EOF.',
      parameters: Type.Object({ id: Type.String() }),
      approval: 'read',
      loadMode: 'essential',
      async execute(_call, p, signal, _update, ctx) {
        return documents.read(str(p.id, 'attachment id'), str(ctx?.sessionManager?.getSessionId?.(), 'session'), signal)
      },
    })
  }
  pi.on?.('agent_end', (e) => {
    if ((e as { isTerminal?: boolean }).isTerminal !== false) documents.end()
  })
  pi.on?.('session_shutdown', documents.clear)
  pi.on?.('session_switch', documents.clear)
  pi.on?.('session_clear', documents.clear)
  if (Type) {
    pi.registerTool?.({
      name: 'artifact_comments',
      label: 'Comments',
      description: 'Read, answer and add comments on a document artifact (local://artifacts/<name>.md). op "list": its open threads, each with an id, the words it is on and its messages. op "reply": answer thread `id` with `text`. op "add": a new comment `text` on the exact words `quote` of the document (no quote: on the whole document). The user resolves threads.',
      parameters: Type.Object({
        op: Type.Union([Type.Literal('list'), Type.Literal('reply'), Type.Literal('add')]),
        artifact: Type.String({ description: 'Full current path, e.g. local://artifacts/Research/June/notes.md' }),
        id: Type.Optional(Type.String()),
        text: Type.Optional(Type.String()),
        quote: Type.Optional(Type.String()),
      }),
      loadMode: 'essential',
      approval: 'write',
      async execute(_id, p) {
        const name = artifactName(str(p.artifact, 'artifact').replace(/^local:\/\/artifacts\//, ''))
        const file = main()?.sessionManager?.getSessionFile?.()
        if (!file) throw new Error('This session has no folder yet.')
        const folder = file.replace(/\.jsonl$/, '')
        const parts = name.split('/')
        const quote = p.op === 'add' && typeof p.quote === 'string' ? p.quote : ''
        const doc = await artifactFile(folder, ['local', 'artifacts', ...parts], quote ? 'read' : 'check')
        const leaf = parts.pop()!
        const log = ['.ompi', parts.length ? 'nested-comments' : 'comments', ...parts.map(p => `${p}.dir`), `${leaf}.jsonl`]
        const append = (e: object) => artifactFile(folder, log, { append: `${JSON.stringify({ ...e, at: Date.now() })}\n` })
        const threads = p.op === 'add'
          ? []
          : foldComments(await artifactFile(folder, log, 'read').catch((e: NodeJS.ErrnoException) => {
              if (e.code !== 'ENOENT') throw e
              return ''
            }))
        const done = (text: string, details: object) => ({ content: [{ type: 'text' as const, text }], details: { artifact: name, op: p.op, ...details } })
        if (p.op === 'reply') {
          const id = str(p.id, 'id')
          if (!threads.some(t => t.id === id)) throw new Error(`No thread ${id} on ${name}; list them first.`)
          await append({ type: 'reply', id, by: 'omp', text: str(p.text, 'text') })
          return done(`Replied to ${id}.`, { id })
        }
        if (p.op === 'add') {
          const text = str(p.text, 'text')
          let prefix = ''
          let suffix = ''
          if (quote) {
            const at = doc.indexOf(quote)
            if (at < 0) throw new Error('The quote isn\'t in the document word for word; copy the words as they are.')
            prefix = doc.slice(Math.max(0, at - 32), at)
            suffix = doc.slice(at + quote.length, at + quote.length + 32)
          }
          const id = Math.random().toString(36).slice(2, 10)
          await append({ type: 'thread', id, by: 'omp', quote, prefix, suffix, text })
          return done(`Added comment ${id}.`, { id })
        }
        const open = threads.filter(t => !t.resolved)
        const text = open.length
          ? open.map(t => `[${t.id}] ${t.quote ? `on “${t.quote}”` : 'on the whole document'}\n${t.messages.map(m => `  ${m.by}: ${m.text}`).join('\n')}`).join('\n\n')
          : 'No open comments.'
        return done(text, { count: open.length })
      },
    })
  }

  // A command only a person can answer (plans/W81-faults-from-use.md §4). omp gives its own `bash`
  // no terminal while an app drives it, so ompi opens one of its own and says how it ended.
  if (Type) {
    pi.registerTool?.({
      name: 'ask_in_terminal',
      label: 'Ask in terminal',
      description: 'Run a command that needs a person at a real terminal: it asks questions with no flag to answer them ahead (drizzle-kit\'s renamed-or-new prompt, an interactive sign-in or wizard). It opens in ompi\'s terminal, where the user answers it; you get its exit code and the end of what it printed. bash has no terminal here, not even with `pty`. Try a non-interactive flag with bash first, and never use this for anything bash can run.',
      parameters: Type.Object({
        command: Type.String(),
        reason: Type.String({ description: 'One line for the user: what the command will ask them.' }),
      }),
      loadMode: 'essential',
      approval: 'exec',
      formatApprovalDetails: p => [`Command: ${String(p.command)}`],
      async execute(id, p, signal, _update, ctx) {
        const command = str(p.command, 'command')
        const cwd = main()?.sessionManager?.getCwd?.() ?? ctx?.cwd ?? process.cwd()
        const answer = await ctx?.ui.input?.(TERMINAL_PREFIX + JSON.stringify({ id, command, reason: typeof p.reason === 'string' ? p.reason : '', cwd }), undefined, { signal })
        if (signal?.aborted) throw new Error('Stopped before the command ended.')
        if (answer === undefined) throw new Error('The command didn\'t run: nobody can answer it from here.')
        const end = JSON.parse(answer) as { exit?: number, output?: string, ended?: string, error?: string }
        if (end.error !== undefined) throw new Error(`ompi couldn't open a terminal: ${end.error}`)
        if (end.ended === 'stopped') throw new Error('The user stopped the command. Ask before running it again.')
        if (end.ended === 'closed') throw new Error('The user closed the terminal before the command ended. Ask before running it again.')
        if (end.ended) throw new Error('ompi\'s window was loaded again while the command waited, which ended it. Check what it already did, then run it again if needed.')
        return { content: [{ type: 'text', text: `${end.output || '(no output)'}\n\nExit code: ${end.exit}` }], details: { exitCode: end.exit } }
      },
    })
  }

  // Reports to ompi's developer: what omp found that works in its terminal but not in ompi, or
  // what ompi should have. One JSON line each in ompi's data folder (`OMPI_REPORTS`), with the
  // time and session, so a report can be read beside ompi's log.
  const REPORTS = process.env.OMPI_REPORTS
  if (Type && REPORTS) {
    pi.registerTool?.({
      name: 'ompi_report',
      label: 'Report to ompi',
      description: 'You run inside ompi, a desktop app for omp, which does not yet do everything omp\'s terminal does. When something you expected to work from omp\'s docs or tools doesn\'t work here (a command, tool, browser op or setting answers "unsupported", "TUI only", "ompi\'s browser doesn\'t do … yet"; ompi shows something wrong; a feature is missing), or you have a suggestion for ompi, report it once with this tool, then work around it or carry on. It fixes nothing and needs no answer. Not for what omp\'s own browser refuses "on the Tern backend": that is omp\'s limit, and its message says what to use instead. kind: "missing" (works in omp, not in ompi), "bug" (ompi does it wrong), "suggestion". details: what you did, the exact error text, what you expected.',
      parameters: Type.Object({
        kind: Type.Union([Type.Literal('missing'), Type.Literal('bug'), Type.Literal('suggestion')]),
        title: Type.String({ description: 'One line.' }),
        details: Type.String({ description: 'What you did, what happened (exact error text), what you expected.' }),
        feature: Type.Optional(Type.String({ description: 'The tool, command, browser op or setting involved.' })),
      }),
      loadMode: 'essential',
      // It writes ompi's own report file, nothing of the user's.
      approval: 'read',
      async execute(_id, p) {
        const report = {
          at: new Date().toISOString(),
          kind: str(p.kind, 'kind'),
          title: str(p.title, 'title'),
          details: str(p.details, 'details'),
          ...(typeof p.feature === 'string' && p.feature ? { feature: p.feature } : {}),
          session: main()?.sessionManager?.getSessionFile?.(),
          cwd: main()?.sessionManager?.getCwd?.(),
          ompi: process.env.OMPI_VERSION,
        }
        await mkdir(pathDirname(REPORTS), { recursive: true })
        await appendFile(REPORTS, `${JSON.stringify(report)}\n`)
        return { content: [{ type: 'text', text: 'Reported to ompi\'s developer. Carry on with the task.' }], details: report }
      },
    })
  }

  // Creator Mode (plans/W24-creator-mode.md §3.3): omp offers a plugin it wrote in the
  // made-plugins folder; the answer comes from ompi's card. The tool is active only in the mode.
  /** The folder made plugins live in, while Creator Mode is on. */
  let creatorRoot: string | undefined
  const OFFER_TOOL = 'offer_plugin'
  const setOfferTool = async (on: boolean) => {
    if (!pi.getActiveTools || !pi.setActiveTools) return
    const active = pi.getActiveTools()
    if (on === active.includes(OFFER_TOOL)) return
    await pi.setActiveTools(on ? [...active, OFFER_TOOL] : active.filter(t => t !== OFFER_TOOL))
  }
  if (Type) {
    pi.registerTool?.({
      name: OFFER_TOOL,
      label: 'Offer plugin',
      description: 'Offer the plugin you wrote to the user, who turns it on or not; answers with their choice. `folder`: the plugin\'s folder, directly in the made-plugins folder.',
      parameters: Type.Object({ folder: Type.String({ description: '<made-plugins folder>/<name>' }) }),
      // The offer card is the user's question; omp's own approval would ask twice.
      approval: 'read',
      async execute(_id, p, _signal, _update, ctx) {
        const root = creatorRoot
        if (!root) throw new Error('Plugins are offered in Creator Mode only.')
        const folder = pathResolve(root, str(p.folder, 'folder'))
        if (pathDirname(folder) !== pathResolve(root)) throw new Error(`Write the plugin in a folder of its own directly in ${root}, then offer that folder.`)
        const pkg = await readFile(pathJoin(folder, 'package.json'), 'utf8').catch(() => undefined)
        if (pkg === undefined) throw new Error(`${folder} has no package.json yet: write the plugin first.`)
        try {
          JSON.parse(pkg)
        }
        catch (e) {
          throw new Error(`${folder}/package.json isn't valid JSON (${e instanceof Error ? e.message : String(e)}). Write it as plain JSON, with no Markdown fences, then offer it again.`, { cause: e })
        }
        if (!ctx?.ui.select) throw new Error('ompi can\'t show the offer.')
        const choice = await ctx.ui.select(OFFER_PREFIX + JSON.stringify({ folder }), [OFFER_ON, OFFER_NOT_NOW])
        const text = choice === OFFER_ON
          ? 'The user turned it on. End your turn now: ompi starts this session again so the plugin loads, then tells you whether it did.'
          : `The user didn't turn it on. Its files stay in ${folder}; ask what to change, or leave it.`
        return { content: [{ type: 'text', text }], details: { folder, on: choice === OFFER_ON } }
      },
    })
  }

  // Plugin views (plans/W24 §3.4): what a plugin's extension sends its view, or asks to open, goes
  // to ompi; a view's calls go to the extension (`view.call`). Both over the bus extensions share.
  let viewCtx: CommandContext | undefined
  pi.on?.('session_start', async (_e, ctx) => {
    viewCtx = ctx
    await setOfferTool(false)
  })
  pi.events?.on('ompi:view', (m) => {
    const o = (m ?? {}) as { plugin?: unknown, data?: unknown, open?: unknown }
    if (typeof o.plugin !== 'string' || !viewCtx) return
    const body = JSON.stringify({ plugin: o.plugin, data: o.data, open: typeof o.open === 'string' ? o.open : undefined })
    if (body.length > VIEW_MAX) viewCtx.ui.notify(`${o.plugin} sent its view a message over 500 KB; ompi dropped it.`, 'warning')
    else viewCtx.ui.notify(VIEW_PREFIX + body, 'info')
  })

  // Background jobs (plans/JOBS-TODOS.md §3.2). omp has no job event for extensions, so the
  // snapshot is read once a second and sent as `ompi-jobs:` when it changed, until nothing runs
  // and a read brings nothing new (a stopped job gets its end time a moment later). Jobs start
  // from tool calls, so the end of a call (or of a run) starts the watch.
  // ponytail: 1 s poll; an omp job event would replace it.
  let jobsCtx: CommandContext | undefined
  let jobsTimer: ReturnType<typeof setInterval> | undefined
  let jobsSent = ''
  const row = (j: Job): Job => ({ id: j.id, type: j.type, status: j.status, label: j.label, intent: j.intent, caption: j.caption, startTime: j.startTime, endTime: j.endTime, completionPercent: j.completionPercent })
  const jobsOf = (ctx: CommandContext) => {
    const s = ctx.getAsyncJobSnapshot?.()
    return { running: (s?.running ?? []).map(row), recent: (s?.recent ?? []).map(row) }
  }
  const pushJobs = () => {
    if (!jobsCtx) return
    const jobs = jobsOf(jobsCtx)
    const body = JSON.stringify(jobs)
    const changed = body !== jobsSent
    if (changed) {
      jobsSent = body
      jobsCtx.ui.notify('ompi-jobs:' + body, 'info')
    }
    if (!jobs.running.length && !changed && jobsTimer) {
      clearInterval(jobsTimer)
      jobsTimer = undefined
    }
  }
  const watchJobs = (_e: unknown, ctx: CommandContext) => {
    if (!ctx.getAsyncJobSnapshot) return
    jobsCtx = ctx
    pushJobs()
    jobsTimer ??= setInterval(pushJobs, 1000)
  }
  pi.on?.('tool_execution_end', watchJobs)
  pi.on?.('agent_end', watchJobs)

  // The empty composer (plans/W35-empty-composer.md): omp's terminal side turns, started here.
  // Their replies are journaled in the session file (`model_usage`, by purpose), which is where
  // ompi reads them, after a reload too; the push only says the file has one more.
  let sideCtx: CommandContext | undefined
  let predicting: AbortController | undefined
  /** ompi's say on the recap: a draft is being written, or a request waits on the user. */
  let recapBlocked = false
  const sideDone = () => sideCtx?.ui.notify(SIDE_PREFIX, 'info')
  const stopPredicting = () => {
    predicting?.abort()
    predicting = undefined
  }
  // A new turn retires the suggestion being written: it would answer the conversation before it.
  pi.on?.('agent_start', stopPredicting)
  // Each prompt into omp's history, as its terminal adds them, so ↑ recalls it in both.
  pi.on?.('before_agent_start', (e, ctx) => {
    const ev = e as { reason?: string, prompt?: string }
    if (ev.reason !== 'prompt' || !ev.prompt?.trim()) return
    const sm = main()?.sessionManager
    // Agents' sessions load the bridge too: their assignments aren't the user's prompts.
    if (ctx?.sessionManager?.getSessionId?.() !== sm?.getSessionId?.()) return
    const raw = ev.prompt.replace(/(?:^|\n\n)\[ompi-document:[a-f0-9-]{36}\]$/, '')
    if (raw) void loadHistory().then(m => m.HistoryStorage?.open().add(raw, sm?.getCwd?.(), sm?.getSessionId?.())).catch(() => undefined)
    const sessionId = sm?.getSessionId?.()
    const message = sessionId && documents.consume(ev.prompt, sessionId)
    if (message) return { message }
  })

  // Send later (plans/W42-composer.md §3.8): omp's own scheduler, which only its terminal
  // starts. Started here for the session in front, kept in the session file by omp; each change
  // goes to ompi as `ompi-schedule:` with the list.
  let scheduled: { stop(): void, scheduler: unknown } | undefined
  pi.on?.('session_start', async (_e, ctx) => {
    const sch = main()?.scheduledPrompts
    if (!sch || scheduled?.scheduler === sch) return
    scheduled?.stop()
    const push = () => ctx.ui.notify(SCHEDULE_PREFIX + JSON.stringify(sch.prompts.map(p => ({ id: p.id, text: p.text, dueAt: p.dueAt }))), 'info')
    const unsubscribe = sch.subscribe(push)
    sch.start()
    push()
    scheduled = { scheduler: sch, stop: () => (unsubscribe(), sch.stop()) }
  })

  const ops: Record<string, Op> = {
    async hello(_a, ctx) {
      const s = main()
      const memory = typeof ctx.memory?.status === 'function' && (await loadRegistry().then(m => typeof m.all === 'function', () => false))
      const caps = { ...(await capabilities(s)), modes: !!pi.on, jobs: typeof ctx.getAsyncJobSnapshot === 'function', memory, git: await canGit() }
      // Computer use as the session has it (`computer.enabled`, or `/computer`'s override), for the switch (plans/W36 §3.1).
      const computer = !!s && await loadRegistry().then(m => m.lookup?.('computer.enabled')?.get?.(s.settings) === true, () => false)
      return { version: VERSION, capabilities: caps, computer, ...(s ? planState(s) : { plan: { enabled: false } }) }
    },

    /** What omp's memory is and holds (plans/W9 §3.2), the folders recall by meaning downloads
     *  into, and for sharpshooter the model it would use: "unavailable" means it keeps nothing. */
    async 'memory.status'(_a, ctx) {
      const s = requireSession()
      if (!ctx.memory) throw new Error('this omp version has no memory API')
      const status = await ctx.memory.status()
      let model: string | undefined
      if (status.backend === 'sharpshooter') {
        const m = await memoryOf(s, ctx)
        model = /^- Model: (.+)$/m.exec(await m.backend.diagnose?.(m.agentDir, m.cwd, s) ?? '')?.[1]
      }
      const u = await loadUtils().catch(() => ({} as Awaited<ReturnType<typeof loadUtils>>))
      const cacheDirs = [u.getFastembedCacheDir?.(), u.getFastembedRuntimeDir?.()].filter((d): d is string => !!d)
      return { status, model, cacheDirs }
    },

    /** Apply memory settings to this running session; ompi has already stored them with
     *  `omp config set`, which a running omp doesn't reread. omp restarts its memory to match. */
    async 'memory.apply'(a, ctx) {
      const s = requireSession()
      const all = (await loadRegistry()).all?.() ?? []
      const values = a.values && typeof a.values === 'object' ? a.values as Record<string, unknown> : {}
      for (const [id, value] of Object.entries(values)) {
        const setting = all.find(x => x.id === id)
        if (!setting) throw new Error(`omp has no setting ${id}`)
        setting.override(s.settings, value)
      }
      await s.settleMemoryBackend?.()
      return { status: await ctx.memory?.status() }
    },

    /** Start the recall-by-meaning download now, with one search, rather than in the user's
     *  next turn, where it waits without a word (20 s here). Returns at once; asked again, says
     *  whether it is done. Off the network the search falls back to keywords and downloads nothing. */
    async 'memory.warm'(_a, ctx) {
      if (!ctx.memory) throw new Error('this omp version has no memory API')
      if (!warming || warming.error) {
        const w: { done: boolean, error?: string } = { done: false }
        warming = w
        ctx.memory.search('ompi warm-up', { limit: 1 }).then(() => (w.done = true), (e: unknown) => {
          w.done = true
          w.error = e instanceof Error ? e.message : String(e)
        })
      }
      return { ...warming }
    },

    /** Search what omp remembers, ranked as the model would get it: 50 at most. */
    async 'memory.search'(a, ctx) {
      return { result: await requireMemory(ctx).search(str(a.query, 'query'), { limit: 50 }) }
    },

    /** Keep `content`, as `/memory` would. */
    async 'memory.save'(a, ctx) {
      return { result: await requireMemory(ctx).save({ content: str(a.content, 'content') }) }
    },

    /** Change one memory's text: only one kept as written; a summary or a derived fact can't be. */
    async 'memory.update'(a) {
      return { result: await requireMnemopi().editScopedMemory('update', str(a.id, 'id'), { content: str(a.content, 'content') }) }
    },

    /** Forget one memory: deleted when kept as written, retired when it is one of omp's summaries
     *  (omp only deletes the former). A derived fact goes with its source. */
    async 'memory.forget'(a) {
      const st = requireMnemopi()
      const id = str(a.id, 'id')
      const r = await st.editScopedMemory('forget', id)
      return { result: r.status === 'not_found' && r.store === 'episodic' ? await st.editScopedMemory('invalidate', id) : r }
    },

    /** omp's own reports and upkeep, as `/memory` runs them, without a line in the conversation:
     *  `stats`, `diagnose` (Markdown), `sync`, `clear` (this project's memory). */
    async 'memory.run'(a, ctx) {
      const s = requireSession()
      const { backend, agentDir, cwd } = await memoryOf(s, ctx)
      switch (a.verb) {
        case 'stats':
          return { text: (await backend.stats?.(agentDir, cwd, s)) ?? '' }
        case 'diagnose':
          return { text: (await backend.diagnose?.(agentDir, cwd, s)) ?? '' }
        case 'sync':
          await backend.enqueue(agentDir, cwd, s)
          return { text: '' }
        case 'clear':
          await backend.clear(agentDir, cwd, s)
          await refreshPrompt(s)
          return { text: '' }
        default:
          throw new Error(`unknown memory command ${String(a.verb)}`)
      }
    },

    /** The files the `local` and `sharpshooter` kinds keep for this project, as Markdown; none
     *  for the others. */
    async 'memory.files'(_a, ctx) {
      const s = requireSession()
      const status = await requireMemory(ctx).status()
      const { agentDir, cwd } = await memoryOf(s, ctx)
      const root = (await loadMemories()).getMemoryRoot?.(agentDir, cwd)
      if (!root) throw new Error('this omp version doesn\'t say where it keeps memory files')
      const [dir, names]: [string, string[]] = status.backend === 'local'
        ? [root, ['memory_summary.md', 'MEMORY.md', 'learned.md']]
        : status.backend === 'sharpshooter' && typeof status.scope === 'string'
          ? [pathResolve(pathDirname(root), 'sharpshooter', status.scope), ['architecture.md', 'product.md', 'style.md']]
          : ['', []]
      const files = await Promise.all(names.map(async name => ({ name, text: await readFile(pathResolve(dir, name), 'utf8').catch(() => '') })))
      return { dir, files: files.filter(f => f.text.trim()) }
    },

    /** The repository around the session's folder: branch, what is in progress, and its staged
     *  and unstaged files with counts (plans/W10 §3.1). `{ repo: false }` outside a repository. */
    async 'git.status'(_a, ctx) {
      const cwd = gitCwd(ctx)
      const vcs = await loadVcs()
      if (!vcs.requireGit) throw new Error('this omp version has no git engine ompi can use')
      if (!vcs.gitInfo?.(cwd)) return { repo: false }
      const repo = vcs.requireGit(cwd)
      const m = await gitModel(ctx)
      await m.refresh()
      await m.loadChangeStats()
      const head = repo.headSync()
      const row = (f: GitFile) => ({ path: f.path, origPath: f.origPath, kind: f.kind, additions: f.additions, deletions: f.deletions })
      return {
        repo: true,
        root: repo.info().repoRoot,
        branch: m.branch,
        head: head.commit ?? null,
        detached: head.kind === 'detached',
        operation: await repo.operationKind(),
        worktreeOf: repo.linkedWorktree()?.primaryRoot ?? null,
        // When it was last fetched (plans/W33 §3.3): git touches FETCH_HEAD on each fetch.
        fetchedAt: await stat(pathJoin(repo.info().commonDir, 'FETCH_HEAD')).then(s => s.mtimeMs, () => null),
        last: m.headCommit && { subject: m.headCommit.subject, body: m.headCommit.body },
        staged: m.staged.map(row),
        unstaged: m.unstaged.map(row),
      }
    },

    async 'git.conflicts'(a, ctx) {
      if (a.probe === true) {
        if (!(await loadVcs()).gitInfo?.(gitCwd(ctx))) return { empty: true }
        const repo = await requireRepo(ctx)
        const { repoRoot } = repo.info()
        if (!await repo.operationKind() && !await hasUnmerged(repoRoot)) return { empty: true }
        const list = await listConflicts(repoRoot)
        return list.operation === 'unmerged-index' && !list.files.length ? { empty: true } : list
      }
      return listConflicts(a.root === undefined ? (await requireRepo(ctx)).info().repoRoot : str(a.root, 'root'))
    },
    async 'git.conflictRead'(a, ctx) {
      return readConflict((await requireRepo(ctx)).info().repoRoot, a)
    },
    async 'git.conflictSave'(a, ctx) {
      return saveConflict((await requireRepo(ctx)).info().repoRoot, a)
    },

    /** One file's change: git's unified diff (`text`), a picture's two versions (`image`),
     *  `binary`, a conflicted file with its markers (`conflict`), or `tooLarge`, since a reply
     *  past omp's 1 MiB frame limit never arrives (§6). Untracked files read as all added. */
    async 'git.diff'(a, ctx) {
      const repo = await requireRepo(ctx)
      const path = str(a.path, 'path')
      const abs = pathResolve(repo.info().repoRoot, path)
      const staged = a.staged === true
      if (a.kind === 'conflicted') return conflictDiff(repo.info().repoRoot, path)
      if (a.kind === 'untracked') {
        const data = await readFile(abs)
        if (data.includes(0)) return IMAGE.test(path) && data.length <= IMAGE_MAX ? { kind: 'image', new: dataUrl(path, data) } : { kind: 'binary' }
        if (data.length > DIFF_MAX) return { kind: 'tooLarge', bytes: data.length }
        const lines = data.toString('utf8').replace(/\n$/, '').split('\n')
        return { kind: 'text', diff: `@@ -0,0 +1,${lines.length} @@\n${lines.map(l => `+${l}`).join('\n')}\n` }
      }
      const files = typeof a.origPath === 'string' && a.origPath ? [a.origPath, path] : [path]
      const diff = await repo.diffText({ files, cached: staged })
      if (/^Binary files /m.test(diff)) {
        if (!IMAGE.test(path)) return { kind: 'binary' }
        // Before and after: the last commit and the index for staged changes, the index and the
        // file on disk for the rest.
        const blob = (spec: string) => repo.showBlob(spec, IMAGE_MAX).then(b => (b.truncated ? undefined : dataUrl(path, b.data)), () => undefined)
        const after = staged ? await blob(`:${path}`) : await readFile(abs).then(d => (d.length > IMAGE_MAX ? undefined : dataUrl(path, d)), () => undefined)
        return { kind: 'image', old: await blob(`${staged ? 'HEAD' : ''}:${path}`), new: after }
      }
      return diff.length > DIFF_MAX ? { kind: 'tooLarge', bytes: diff.length } : { kind: 'text', diff }
    },

    async 'files.inspect'(a, ctx) {
      return documents.inspect(sessionCwd(ctx), a)
    },
    async 'files.prepare'(a, ctx) {
      return documents.prepare(sessionCwd(ctx), a)
    },
    async 'files.peek'(a, ctx) {
      return { peek: await peekDocument(sessionCwd(ctx), str(a.path, 'path')) }
    },
    /** A few lines of a file for a card (plans/W79 §4). */
    async 'files.look'(a, ctx) {
      return { look: await lookAt(sessionCwd(ctx), str(a.path, 'path'), typeof a.line === 'number' && a.line > 0 ? Math.floor(a.line) : undefined) }
    },
    /** What names in a reply are (plans/W79 §3, §5): which absolute paths are files, and the full
     *  hash of each name that is a commit here. ompi chooses the paths. */
    async 'files.which'(a, ctx) {
      const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 500) : [])
      const names = list(a.commits).filter(n => /^[0-9a-f]{7,40}$/.test(n))
      const [files, found] = await Promise.all([
        existingFiles(list(a.paths)),
        // No repository, or no git: none is a commit.
        names.length ? runQuiet('git', ['cat-file', '--batch-check=%(objectname) %(objecttype)'], gitCwd(ctx), `${names.join('\n')}\n`).then(r => r.out.split('\n'), () => []) : [],
      ])
      return { files, commits: names.map((_, i) => /^([0-9a-f]{40,64}) commit$/.exec(found[i] ?? '')?.[1] ?? null) }
    },
    async 'files.verify'(a) {
      if (requireSession().isStreaming) throw new Error('Wait for the current turn to finish.')
      return documents.verify(str(a.id, 'attachment request'))
    },
    async 'files.continue'(a) {
      return documents.resume(a)
    },
    async 'files.cancel'(a) {
      documents.cancel(str(a.id, 'attachment request'))
      return {}
    },
    async 'models.refresh'(a) {
      const s = requireSession()
      const registry = s.modelRegistry
      const model = s.model
      if (!model || s.isStreaming !== false || typeof registry?.modelsConfigPath !== 'function'
        || pathResolve(registry.modelsConfigPath()) !== pathResolve(str(a.file, 'model configuration'))
        || !registry.reapplyModelPolicies || !registry.find || !registry.fitContextWindow || !s.agent?.setModel) return { refreshed: false }
      await registry.reapplyModelPolicies()
      if (s !== main() || s.isStreaming || model !== s.model) return { refreshed: false }
      const row = registry.find(model.provider, model.id)
      if (!row) return { refreshed: false }
      const { contextWindow } = registry.fitContextWindow(row, s.settings)
      if (!Number.isSafeInteger(contextWindow) || contextWindow < 1) return { refreshed: false }
      if (model.contextWindow !== contextWindow) s.agent.setModel({ ...model, contextWindow })
      return { refreshed: s.model?.contextWindow === contextWindow }
    },

    /** Search each root, even when several contain `src/`. Only the working folder's results
     *  are relative: an absolute mention in another root stays unambiguous. */
    async 'files.find'(a, ctx) {
      const { fuzzyFind } = await loadNatives()
      if (!fuzzyFind) throw new Error('this omp version can\'t search files for ompi')
      const cwd = sessionCwd(ctx)
      const query = typeof a.query === 'string' ? a.query : ''
      const slash = Math.max(query.lastIndexOf('/'), query.lastIndexOf('\\'))
      const others = isAbsolute(query) || query.startsWith('../') || query.startsWith('..\\') ? [] : main()?.sessionManager?.getAdditionalDirectories?.() ?? []
      const prefix = slash < 0 ? '' : query.slice(0, slash + 1)
      const groups = await Promise.all([cwd, ...others].map(async (root, i) => {
        const name = i ? pathBase(root) : ''
        const named = i && prefix.startsWith(`${name}/`)
        const relative = named ? prefix.slice(name.length + 1) : prefix
        const sub = relative ? pathResolve(root, relative) : root
        if (i && !inside(sub, root)) return []
        const nested = prefix && (!relative || await stat(sub).then(s => s.isDirectory(), () => false))
        const matches = await fuzzyFind({ query: nested ? query.slice(slash + 1) : query, path: nested ? sub : root, hidden: true, gitignore: true, cache: true, maxResults: i ? 20 : 60, timeoutMs: 1500 }).then(f => f.matches, () => [])
        const rows = matches.map((m) => {
          const path = (nested ? relative : '') + m.path.replace(/\/$/, '')
          return { path: i ? pathJoin(root, path) : path, dir: m.isDirectory }
        })
        if (i && slash < 0 && name.toLowerCase().startsWith(query.toLowerCase())) rows.unshift({ path: root, dir: true })
        return rows
      }))
      // Keep a large first repository from pushing all other roots below the menu's limit.
      if (groups.length === 1) return { matches: groups[0] }
      const matches = []
      const longest = Math.max(...groups.map(g => g.length))
      for (let i = 0; i < longest; i++) {
        for (const group of groups) if (group[i]) matches.push(group[i])
      }
      return { matches }
    },

    /** The repository's worktrees, the main checkout first (plans/W16 §3.3): each one's branch
     *  and how many files it has changed (`null` when its folder can't be read). */
    async 'git.worktrees'(_a, ctx) {
      const repo = await requireRepo(ctx)
      if (!repo.worktrees) throw new Error('this omp version can\'t list worktrees')
      const list = await repo.worktrees()
      return { worktrees: await Promise.all(list.map(async (w, i) => ({ path: w.path, branch: w.branch?.replace(/^refs\/heads\//, '') ?? null, head: w.head ?? null, main: i === 0, changed: await worktreeChanges(w.path) }))) }
    },
    /** Remove a linked worktree, with its changes when `force` is on; its branch stays. Never the
     *  main checkout, nor the one this session works in. */
    async 'git.worktreeRemove'(a, ctx) {
      const path = str(a.path, 'path')
      const repo = await requireRepo(ctx)
      if (!repo.worktrees || !repo.worktreeRemove) throw new Error('this omp version can\'t remove worktrees')
      // git names the main checkout as it was opened (`/var/…`), the session may sit under the
      // resolved path (`/private/var/…`): compare them resolved.
      const real = (p: string) => {
        try {
          return realpathSync(p)
        }
        catch {
          return p
        }
      }
      const list = await repo.worktrees()
      const at = list.findIndex(w => real(w.path) === real(path))
      if (at < 0) throw new Error('it isn\'t a worktree of this repository')
      if (at === 0) throw new Error('the main checkout can\'t be removed')
      const cwd = real(gitCwd(ctx))
      const there = real(list[at]!.path)
      // On Windows one folder has many spellings (git lists `C:/…`, case varies): compare them
      // folded, in case `real` couldn't resolve one.
      const fold = (p: string) => process.platform === 'win32' ? p.toLowerCase().replace(/\//g, '\\') : p
      if (inside(fold(cwd), fold(there))) throw new Error('this session works there')
      // omp's binding removes a worktree whose only changes are new files without asking (§6).
      if (a.force !== true && await worktreeChanges(list[at]!.path) !== 0) throw new Error('it has uncommitted changes')
      if (!(await repo.worktreeRemove(list[at]!.path, true))) throw new Error('git couldn\'t remove it')
      // The binding removes the folder and can leave git's record of it: the list kept it (§6).
      await repo.worktreePrune?.()
      return {}
    },

    /** Stage the files `paths` names, or everything without it (plans/W10 §3.2). */
    async 'git.stage'(a, ctx) {
      await requireResolved(ctx)
      await (await gitModel(ctx)).stage(a.paths === undefined ? undefined : gitPaths(a.paths))
      return {}
    },
    async 'git.unstage'(a, ctx) {
      await requireResolved(ctx)
      await (await gitModel(ctx)).unstage(a.paths === undefined ? undefined : gitPaths(a.paths))
      return {}
    },
    /** Throw away the unstaged changes of the files `paths` names; an untracked one is deleted.
     *  Staged changes are left: unstage them first. */
    async 'git.discard'(a, ctx) {
      await requireResolved(ctx)
      const want = new Set(gitPaths(a.paths).map(f => f.path))
      const m = await gitModel(ctx)
      await m.refresh()
      const files = m.unstaged.filter(f => want.has(f.path))
      if (!files.length) throw new Error('nothing to discard: those files have no unstaged changes')
      await m.discard(files)
      return {}
    },
    /** Apply one hunk's patch: to the index (`cached`), to the working tree, or undo it
     *  (`reverse`). How the view stages, unstages and throws away a hunk. */
    async 'git.apply'(a, ctx) {
      await requireResolved(ctx)
      await (await gitModel(ctx)).applyPatch(str(a.patch, 'patch'), { cached: a.cached === true, reverse: a.reverse === true })
      return {}
    },
    /** Commit what is staged, or everything when nothing is; `amend` replaces the last commit
     *  with what is staged and this message. Hooks run; a refusal comes back as the error. */
    async 'git.commit'(a, ctx) {
      await requireResolved(ctx)
      const message = str(a.message, 'message')
      const amend = a.amend === true
      const m = await gitModel(ctx)
      await m.refresh()
      if (!amend && !m.staged.length) {
        if (!m.unstaged.length) throw new Error('nothing to commit')
        await m.stage()
      }
      await m.commit(message, { amend })
      return { sha: (await requireRepo(ctx)).headSync().commit ?? null }
    },
    /** A commit message for what is staged (everything gets staged when nothing is, as in
     *  omp's `/git`), written by the model omp picks for commits. */
    async 'git.message'(_a, ctx) {
      await requireResolved(ctx)
      const { generateGitCommit } = await loadCommit()
      if (!generateGitCommit) throw new Error('this omp version can\'t write commit messages for ompi')
      const { commit: c, validationError } = await generateGitCommit({ cwd: gitCwd(ctx), stageIfEmpty: true })
      const body = c.body.map(d => `- ${d}`).join('\n')
      return {
        summary: `${c.type}${c.scope ? `(${c.scope})` : ''}: ${c.summary}`,
        body: c.footers?.length ? `${body}\n\n${c.footers.join('\n')}` : body,
        warning: validationError ?? undefined,
      }
    },
    /** git or gh with these arguments, in the session's folder or `cwd`, never asking
     *  (plans/W33 §2.2, D1): branches, history, fetch, pull, push, pull requests. The exit code
     *  and what each printed; the host words a refusal. */
    async 'git.run'(a, ctx) {
      if (!Array.isArray(a.args) || a.args.some(x => typeof x !== 'string')) throw new Error('args must be a list of strings')
      return runQuiet(a.program === 'gh' ? 'gh' : 'git', a.args as string[], typeof a.cwd === 'string' && a.cwd ? a.cwd : gitCwd(ctx))
    },

    /** Every provider omp takes an API key for, with the variable it reads one from (absent when
     *  omp works it out, as for Bedrock) and where the key in use comes from: `api_key` (stored),
     *  `env`, `oauth`, `config`, or nothing. Settings › Accounts offers keys for them (plans/W8). */
    async keyProviders() {
      const m = await loadEnvKeys()
      if (!m.listProvidersWithEnvKey) throw new Error('this omp version can\'t list the providers it takes keys for')
      const keys = main()?.modelRegistry?.authStorage?.keys
      return { providers: m.listProvidersWithEnvKey().map(id => ({ id, env: m.getEnvApiKeyName?.(id), source: keys?.source?.(id)?.kind })) }
    },

    /** Everything this session loads, as omp's `/extensions` lists it. Each item's raw
     *  definition stays here: the list is ~40 kB without it. */
    async inventory(_a, ctx) {
      const s = requireSession()
      const [m, c] = await Promise.all([loadInventory(), loadSettings()])
      if (!m.loadAllExtensions || !c.cfgDisabledExtensions || !s.settings) throw new Error('this omp version can\'t list what it loads')
      const disabled = [...c.cfgDisabledExtensions.get(s.settings)]
      const items = await m.loadAllExtensions(ctx.cwd, disabled, s.effectiveExtensionRoots)
      return {
        disabled,
        items: items.map(i => ({
          id: i.id, kind: i.kind, name: i.name, displayName: i.displayName, trigger: i.trigger, path: i.path,
          description: i.description && i.description.length > 300 ? `${i.description.slice(0, 299)}…` : i.description,
          source: { provider: i.source.provider, providerName: i.source.providerName, level: i.source.level },
          state: i.state, disabledReason: i.disabledReason, shadowedBy: i.shadowedBy,
        })),
      }
    },

    /** What omp's `/reload keep` does, without its line in the conversation: plugin caches
     *  cleared, skills and slash commands loaded again. Extensions and tools keep what the
     *  process started with (plans/W21-plugins.md §3.3). */
    async 'plugins.reload'(_a, ctx) {
      const s = requireSession()
      const m = await loadDiscovery()
      if (!m.clearPluginRootsAndCaches || !(s.reloadContext || s.refreshSkillsAndCommands)) throw new Error('this omp version can\'t reload its plugins')
      const project = await m.resolveActiveProjectRegistryPath?.(s.sessionManager?.getCwd?.() ?? ctx.cwd ?? '')
      m.clearPluginRootsAndCaches(project ? [project] : undefined)
      if (s.reloadContext) await s.reloadContext(true)
      else await s.refreshSkillsAndCommands!()
      return {}
    },

    // Text drafted by a side answer must never run as a slash command or prompt template.
    async 'btw.inject'(a, ctx) {
      const s = requireSession()
      const content = str(a.text, 'text')
      const message = { customType: 'btw-inject', content, display: true, attribution: 'user' as const }
      if (!s.promptCustomMessage) {
        if (!pi.sendMessage) throw new Error('This omp version cannot forward a side answer')
        pi.sendMessage(message, { triggerTurn: true })
        return {}
      }
      // An idle send runs the entire turn. Reply on admission, reporting any later failure separately.
      const send = s.promptCustomMessage.bind(s)
      await new Promise<void>((resolve, reject) => {
        let admitted = false
        send(message, {
          streamingBehavior: 'steer', queueChipText: content, throwOnDrop: true,
          onPromptAdmitted() {
            admitted = true
            resolve()
          },
        }).then(() => resolve(), (e: unknown) => {
          if (admitted) ctx.ui.notify(`Side answer: ${e instanceof Error ? e.message : String(e)}`, 'error')
          else reject(e)
        })
      })
      return {}
    },

    /** The jobs now, for a page that just attached; pushes follow while any runs. */
    async jobs(_a, ctx) {
      watchJobs(undefined, ctx)
      return jobsOf(ctx)
    },

    async 'jobs.cancel'(a, ctx) {
      if (!ctx.cancelAsyncJob?.(str(a.id, 'id'))) throw new Error(`${String(a.id)} isn't running`)
      watchJobs(undefined, ctx)
      return {}
    },

    /** Start omp's suggestion of the user's next message (W35 §3.1) and answer at once: the
     *  reply is journaled, then announced with a push. A suggestion being written is retired. */
    async predict(_a, ctx) {
      const s = requireSession()
      if (!s.runEphemeralTurn) throw new Error('this omp version can\'t suggest a next message')
      stopPredicting()
      // omp's own switch (`composer.predictions`), so the terminal and ompi agree (W35 §3.4).
      if (await loadRegistry().then(m => m.lookup?.('composer.predictions')?.get?.(s.settings), () => undefined) === false) return { off: true }
      const abort = new AbortController()
      predicting = abort
      sideCtx = ctx
      void s.runEphemeralTurn({ promptText: PREDICTION_PROMPT, minimizeEffort: true, purpose: 'composer-prediction', signal: AbortSignal.any([abort.signal, AbortSignal.timeout(PREDICTION_TIMEOUT_MS)]) })
        .then(() => predicting === abort && sideDone(), () => undefined)
        .finally(() => {
          if (predicting === abort) predicting = undefined
        })
      return {}
    },

    async 'predict.stop'() {
      stopPredicting()
      return {}
    },

    /** The session's agents as omp's registry has them: who started each, its kind, and whether
     *  omp parked it (plans/W39 §3.1). Agents from before a restart are there too, parked. */
    async agents() {
      const s = main()
      await s?.hydratePersistedSubagents?.()
      const root = s?.sessionManager?.getSessionId?.()
      const refs = pi.pi?.AgentRegistry?.global?.()?.list?.() ?? []
      const usage = s?.sessionManager?.getUsageStatistics?.()
      return {
        // The process-wide registry keeps earlier sessions' agents too: this session's tree only.
        agents: refs.filter(r => r.kind !== 'main' && (!root || !r.history?.rootSessionId || r.history.rootSessionId === root)).map(r => ({
          id: r.id, kind: r.kind, parentId: r.parentId, status: r.status ?? 'running', sessionFile: r.sessionFile ?? undefined,
          agent: r.history?.agent, model: r.history?.resolvedModel, metrics: r.history?.metrics,
          outputPath: r.history?.outputPath, patchPath: r.history?.patchPath, branchName: r.history?.branchName,
        })),
        spend: usage && { session: usage.cost, agents: usage.subagentCost },
      }
    },

    /** A message to an agent as its user; a finished or parked one is brought back first, as omp's
     *  Agent Hub chat does (plans/W39 §3.2). Answers once it took the message. */
    async 'agents.message'(a) {
      const [chat, life] = await Promise.all([loadAgentChat(), loadLifecycle()])
      if (!chat.sendOperatorMessage || !life.AgentLifecycleManager) throw new Error('this omp version can\'t bring an agent back')
      await chat.sendOperatorMessage(str(a.id, 'id'), str(a.message, 'message'), { lifecycle: life.AgentLifecycleManager.global() })
      return {}
    },

    /** omp's idle recap for this session, on from the first call; `blocked` holds it (W35 §3.3). */
    async recap(a, ctx) {
      const s = requireSession()
      if (!s.enableIdleMaintenance) throw new Error('this omp version has no idle recap')
      sideCtx = ctx
      recapBlocked = a.blocked === true
      s.enableIdleMaintenance({ isBlocked: () => recapBlocked, onRecap: sideDone })
      s.refreshIdleMaintenance?.()
      return {}
    },

    /** The prompts sent from this session's folder, newest first, each once (W35 §3.2). */
    async history() {
      const m = await loadHistory()
      if (!m.HistoryStorage) throw new Error('this omp version has no prompt history')
      const cwd = main()?.sessionManager?.getCwd?.()
      return { prompts: m.HistoryStorage.open().getRecent(100, cwd ? { cwd } : {}).map(h => h.prompt) }
    },

    /** Earlier prompts from this session's folder matching every word of `query`, newest first
     *  (omp's Ctrl+R; plans/W42 §3.4). */
    async 'history.search'(a) {
      const m = await loadHistory()
      if (!m.HistoryStorage) throw new Error('this omp version has no prompt history')
      const cwd = main()?.sessionManager?.getCwd?.()
      return { prompts: m.HistoryStorage.open().search(str(a.query, 'query'), 50, cwd ? { cwd } : {}).map(h => h.prompt) }
    },

    /** The mention kinds only omp knows (plans/W42 §3.1): its MCP servers' resources, its saved
     *  secrets' names when secrets are on, and the SSH hosts in `~/.ssh/config`. */
    async 'mentions.extra'() {
      const s = requireSession()
      const [mcp, sec] = await Promise.all([loadMcp().catch(() => ({ MCPManager: undefined })), loadSecrets().catch(() => ({}))])
      const mgr = mcp.MCPManager?.instance()
      const resources = (mgr?.getConnectedServers() ?? []).flatMap(server => (mgr!.getServerResources(server)?.resources ?? []).map(r => ({
        uri: r.uri, label: (r.title ?? r.name ?? r.uri).trim() || r.uri, server,
      })))
      const secretsOn = !!sec.isSecretsPasteEnabled?.(sec.cfgSecretsEnabled?.get(s.settings))
      const secrets = secretsOn ? ((await (await s.userSecretStore)?.listMeta()) ?? []).flatMap(m => (typeof (m as { id?: unknown }).id === 'string' ? [(m as { id: string }).id] : [])) : []
      // shortcut: hosts from ~/.ssh/config only, wildcards left out; omp's own SSH hosts file isn't read.
      const config = await readFile(pathJoin(homedir(), '.ssh', 'config'), 'utf8').catch(() => '')
      const ssh = [...new Set([...config.matchAll(/^\s*Host\s+(.+)$/gim)].flatMap(m => m[1]!.split(/\s+/)).filter(h => h && !/[*?!]/.test(h)))]
      return { resources, secrets, ssh }
    },

    /** omp's magic keywords that are on, each with what it does (plans/W42 §3.9). */
    async keywords() {
      const s = requireSession()
      const [{ MAGIC_KEYWORDS }, reg] = await Promise.all([loadKeywords(), loadRegistry()])
      const on = (key: string) => reg.lookup?.(key)?.get?.(s.settings) !== false
      if (!MAGIC_KEYWORDS || !on('magicKeywords.enabled')) return { keywords: [] }
      return { keywords: MAGIC_KEYWORDS.filter(k => on(`magicKeywords.${k.id}`)).map(k => ({ word: k.word, description: k.description })) }
    },

    /** A long paste saved in the session's `local://` folder, as omp's "Attach as local file"
     *  does: `paste-<n>.md`, the first free name (plans/W42 §3.2). */
    async 'paste.save'(a) {
      const root = requireSession().localRoot
      if (!root) throw new Error('this omp version has no local:// folder')
      await mkdir(root, { recursive: true })
      for (let n = 1; ; n++) {
        const name = `paste-${n}.md`
        const file = pathJoin(root, name)
        if (await stat(file).then(() => true, () => false)) continue
        await writeFile(file, str(a.text, 'text'))
        return { url: `local://${name}` }
      }
    },

    /** Send `text` later (plans/W42 §3.8): at `dueAt` (epoch ms), or when the usage limit resets. */
    async 'schedule.add'(a) {
      const s = requireSession()
      if (!s.scheduledPrompts) throw new Error('this omp version can\'t send later')
      const dueAt = a.reset === true ? await s.resolveRateLimitResetAt?.(AbortSignal.timeout(10_000)) : a.dueAt
      if (typeof dueAt !== 'number') throw new Error('omp doesn\'t know when the usage limit resets')
      const p = s.scheduledPrompts.add(str(a.text, 'text'), dueAt)
      return { id: p.id, dueAt: p.dueAt }
    },

    async 'schedule.cancel'(a) {
      main()?.scheduledPrompts?.cancel(typeof a.id === 'number' ? a.id : Number(a.id))
      return {}
    },

    // ── Modes (plans/W43-modes.md) ──
    /** The role models a plan can be carried out with, as omp's plan review offers them. */
    async 'models.cycle'() {
      const s = requireSession()
      const order = s.settings && (s.settings as { get?(k: string): unknown }).get?.('cycleOrder')
      // shortcut: omp's `cycleOrder` default copied; read its setting handle if it ever changes.
      const c = s.getRoleModelCycle?.(Array.isArray(order) && order.length ? order as string[] : ['smol', 'default', 'slow'])
      return { tiers: (c?.models ?? []).map(m => ({ role: m.role, provider: m.model.provider, id: m.model.id, name: m.model.name || m.model.id, ...(m.explicitThinkingLevel && m.thinkingLevel ? { thinkingLevel: m.thinkingLevel } : {}) })) }
    },

    /** A new token budget for the goal, or none (`budget` absent), as omp's `/goal budget`. */
    async 'goal.budget'(a) {
      const s = requireSession()
      if (!s.goalRuntime) throw new Error('this omp version can\'t change a goal\'s budget')
      const n = typeof a.budget === 'number' && a.budget > 0 ? Math.round(a.budget) : undefined
      await s.goalRuntime.onBudgetMutated(n)
      return {}
    },

    /** What the Advisor and Prewalk are doing (neither is in `get_state`). */
    async modes() {
      const s = requireSession()
      const p = s.getPrewalkState?.()
      const on = !!s.isAdvisorEnabled?.()
      const overview = on ? s.getAdvisorStatusOverview?.() : undefined
      const stats = overview ? s.getAdvisorStats?.() : undefined
      return {
        prewalk: p?.target ? { provider: p.target.provider, id: p.target.id, name: p.target.name || p.target.id } : undefined,
        // On with no runtime: omp found no model for the advisor role.
        advisor: on
          ? {
              advisors: overview?.advisors.length ? overview.advisors.map(x => ({ name: x.name, status: x.status, yielded: !!x.yielded })) : [{ name: 'default', status: 'no_model', yielded: false }],
              model: stats?.model ? `${stats.model.provider}/${stats.model.id}` : undefined,
              modelName: stats?.model?.name,
              contextTokens: stats?.contextTokens,
              contextWindow: stats?.contextWindow,
              tokens: stats?.tokens?.total,
              cost: stats?.cost,
            }
          : undefined,
      }
    },

    /** Run a loop's stop condition in the session's folder (plans/W43 §3.3). */
    async 'loop.check'(a, ctx) {
      return runCheck(str(a.command, 'command'), gitCwd(ctx))
    },

    // ── Seeing what omp is doing (plans/W44-watching.md) ──
    /** When the account can send again (epoch ms), as omp works it out for its scheduler. */
    async 'usage.resetAt'() {
      return { at: await requireSession().resolveRateLimitResetAt?.(AbortSignal.timeout(10_000)) }
    },

    /** The project's services (§3.3), as `read proc://` lists them. */
    async services() {
      const r = await runTool('read', 'ompi-services', { path: 'proc://' })
      const daemons = ((r.details?.proc as { daemons?: Daemon[] } | undefined)?.daemons ?? [])
      return { services: daemons.map(d => ({ name: d.key, state: d.state, pids: d.pids ?? [], startedAt: d.startedAt, readyAt: d.readyAt, restarts: d.restartCount ?? 0, command: serviceCommand(d.command) })) }
    },

    /** The end of a service's log. */
    async 'service.log'(a) {
      const r = await runTool('read', 'ompi-service-log', { path: `proc://${str(a.name, 'name')}` })
      const log = (r.details?.proc as { log?: string } | undefined)?.log ?? ''
      return { log: log.slice(-4000) }
    },

    async 'service.stop'(a) {
      await runTool('write', 'ompi-service-stop', { path: `proc://${str(a.name, 'name')}/kill`, content: '' })
      return {}
    },

    /** Stop a service and start its command again under its name; omp's own restart isn't
     *  offered over RPC. shortcut: its readiness check isn't known here, so it isn't waited on. */
    async 'service.restart'(a) {
      const name = str(a.name, 'name')
      const r = await runTool('read', 'ompi-services', { path: 'proc://' })
      const d = ((r.details?.proc as { daemons?: Daemon[] } | undefined)?.daemons ?? []).find(x => x.key === name)
      const command = serviceCommand(d?.command)
      if (!command) throw new Error(`omp doesn't say how ${name} was started`)
      await runTool('write', 'ompi-service-stop', { path: `proc://${name}/kill`, content: '' })
      // The kill returns before the process is gone; starting at once can find its port taken.
      for (let i = 0; i < 25; i++) {
        const now = await runTool('read', 'ompi-services', { path: 'proc://' })
        const left = ((now.details?.proc as { daemons?: Daemon[] } | undefined)?.daemons ?? []).find(x => x.key === name)
        if (!left || ['exited', 'failed', 'stopped', 'crashed', 'killed'].includes(left.state)) break
        await new Promise(resolve => setTimeout(resolve, 200))
      }
      await runTool('bash', 'ompi-service-start', { command, name })
      return {}
    },

    /** omp's language servers and their state, as its `lsp` tool reports them (§3.5); `text`
     *  is omp's own report, absent when the session runs without them. */
    async 'lsp.status'() {
      if (!requireSession().getToolByName?.('lsp')) return {}
      const r = await runTool('lsp', 'ompi-lsp-status', { action: 'status' })
      return { text: (r.content ?? []).map(c => c.text ?? '').join('\n') }
    },

    async 'lsp.reload'() {
      await runTool('lsp', 'ompi-lsp-reload', { action: 'reload' })
      return {}
    },

    /** The user's `WATCHDOG.md`, what every advisor looks for, made empty if missing (§3.4). */
    async 'advisor.guide'() {
      // shortcut: the user-level file only; a project's `.omp/WATCHDOG.md` also counts, after it.
      const file = pathJoin(process.env.PI_CODING_AGENT_DIR || pathJoin(homedir(), '.omp', 'agent'), 'WATCHDOG.md')
      if (!(await stat(file).catch(() => undefined))) {
        await mkdir(pathDirname(file), { recursive: true })
        await writeFile(file, '# What the advisor looks for\n\n')
      }
      return { path: file }
    },

    /** A custom mode's `instructions`, or Creator Mode with `creator`: the made-plugins folder,
     *  which the session may then write in, and the offer tool on (plans/W24 §3.1). */
    async 'mode.set'(a) {
      const root = typeof a.creator === 'string' && a.creator ? pathResolve(a.creator) : undefined
      const instructions = root ? creatorInstructions(root) : typeof a.instructions === 'string' ? a.instructions.trim() : ''
      const previous = mode
      mode = instructions ? { name: typeof a.name === 'string' && a.name ? a.name : 'Custom', instructions } : undefined
      creatorRoot = root
      await setOfferTool(!!root)
      const s = main()
      const sm = s?.sessionManager
      if (root && sm?.addWorkspaceDirectory && !(sm.getAdditionalDirectories?.() ?? []).some(d => pathResolve(d) === root)) {
        await sm.addWorkspaceDirectory(root)
        await refreshPrompt(s)
      }
      if (mode && (mode.name !== previous?.name || mode.instructions !== previous.instructions)) {
        // `restore`: ompi giving a restarted process the mode the session already had.
        announce = a.restore === true
          ? `This session is in the ${mode.name} mode. Follow these instructions until the user switches modes:\n\n${mode.instructions}`
          : `The user switched to the ${mode.name} mode. Follow these instructions until they switch modes:\n\n${mode.instructions}`
      }
      else if (!mode && previous) {
        announce = `The user left the ${previous.name} mode. Its instructions no longer apply.`
      }
      return { mode: mode?.name ?? null }
    },

    /** A view's `ompi.call(name, data)`, to its plugin's extension (plans/W24 §3.4). */
    async 'view.call'(a) {
      const plugin = str(a.plugin, 'plugin')
      const name = str(a.name, 'name')
      const bus = pi.events
      if (!bus) throw new Error('this omp version has no event bus for extensions')
      const data = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${plugin} didn't answer ${name}`)), 30_000)
        const settle = (f: (v: unknown) => void) => (v: unknown) => {
          clearTimeout(timer)
          f(v)
        }
        bus.emit(`ompi:call:${plugin}`, { name, data: a.data ?? null, reply: settle(resolve), fail: settle(e => reject(new Error(e instanceof Error ? e.message : String(e)))) })
      })
      return { data: data ?? null }
    },

    /** The project's folders, home first, each with the user's words, and folders it no longer has
     *  (plans/W56-projects.md §3.3–3.4). The session gets the folders it lacks and loses the
     *  dropped ones; one that can't be found is left out. The words join every system prompt, and a
     *  change reaches omp as a message, which ompi shows as rows for the folders. */
    async 'project.set'(a) {
      const folders = (Array.isArray(a.folders) ? a.folders as { path?: unknown, tags?: unknown }[] : []).map(f => ({ path: pathResolve(str(f.path, 'path')), tags: Array.isArray(f.tags) ? f.tags.map(String).filter(Boolean) : [] }))
      const drop = (Array.isArray(a.drop) ? a.drop : []).map(d => pathResolve(String(d)))
      const name = typeof a.name === 'string' && a.name ? a.name : 'This project'
      const isDir = (d: string) => stat(d).then(s => s.isDirectory(), () => false)
      const s = main()
      const sm = s?.sessionManager
      const added: string[] = []
      const removed: string[] = []
      const missing: string[] = []
      for (const f of folders) if (!(await isDir(f.path))) missing.push(f.path)
      if (sm?.getAdditionalDirectories && sm.addWorkspaceDirectory && sm.removeWorkspaceDirectory) {
        const have = new Set(sm.getAdditionalDirectories().map(d => pathResolve(d)))
        for (const d of drop) {
          if (!have.has(d) || d === creatorRoot || folders.some(f => f.path === d)) continue
          await sm.removeWorkspaceDirectory(d)
          removed.push(d)
        }
        for (const f of folders.slice(1)) {
          if (have.has(f.path) || missing.includes(f.path)) continue
          await sm.addWorkspaceDirectory(f.path)
          added.push(f.path)
        }
        if (added.length || removed.length) await refreshPrompt(s)
      }
      const worded = folders.length > 1 || folders.some(f => f.tags.length)
      const text = worded
        ? `${PROJECT_MARK}${name}\n\n${folders.length > 1 ? 'This session works in several folders, the project\'s. What the user says each is:' : 'What the user says this session\'s folder is:'}\n${folders.map((f, i) => `- ${f.path}${i === 0 ? ' (the working folder)' : ''}${missing.includes(f.path) ? ' (not found: moved, deleted or on a disk not plugged in)' : ''}${f.tags.length ? `: ${f.tags.join(', ')}` : ''}`).join('\n')}`
        : undefined
      const changed = text !== project?.text
      const first = project === undefined && !projectTold
      project = text ? { text } : undefined
      // A change after the first is told at once; the first goes with the next turn.
      if (changed && !first && pi.sendMessage) {
        const what = [
          ...added.map(d => `The user added ${d} to the project's folders.`),
          ...removed.map(d => `The user removed ${d} from the project's folders; it is no longer a workspace folder.`),
        ]
        pi.sendMessage({ customType: 'ompi-project', content: [...what, text ?? 'This session now works in its own folder alone.'].join('\n\n'), display: false, details: { added, removed, missing: [] } })
        projectTold = true
      }
      else if (missing.length && pi.sendMessage && first) {
        // Only the rows: the folders the session started without.
        pi.sendMessage({ customType: 'ompi-project', content: `These folders of the project can't be found, so this session works without them: ${missing.join(', ')}.`, display: false, details: { added: [], removed: [], missing } })
      }
      return { added, removed, missing }
    },

    /** The repository the Git view shows: one around another of the project's folders, or, with
     *  no path, the session's own again. */
    async 'git.folder'(a) {
      gitFolder = typeof a.path === 'string' && a.path ? pathResolve(a.path) : undefined
      return { path: gitFolder ?? null }
    },

    /** The session started again with a plugin the user turned on: omp is told whether it loaded,
     *  and gets a turn to try it (W24.D5). */
    async 'creator.loaded'(a) {
      const name = str(a.name, 'name')
      const errors = Array.isArray(a.errors) ? a.errors.map(String) : []
      if (!pi.sendMessage) throw new Error('this omp version can\'t send a message from an extension')
      const content = errors.length
        ? `The user turned on the plugin ${name} and ompi started this session again, but it didn't load:\n${errors.map(e => `- ${e}`).join('\n')}\nFix it, then offer it again.`
        : `The user turned on the plugin ${name}; ompi started this session again and it loaded. Try what you made, then say in a line or two how to use it.`
      pi.sendMessage({ customType: 'ompi-plugin', content, display: true, details: { name, errors } }, { triggerTurn: true })
      return {}
    },

    async 'artifacts.set'(a) {
      artifacts = a.on === true
      return { on: artifacts }
    },

    /** Paths are relative to local://artifacts/. Names in the same batch are already current. */
    async 'artifacts.edited'(a) {
      const names = Array.isArray(a.names) ? a.names.map(artifactName) : []
      const changes = Array.isArray(a.moves) ? a.moves.map(m => ({ from: artifactName(m?.from), to: artifactName(m?.to) })) : []
      for (const move of changes) {
        const { from, to } = move
        for (const name of [...edited]) {
          if (name !== from && !name.startsWith(`${from}/`)) continue
          edited.delete(name)
          edited.add(to + name.slice(from.length))
        }
        moves.push(move)
      }
      for (const name of names) edited.add(name)
      return { edited: [...edited] }
    },

    async 'plan.enter'(a) {
      const s = await requirePlan()
      const prev = s.getPlanModeState?.()
      if (prev?.enabled) return planState(s)
      const planFilePath = typeof a.planFilePath === 'string' ? a.planFilePath : (prev?.planFilePath ?? DEFAULT_PLAN_URL)
      s.setPlanModeState?.({ enabled: true, planFilePath, workflow: prev?.workflow ?? 'parallel', reentry: prev !== undefined })
      // Plan files and the `xd://propose` approval write both need the built-in `write` tool.
      const tools = s.getEnabledToolNames?.() ?? []
      if (s.hasBuiltInTool?.('write') && !tools.includes('write')) await s.setActiveToolsByName?.([...tools, 'write'])
      s.setPlanProposalHandler?.(title => s.preparePlanForReview!(title))
      s.sessionManager?.appendModeChange?.('plan', { planFilePath })
      return planState(s)
    },

    async 'plan.approve'(a) {
      const s = await requirePlan()
      if (typeof a.planFilePath === 'string') s.setPlanReferencePath?.(a.planFilePath)
      leavePlan(s)
      return planState(s)
    },

    async 'plan.exit'() {
      const s = await requirePlan()
      if (s.getPlanModeState?.()?.enabled) leavePlan(s)
      return planState(s)
    },

    async editAssistant(a, ctx) {
      const s = requireSession()
      const sm = s.sessionManager
      if (!(await capabilities(s)).editAssistant || !sm?.getEntry || !sm.getEntries || !sm.appendMessageToBranch) {
        throw new Error('editing assistant messages is unavailable in this omp version')
      }
      const entry = sm.getEntry(str(a.entryId, 'entryId'))
      const original = entry?.message
      if (!entry || entry.type !== 'message' || original?.role !== 'assistant' || !Array.isArray(original.content)) {
        throw new Error('not an assistant message')
      }
      if (!Array.isArray(a.texts) || !a.texts.every(t => typeof t === 'string')) throw new Error('texts must be strings')
      const texts = a.texts as string[]
      let i = 0
      const content = original.content.map((b) => {
        if (b.type !== 'text') return b
        const { textSignature: _signature, ...rest } = b
        return { ...rest, text: texts[i++] ?? b.text }
      })
      // Drop provider replay metadata: it describes the original text and must not survive an edit.
      const { providerPayload: _p, responseId: _r, contextSnapshot: _c, errorId: _e, ...kept } = original
      const message: AgentMessage = { ...kept, content }
      let leaf = sm.appendMessageToBranch(message, entry.parentId)
      // Keep tool calls paired with their results: copy the chain of direct tool-result children.
      const callIds = new Set(content.filter(b => b.type === 'toolCall' && b.id).map(b => b.id))
      if (callIds.size > 0) {
        const entries = sm.getEntries()
        let cursor = entry.id
        for (;;) {
          const next = entries.find(
            e => e.parentId === cursor && e.message?.role === 'toolResult' && callIds.has(e.message.toolCallId),
          )
          if (!next?.message) break
          leaf = sm.appendMessageToBranch(next.message, leaf)
          cursor = next.id
        }
      }
      const r = await ctx.navigateTree(leaf, { summarize: false })
      return { entryId: leaf, cancelled: r.cancelled }
    },

    async 'browser.close'(a) {
      const name = str(a.name, 'name')
      const targetId = str(a.targetId, 'targetId')
      const m = await loadTabs()
      if (!m.listTabs || !m.releaseTab) throw new Error('This omp version cannot close browser tabs.')
      // A tab can expire or its name can be reused while the menu is open.
      const tab = m.listTabs().find(t => t.name === name)
      if (!tab) return {}
      if (String(tab.targetId ?? '') !== targetId) throw new Error('That browser tab has been replaced. Select the new tab to close it.')
      await m.releaseTab(name)
      return {}
    },

    async 'browser.tabs'() {
      const m = await loadTabs()
      if (!m.listTabs) throw new Error('the browser tab list is unavailable in this omp version')
      return {
        tabs: m.listTabs().map(t => ({
          name: String(t.name),
          url: String(t.url ?? ''),
          title: String(t.title ?? ''),
          kind: typeof t.kind === 'string' ? t.kind : String((t.kind as { kind?: unknown } | undefined)?.kind ?? ''),
          // A page in ompi's window (W34) is its block's number here.
          targetId: String(t.targetId ?? ''),
        })),
      }
    },

    // `detail`: tool output by tool as well (plans/W83-what-fills-the-context.md). Totals only:
    // omp's view holds the conversation's text, which stays here.
    async context(args) {
      const s = requireSession()
      try {
        const mod = await loadContext()
        if (!mod.computeSessionContextBreakdown) throw new Error('the context breakdown is unavailable in this omp version')
        const b = mod.computeSessionContextBreakdown(s)
        const view = args.detail ? await loadContextView().then(m => m.buildSessionContextView?.(s, b), () => undefined) : undefined
        return {
          contextWindow: b.contextWindow,
          usedTokens: b.usedTokens,
          autoCompactBufferTokens: b.autoCompactBufferTokens ?? 0,
          freeTokens: b.freeTokens ?? 0,
          categories: (b.categories ?? []).map(c => ({ label: c.label, tokens: c.tokens })),
          tools: view?.categories.find(c => c.id === 'tool-output')?.children?.map(t => ({ name: t.label, tokens: t.tokens, calls: t.entries.length })),
        }
      }
      catch (e) {
        return { unavailable: e instanceof Error ? e.message : String(e) }
      }
    },
  }

  // omp awaits this event before its select. The host can tag a matching dialog by title.
  // 19.4.0 supplies neither prompt nor approval id: leave its select untagged.
  // Cost: any approval handler turns off omp's speculative tool execution.
  pi.on?.('tool_approval_requested', (e, ctx) => {
    if (!e.approvalId || !e.prompt?.full) return
    const tag = { approvalId: e.approvalId, toolCallId: e.toolCallId, toolName: e.toolName, title: e.prompt.full }
    ctx.ui.notify('ompi-approval:' + JSON.stringify(tag), 'info')
  })

  // File guard. omp cannot confine an agent to a folder; this asks before a file tool reaches
  // outside the session's workspace roots, unless the session has full access. It runs before
  // omp's own approval gate. Shell commands are not covered.
  pi.on?.('tool_call', async (e, ctx) => {
    if (!GUARDED_TOOLS.has(e.toolName)) return undefined
    const s = main()
    const sm = s?.sessionManager
    const cwd = sm?.getCwd?.() ?? ctx.cwd
    const session = sm?.getSessionId?.()
    const changed = () => s !== main() || sm?.getSessionId?.() !== session || (sm?.getCwd?.() ?? ctx.cwd) !== cwd
    const stopped = { block: true, reason: 'Workspace approval cancelled.' }
    if (!cwd) return stopped
    try {
      const paths = callPaths(e, cwd)
      if (!paths.length) return undefined
      const roots = [cwd, ...(sm?.getAdditionalDirectories?.() ?? [])].map(r => targetPath(pathResolve(r)))
      const outside = paths.filter(p => !roots.some(r => inside(p, r)))
      if (!outside.length) return undefined
      const full = await approvalMode() === 'yolo'
      if (changed()) return stopped
      const planning = s?.getPlanModeState?.()?.enabled
      if (full && !planning) return undefined
      if (!ctx.ui.select) return stopped
      const options = planning ? [GUARD_ALLOW, GUARD_DENY] : [GUARD_ALLOW, GUARD_FULL, GUARD_DENY]
      const display = (p: string) => /[\r\n]/.test(p) ? JSON.stringify(p) : p
      const targets = outside.map(display).join('\n')
      const allowed: string[] = []
      for (const target of outside) {
        if (allowed.some(folder => inside(target, folder))) continue
        const folder = statSync(target, { throwIfNoEntry: false })?.isDirectory() ? target : pathDirname(target)
        const title = `Allow tool: ${e.toolName}\nOutside the workspace: ${targets}\nAllowing adds ${display(folder)} to this session's workspace.`
        const tag = { approvalId: `guard-${e.toolCallId}-${allowed.length}`, toolCallId: e.toolCallId, toolName: e.toolName, title }
        ctx.ui.notify('ompi-approval:' + JSON.stringify(tag), 'info')
        const choice = await ctx.ui.select(title, options)
        if (changed()) return stopped
        if (choice === GUARD_FULL && !planning && !s?.getPlanModeState?.()?.enabled) {
          ctx.ui.notify('ompi-access:' + JSON.stringify({ scope: 'yolo' }), 'info')
          return undefined
        }
        if (choice !== GUARD_ALLOW || !sm?.addWorkspaceDirectory) return { block: true, reason: `The user did not allow access outside the workspace (${folder}).` }
        await sm.addWorkspaceDirectory(folder)
        if (changed()) return stopped
        await refreshPrompt(s)
        if (changed()) return stopped
        allowed.push(folder)
      }
      return undefined
    }
    catch (error) {
      // An exception escaping an extension hook is not a veto.
      return { block: true, reason: `Couldn't verify workspace access: ${error instanceof Error ? error.message : String(error)}` }
    }
  })

  pi.registerCommand('ompi', {
    description: 'ompi desktop bridge (internal)',
    async handler(args, ctx) {
      let req = ''
      try {
        const parsed: unknown = JSON.parse(Buffer.from(args.trim(), 'base64url').toString('utf8'))
        if (!parsed || typeof parsed !== 'object') throw new Error('bridge request must be an object')
        const { req: r, op, ...rest } = parsed as Args
        req = typeof r === 'string' ? r : ''
        const fn = typeof op === 'string' ? ops[op] : undefined
        if (!fn) throw new Error(`unknown bridge op ${String(op)}`)
        // Release the ordered RPC lane so Cancel can interrupt a large scan. Acknowledge
        // the command before prompt_result; the data follows on its own notification.
        if (op === 'files.inspect' || op === 'files.prepare') {
          ctx.ui.notify('ompi-files:pending', 'info')
          const reply = (body: object) => ctx.ui.notify('ompi-files:' + JSON.stringify({ req, ...body }), 'info')
          void fn(rest, ctx).then(result => reply({ ok: true, ...result }), e => reply({ ok: false, error: e instanceof Error ? e.message : String(e) }))
          return
        }
        ctx.ui.notify('ompi:' + JSON.stringify({ req, ok: true, ...(await fn(rest, ctx)) }), 'info')
      }
      catch (e) {
        ctx.ui.notify('ompi:' + JSON.stringify({ req, ok: false, error: e instanceof Error ? e.message : String(e) }), 'error')
      }
    },
  })
}
