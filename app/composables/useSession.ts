// One live omp session: the I/O around the session reducer (utils/omp/session-state.ts).
// Frames and lifecycle events go into the reducer; its effects (entry syncs, state refreshes,
// aborts, bridge replies) run here, in order. Persisted entries and the bridge live here too.
// The tab registry caches one per session tab.
import { computed, nextTick, reactive, ref, shallowRef, watch } from 'vue'
import { z } from 'zod'
import { agentFileFacts, agentsFromItems, isActive, mergeAgents, mergeMail, withFileFacts } from '~/utils/omp/agents'
import type { AgentFileFacts } from '~/utils/omp/agents'
import { Roster } from '~/utils/omp/roster'
import { createBridge } from '~/utils/omp/bridge'
import { fit } from '~/utils/omp/fit'
import { parseFrame, SideHistory } from '~/utils/omp/frames'
import { Jobs, jobsOf } from '~/utils/omp/jobs'
import { createTodoEditor } from '~/utils/omp/todo-edit'
import { createContextActions } from '~/utils/omp/context-actions'
import { BridgeContext, contextFigures, RpcContext } from '~/utils/omp/context-figures'
import { nothingToDo, roomCommand } from '~/utils/omp/room'
import type { Room } from '~/utils/omp/room'
import { Inventory } from '~/utils/omp/inventory'
import { host } from '~/utils/omp/host'
import { OwnershipError } from '~/utils/omp/ownership'
import type { OwnershipBlock, BridgeCapabilities, HostStatus, Scope, Version } from '~/utils/omp/types'
import { Accounts, KeyProviders, LoginProviders } from '~/utils/omp/accounts'
import type { Account, KeyProvider, LoginProvider } from '~/utils/omp/accounts'
import type { ArtifactAction, ArtifactMove, HostApi, Policy } from '~/utils/omp/host'
import { relocated } from '~/utils/omp/artifacts'
import { errorText, logError } from '~/utils/background'
import { perfEnabled, perfSpan } from '~/utils/perf'
import { initialCore, reduce, statusOf } from '~/utils/omp/session-state'
import type { Effect, Modes, Notice, SessionCore, SessionEvent } from '~/utils/omp/session-state'
import { EntriesPage, Goal, Model, PickerResult, PickerRow, SessionPage, SessionState, SlashCommand, parseEntries } from '~/utils/omp/schema'
import type { Dialog, Entry, ImageBlock } from '~/utils/omp/schema'
import type { Paste } from '~/utils/omp/composer-extras'
import { recoveredText, Restored, supportsQueue, Withdrawn } from '~/utils/omp/queue'
import type { Queued, TakenBack } from '~/utils/omp/queue'
import { routeSlash } from '~/utils/omp/slash'
import { afterCheck, loopStep } from '~/utils/omp/modes'
import type { Loop, LoopSpec } from '~/utils/omp/modes'
import { isRunning, parseLspStatus } from '~/utils/omp/servers'
import type { Service } from '~/utils/omp/servers'
import { GitDiff, GitStatus, RunResult, Worktrees } from '~/utils/omp/git'
import type { GitFile } from '~/utils/omp/git'
import { ConflictList, ConflictRead, ConflictSaved } from '~/utils/omp/conflicts'
import type { ConflictTarget, ConflictWrite } from '~/utils/omp/conflicts'
import type { Answer } from '~/utils/omp/requests'
import { activePath, buildItems, buildTree, continueTarget, labels, newestLeaf, planModeOnPath, planSlug, proposedPlanOnPath, textOf } from '~/utils/omp/transcript'
import { versionsAt } from '~/utils/omp/versions'
import type { Item } from '~/utils/omp/transcript'
import { browserActivity, changedFiles } from '~/utils/omp/insights'
import { sideReplies } from '~/utils/omp/composer-side'
import { SessionStats } from '~/utils/omp/usage'
import type { Mode } from '~/utils/modes'
import type { ProjectInfo } from '~/composables/useWorkspaces'
import { BUILD, PLAN } from '~/utils/modes'
import { openView } from '~/composables/useUi'
import { join } from '~/utils/paths'
import { DOCUMENT_MARKER, Inspection, FileLook, Peek, type Delivery, type DocumentPanel } from '~/utils/omp/documents'

export interface SessionTarget {
  cwd: string
  workspaceId: string
  /** A named move from No project can target one of several projects with the same folder. */
  moveTo?: { id: string, path: string }
  /** Existing session file to resume; absent for a new session. */
  file?: string
  sessionId?: string
  /** omp assigned a path before writing the first message. */
  provisional?: boolean
  /** The mode the session starts in (its last one); Build when absent. */
  mode?: Mode
  /** The workspace's per-tool rules, written to its overlay when the process starts. */
  rules?: Record<string, Policy>
  /** `provider/model` for a new session. Resumed sessions keep their own model. */
  model?: string
  /** omp's `--api-key` for `model`'s provider, in memory only: Accounts' placeholder that lets omp
   *  start with no model set up. Never a real key (arguments show in `ps`). */
  apiKey?: string
  /** The session's project, read at every start and when it changes (plans/W56-projects.md
   *  §3.3): its folders, the session's own first, and what the user says each is. None without a
   *  project. */
  project?: () => ProjectInfo | undefined
  /** Whether omp is told to make artifacts (Settings); read at every start. On when absent. */
  artifacts?: () => boolean
  /** Another of the project's folders the Git view shows, kept with the tab (plans/W66 §3.5). */
  gitFolder?: string
  /** The saved draft of a closed tab being opened again. */
  draft?: string
}

export type { Notice }

export type ApproveMode = 'here' | 'compact' | 'new'

export type Session = ReturnType<typeof createSession>

const PlanReply = z.object({ plan: z.object({ enabled: z.boolean(), planFilePath: z.string().optional() }) })
const Hello = PlanReply.extend({
  capabilities: z.object({ plan: z.boolean().catch(false), editAssistant: z.boolean().catch(false), context: z.boolean().catch(false), modes: z.boolean().catch(false), browser: z.boolean().catch(false), jobs: z.boolean().catch(false), inventory: z.boolean().catch(false), keyProviders: z.boolean().catch(false), memory: z.boolean().catch(false), git: z.boolean().catch(false), files: z.boolean().catch(false), plugins: z.boolean().catch(false), creator: z.boolean().catch(false), predict: z.boolean().catch(false), recap: z.boolean().catch(false), history: z.boolean().catch(false), agents: z.boolean().catch(false), schedule: z.boolean().catch(false), keywords: z.boolean().catch(false), goal: z.boolean().catch(false), advisor: z.boolean().catch(false), prewalk: z.boolean().catch(false), tiers: z.boolean().catch(false), tools: z.boolean().catch(false) }),
  /** Computer use on for this session (omp's `computer.enabled`, or `/computer`, plans/W36). */
  computer: z.boolean().catch(false),
})
const ModeReply = z.object({ mode: z.string().nullable() })
const ProjectReply = z.object({ added: z.array(z.string()), removed: z.array(z.string()), missing: z.array(z.string()) })
const GitFolderReply = z.object({ path: z.string().nullable() })
const ArtifactsReply = z.object({ on: z.boolean() })
const ServiceRow = z.object({ name: z.string(), state: z.string(), pids: z.array(z.number()).catch([]), startedAt: z.number().optional(), readyAt: z.number().optional(), restarts: z.number().catch(0), command: z.string().optional() })
const ModesReply = z.object({
  prewalk: z.object({ provider: z.string(), id: z.string(), name: z.string() }).optional().catch(undefined),
  advisor: z.object({
    advisors: z.array(z.object({ name: z.string(), status: z.string(), yielded: z.boolean().catch(false) })).catch([]),
    model: z.string().optional(),
    modelName: z.string().optional(),
    contextTokens: z.number().optional(),
    contextWindow: z.number().optional(),
    tokens: z.number().optional(),
    cost: z.number().optional(),
  }).optional().catch(undefined),
})
/** omp's memory as the bridge reports it (plans/W9 §3.2). `model`: sharpshooter's, as omp's
 *  diagnosis names it ("unavailable" when none resolves). `cacheDirs`: where recall by meaning
 *  downloads to. */
const MemoryStatus = z.object({
  status: z.object({ backend: z.string(), active: z.boolean().catch(false) }).passthrough(),
  model: z.string().optional(),
  cacheDirs: z.array(z.string()).catch([]),
})
export type MemoryStatus = z.infer<typeof MemoryStatus>
const Warming = z.object({ done: z.boolean(), error: z.string().optional() })
/** A search hit: `source` `facts` marks a fact omp derived from another memory. */
const MemoryHits = z.object({ result: z.object({ items: z.array(z.object({ id: z.string().optional(), content: z.string(), source: z.string().optional(), timestamp: z.string().optional() })).catch([]), message: z.string().optional() }) })
export type MemoryHit = z.infer<typeof MemoryHits>['result']['items'][number]
/** What omp did with an edit: `updated`, `deleted` or `invalidated`; `not_found`, `not_editable` when it couldn't. */
const MemoryEdit = z.object({ result: z.object({ status: z.string() }) })
/** `new_session` and `fork` answer `{cancelled: true}` when an extension vetoes the switch. */
const Switched = z.object({ cancelled: z.boolean().catch(false) }).catch({ cancelled: false })
function notCancelled(r: { cancelled: boolean }, what: string): void {
  if (r.cancelled) throw new Error(`${what} was cancelled by an omp extension.`)
}
const Navigated = z.object({ cancelled: z.boolean(), aborted: z.boolean().optional(), editorText: z.string().optional() })
const BrowserTabs = z.object({ tabs: z.array(z.object({ name: z.string(), url: z.string(), title: z.string(), kind: z.string(), targetId: z.string().catch('') })) })
export type BrowserTab = z.infer<typeof BrowserTabs>['tabs'][number]
export type Navigated = z.infer<typeof Navigated>

/** Compaction and branch summaries answer only when they have finished. */
const COMPACT_TIMEOUT_MS = 10 * 60_000
/** A `!cmd` longer than this belongs in the terminal; omp's own run is stopped by Esc. */
const SHELL_TIMEOUT_MS = 10 * 60_000
/** A commit runs git's hooks and a written message waits on a model: both outlast the bridge's
 *  30 s. Writing one took about 13 s with a local model (plans/W10 §6). */
const GIT_WAIT_MS = 3 * 60_000
/** git and gh run up to the bridge's own 5 minutes (a push over a slow link, a large fetch). */
const RUN_WAIT_MS = 5 * 60_000 + 10_000
/** The first page of a resumed session's file: small, so the first content shows fast. */
const FIRST_PAGE_BYTES = 512 * 1024
/** How much of a session's file is loaded at most; omp refuses replies past this size too. */
const MAX_HISTORY_BYTES = 64 * 1024 * 1024

/** The next animation frame, or 50 ms if that comes first: a hidden window gets none. Without
 *  rAF (bun tests), the next macrotask. */
function nextFrame(): Promise<void> {
  return new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame === 'undefined') {
      setTimeout(resolve, 0)
      return
    }
    const timer = setTimeout(() => {
      cancelAnimationFrame(raf)
      resolve()
    }, 50)
    const raf = requestAnimationFrame(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}

/** `key` must be stable for the tab across webview reloads: the Rust host reattaches by it.
 *  `api` is the Rust host; tests pass a fake. */
export function createSession(opened: SessionTarget, initialScope: Scope, key: string, api: HostApi = host) {
  // Reactive: `/wt` and `/move` change the folder (below), and what reads `target.cwd` follows.
  const target = reactive(opened)
  const handle = ref<number>()
  const ompVersion = ref<string>()
  let supportsBashExcludeFromContext = false
  const queueSupported = computed(() => supportsQueue(ompVersion.value))
  const controlBusy = ref(false)
  const admitting = ref(false)
  const sessionFile = ref(target.file)
  const readOnly = shallowRef<OwnershipBlock>()
  let openingForChat = false
  const reviewRecovery = shallowRef<{ file: string, id: string }>()
  const entries = shallowRef<Entry[]>([])
  const leafId = ref<string | null>(null)
  /** Set when only the newest part of the history is loaded: all of it is too large, or the
   *  older pages couldn't be read (`error`). */
  const partial = ref<{ shown: number, error?: string }>()
  const caps = ref<BridgeCapabilities>({ plan: false, goto: false, editAssistant: false, label: false, context: false, modes: false, browser: false, jobs: false, inventory: false, keyProviders: false, memory: false, git: false, files: false, plugins: false, creator: false, predict: false, recap: false, history: false, agents: false, schedule: false, keywords: false, goal: false, advisor: false, prewalk: false, tiers: false, tools: false })
  /** The last `gitStatus` read. A dialog that needs the branch reads it here: a bridge call
   *  waits behind the slash command that asked the dialog (plans/W17 §6). */
  const lastGit = shallowRef<GitStatus>()
  const gitWork = ref<string>()
  const gitAction = ref<string>()
  const gitVisible = ref<string>()
  const gitDrafts = reactive(new Set<string>())
  const gitFailures = reactive(new Map<string, string>())
  const scope = ref<Scope>(initialScope)

  // Everything the frames drive lives in one reducer state; these are read-only views of it.
  const core = shallowRef<SessionCore>(initialCore())
  const view = <K extends keyof SessionCore>(k: K) => computed(() => core.value[k])
  const phase = view('activity')
  const exit = view('exit')
  const state = view('info')
  const queue = view('queue')
  const live = view('live')
  const dialogs = view('dialogs')
  const statusChips = view('statusChips')
  const widgets = view('widgets')
  const todos = view('todos')
  const jobs = view('jobs')
  const jobLines = view('jobLines')
  const notices = view('notices')
  const commandOutput = view('commandOutput')
  const reports = view('reports')
  const commands = view('commands')
  const planning = view('planning')
  const planFilePath = view('planFilePath')
  const pendingPlan = view('pendingPlan')
  const pendingPrompt = view('pendingPrompt')
  const retry = view('retry')
  const compacting = view('compacting')
  const settled = view('settled')
  const status = computed(() => statusOf(core.value))
  // One overlay file per process (rewriting it changes approval behaviour live), keyed by tab.
  const runKey = key

  let startPromise: Promise<void> | undefined
  /** The chosen mode. Plan mode itself lives in omp; see `currentMode`. */
  const mode = ref<Mode>(target.mode ?? BUILD)
  /** Set to resume with another model when omp can't restore the session's own. */
  let modelOverride: string | undefined
  /** `/rename` is asked for once per process: omp declines low-signal input, then waits for more. */
  let titleAsked = false
  /** A name the user gave before the session's first message (see `rename`). */
  let nameBeforeFirst: string | undefined
  /** The user sent a prompt through this session: only then is a title worth a model call
   *  (opening an old untitled session must not spend one). */
  let promptedHere = false
  const provisional = computed(() => (!target.file || !!target.provisional) && !promptedHere
    && !entries.value.some(e => e.type === 'message' || e.type === 'reset_boundary'))
  let visible = true
  /** What the host is told: a session with a message waiting to go is kept running as a shown
   *  one is, so its message goes at its time (plans/W42 §3.8, W42.D5). */
  const keepRunning = () => core.value.scheduled.length > 0 || hasControlDrafts.value || controlBusy.value || admitting.value
  const shownToHost = () => visible || keepRunning()

  const tree = computed(() => buildTree(entries.value))
  const artifactMoves = shallowRef<ArtifactMove[]>([])
  /** Items keep their identity across syncs (see `buildItems`), so only changed ones re-render. */
  const items = computed<Item[]>(prev => perfSpan('items:build', () => buildItems(tree.value, leafId.value, prev, artifactMoves.value)))
  // The newest move in the file is where the session works now (plans/W16-worktrees.md §3.1).
  watch(entries, (list) => {
    const move = list.findLast(e => e.type === 'custom_message' && e.customType === 'session-move')
    if (move?.type === 'custom_message' && move.customType === 'session-move') target.cwd = move.details.cwd
  })
  const entryLabels = computed(() => labels(entries.value))
  const path = computed(() => activePath(tree.value, leafId.value, true))
  const side = computed(() => sideReplies(path.value))
  // Reading history can show a saved suggestion, but must never buy a new one.
  const liveAnswer = ref<string>()
  const allowSideTurns = computed(() => !!liveAnswer.value && liveAnswer.value === side.value.anchor && !streaming.value)
  /** The conversation's other files, as versions (plans/W29 §3.2); `useVersions` keeps them. */
  const versions = shallowRef<Version[]>([])
  /** Files the agent changed on the current branch. */
  const changes = computed(() => changedFiles(path.value))
  /** Files the latest turn changed, from the last message the user sent (plans/W12 D2), and that
   *  message's id. */
  const turnChanges = computed(() => {
    const p = path.value
    const last = p.findLastIndex(e => e.type === 'message' && e.message.role === 'user')
    return { from: p[last]?.id, files: changedFiles(last < 0 ? p : p.slice(last)) }
  })
  /** URLs the agent's browser visited on the current branch, and its newest screenshot. */
  const browser = computed(() => browserActivity(path.value))
  const streaming = computed(() => phase.value === 'streaming')
  /** How far `start` has got, for the loading view: omp's process, the session's entries, then
   *  what it can do (the bridge, the slash commands). */
  const startStage = ref<'process' | 'session' | 'tools'>('process')
  /** Why the conversation shown may be out of date: a sync, a reload or a state refresh failed.
   *  Shown in it with Try again until one succeeds (plans/W26-error-handling.md §3.1).
   *  ponytail: one mark for the three; any success clears it. */
  const stale = ref<string>()
  const markStale = (e: unknown) => {
    stale.value = errorText(e)
  }

  /** Apply an event and return the effects it asks for. */
  function dispatch(e: SessionEvent): Effect[] {
    const r = reduce(core.value, e)
    core.value = r.state
    return r.effects
  }

  const notify = (level: Notice['level'], text: string) => void dispatch({ type: 'notice', level, text })

  const need = (): number => {
    if (handle.value === undefined) throw new Error('This session isn\'t running.')
    return handle.value
  }

  const bridge = createBridge(message => api.request(need(), { type: 'prompt', message }))
  watch(handle, (_, previous) => {
    if (previous !== undefined) bridge.disconnect()
  }, { flush: 'sync' })

  // ── Entries and state ──────────────────────────────────────────────────────────────────

  const getEntries = (h: number, since?: string) => perfSpan('entries:ipc', () => api.request(h, { type: 'get_entries', ...(since ? { since } : {}) }, EntriesPage))
  /** Entries of a kind ompi knows that didn't fit are left out; the first time, the log says how
   *  many (plans/W26-error-handling.md §2.3). */
  let droppedLogged = false
  const parse = (raw: unknown[]) => perfSpan('entries:parse', () => {
    const out = parseEntries(raw)
    if (out.length < raw.length && !droppedLogged) {
      droppedLogged = true
      logError(`${raw.length - out.length} of ${raw.length} entries of ${sessionFile.value ?? 'a new session'} couldn't be read`)
    }
    return out
  })
  const readPage = async (file: string, before?: number, maxBytes?: number) => fit(SessionPage, await perfSpan('entries:page', () => api.sessionPage(file, before, maxBytes)), 'a read of the session file')

  /** Bumped by every reload: a history walk from an older one stops at its next page. */
  let loadGen = 0
  /** The background walk through older pages, while one runs. */
  let walking: Promise<void> | undefined

  function reloadEntries(): Promise<void> {
    return loadHistory(async () => need()).then(() => {
      stale.value = undefined
    })
  }

  /** Load the history: a resumed session from its file, newest page first (see `loadPaged`),
   *  a new one from omp. `handleOf` resolves once the process is there to ask. */
  function loadHistory(handleOf: () => Promise<number>): Promise<void> {
    const gen = ++loadGen
    walking = undefined
    const file = sessionFile.value
    return file ? loadPaged(file, gen, handleOf) : handleOf().then(h => loadAll(h, gen))
  }

  /** The whole history in one `get_entries` reply. */
  async function loadAll(h: number, gen: number): Promise<void> {
    const page = await getEntries(h)
    if (gen !== loadGen) return
    entries.value = parse(page.entries)
    leafId.value = page.leafId
    partial.value = undefined
  }

  /** omp's `get_entries` sends the whole history in one reply (tens of MB for a long session)
   *  and has no paging. The file holds the same records: show its newest page at once (before
   *  omp has even started), ask omp only for what came after it (which also gives the real
   *  leaf), then read older pages in the background. Anything off falls back to the full reply. */
  async function loadPaged(file: string, gen: number, handleOf: () => Promise<number>): Promise<void> {
    const first = await readPage(file, undefined, FIRST_PAGE_BYTES).catch(() => undefined)
    if (gen !== loadGen) return
    const shown = first ? parse(first.entries) : []
    const last = shown.at(-1)?.id
    if (last) {
      entries.value = shown
      leafId.value = last
      partial.value = undefined
    }
    const h = await handleOf().catch((e: unknown) => {
      if (!(e instanceof OwnershipError)) throw e
      return undefined
    })
    if (gen !== loadGen) return
    if (h !== undefined) {
      // omp answers `unknown_since` when the file's newest entry isn't in its memory.
      const newer = last ? await perfSpan('entries:since', () => api.request(h, { type: 'get_entries', since: last }, EntriesPage)).catch(() => undefined) : undefined
      if (gen !== loadGen) return
      if (!first || !newer) return loadAll(h, gen)
      const known = new Set(entries.value.map(e => e.id))
      const fresh = parse(newer.entries).filter(e => !known.has(e.id))
      if (fresh.length) entries.value = [...entries.value, ...fresh]
      leafId.value = newer.leafId
    }
    if (first && first.start > 0) {
      walking = walkBack(file, gen, h, first).catch((e: unknown) => {
        if (gen === loadGen) partial.value = { shown: entries.value.length, error: errorText(e) }
      })
    }
  }

  /** Prepend older pages, newest to oldest, one per frame so the UI keeps up. Stops at the
   *  file's start, or past `MAX_HISTORY_BYTES` (the rest stays in omp: `partial`). */
  async function walkBack(file: string, gen: number, h: number | undefined, first: SessionPage): Promise<void> {
    let before = first.start
    let omitted = first.omittedBytes ?? 0
    while (before > 0) {
      if (first.size - before - omitted >= MAX_HISTORY_BYTES) {
        partial.value = { shown: entries.value.length }
        return
      }
      await nextFrame()
      if (gen !== loadGen) return
      const page = await readPage(file, before)
      if (gen !== loadGen) return
      omitted += page.omittedBytes ?? 0
      // Shorter than at the first read: rewritten, so the offsets no longer hold.
      if (page.size < first.size) {
        if (h === undefined) throw new Error('The saved session changed. Check again.')
        return loadAll(h, gen)
      }
      const known = new Set(entries.value.map(e => e.id))
      entries.value = [...parse(page.entries).filter(e => !known.has(e.id)), ...entries.value]
      before = page.start
    }
  }

  /** Append only what's new; fall back to a full reload when the cursor entry is gone.
   *  `turn_end` and `agent_end` both sync, so calls are chained: two in flight would both
   *  fetch from the same cursor and append the same entries twice. */
  let syncChain: Promise<void> = Promise.resolve()
  function syncEntries(): Promise<void> {
    syncChain = syncChain.catch(() => undefined).then(async () => {
      const last = entries.value.at(-1)?.id
      if (!last) return reloadEntries()
      try {
        const page = await getEntries(need(), last)
        const known = new Set(entries.value.map(e => e.id))
        const fresh = parse(page.entries).filter(e => !known.has(e.id))
        if (fresh.length) entries.value = [...entries.value, ...fresh]
        leafId.value = page.leafId
        stale.value = undefined
      }
      catch {
        await reloadEntries()
      }
    })
    return syncChain
  }

  let modelRevision = 0
  // Queue and title updates also replace core.info, but don't change the context snapshot.
  const contextCurrent = shallowRef<SessionState>()
  function invalidateContext() {
    modelRevision++
    contextCurrent.value = undefined
  }
  const figures = computed(() => {
    const h = handle.value
    if (h === undefined || !contextCurrent.value) return
    return contextFigures(contextCurrent.value, () => api.request(h, { type: 'get_context_breakdown' }, RpcContext),
      caps.value.context ? detail => bridge.call('context', { detail }, BridgeContext) : undefined)
  })
  async function changeModel(provider: string, modelId: string, role?: string, thinkingLevel?: string) {
    const h = need()
    await api.request(h, { type: 'set_model', provider, modelId, role, thinkingLevel })
    if (h === handle.value) invalidateContext()
  }

  /** `get_state` carries the system prompt and every tool schema (tens of kB), so refreshes
   *  are merged: while one is in flight, further calls share a single follow-up. The in-flight
   *  mark clears in `.finally`, which runs after the assignment even when the request fails at
   *  once (no session running): a `finally` inside the body would run first, leave the failed
   *  promise marked in flight for good, and every follow-up would chain another follow-up on it
   *  forever, a microtask loop that froze the page (plans/W24-creator-mode.md §6). */
  let stateInFlight: Promise<void> | undefined
  let stateAgain: Promise<void> | undefined
  function refreshState(): Promise<void> {
    if (stateInFlight) {
      stateAgain ??= stateInFlight.catch(() => undefined).then(() => {
        stateAgain = undefined
        return refreshState()
      })
      return stateAgain
    }
    stateInFlight = (async () => {
      const h = need()
      const revision = modelRevision
      const snapshot = queue.value
      const priorTodos = todos.value
      const info = await api.request(h, { type: 'get_state' }, SessionState)
      if (h !== handle.value || revision !== modelRevision) return
      if (snapshot !== queue.value) info.queuedMessages = queue.value
      if (priorTodos !== todos.value) info.todoPhases = todos.value
      dispatch({ type: 'state', info })
      contextCurrent.value = info
      if (info.sessionFile) sessionFile.value = info.sessionFile
      maybeTitle(info)
    })().finally(() => {
      stateInFlight = undefined
    })
    return stateInFlight
  }

  /** omp titles sessions only in its TUI. Once a settled session has a user message and no
   *  name, ask it for one; the new name arrives as `session_info_update`. */
  function maybeTitle(info: SessionState): void {
    if (!promptedHere || titleAsked || info.sessionName || !core.value.settled || !allowSideTurns.value) return
    const h = handle.value
    if (h === undefined) return
    titleAsked = true
    dispatch({ type: 'titling', on: true })
    // A title is a nicety: a failure is for the log, and its report is no longer waited for.
    api.request(h, { type: 'prompt', message: '/rename' }).catch((e: unknown) => {
      dispatch({ type: 'titling', on: false })
      logError(`Couldn't ask omp for a title: ${errorText(e)}`)
    })
  }

  /** From the frame queue: refresh without holding up the frames behind this one. Not while no
   *  process runs (a frame left over from one that stopped): the next start fetches the state. */
  function refreshSoon(): void {
    if (handle.value === undefined) return
    refreshState().catch(markStale)
  }

  // ── Frames ─────────────────────────────────────────────────────────────────────────────

  /** omp sends one IPC message per frame, many per animation frame while a reply streams.
   *  Frames are queued and applied together once per animation frame (see `nextFrame`), so a
   *  run of deltas costs one `core` update and one render. */
  let queued: { raw: unknown, at: number }[] = []
  let scheduled: Promise<void> | undefined
  /** Batches are handled one at a time, in arrival order, effects included. A turn_end that
   *  is still syncing must not reset the live view after the next turn's text has started. */
  let frameChain: Promise<void> = Promise.resolve()
  /** Queue a frame; resolves once it is applied and its effects have run. */
  function enqueue(raw: unknown): Promise<void> {
    queued.push({ raw, at: Date.now() })
    scheduled ??= nextFrame().then(() => {
      scheduled = undefined
      frameChain = frameChain.then(flush).catch(markStale)
      return frameChain
    })
    return scheduled
  }

  /** Apply everything queued: each run of frames without effects is one `core` update; a frame
   *  with effects is stored, then its effects run (awaited) before the frames after it. Frames
   *  that arrive meanwhile wait for the next batch. */
  async function flush(): Promise<void> {
    const batch = queued
    queued = []
    let i = 0
    while (i < batch.length) {
      let effects: Effect[] = []
      const state = perfSpan('reduce', () => {
        let s = core.value
        while (i < batch.length && !effects.length) {
          const { raw, at } = batch[i++]!
          const frame = parseFrame(raw)
          if (frame.type === 'model_changed') invalidateContext()
          if (frame.type === 'queue_update') admission?.observe(frame)
          else if (admission && frame.type === 'message_end' && frame.message.role === 'user') admission.delivered(textOf(frame.message.content))
          const r = reduce(s, { type: 'frame', frame, at })
          s = r.state
          effects = r.effects
        }
        return s
      })
      if (state !== core.value) {
        core.value = state
        // From the update to the DOM patch it causes.
        if (perfEnabled()) void perfSpan('flush', () => nextTick())
      }
      // A sync or reload that failed leaves the turn's live text up, and the conversation marked.
      if (effects.length) await runEffects(effects).catch(markStale)
    }
  }

  async function runEffects(effects: Effect[]): Promise<void> {
    for (const eff of effects) {
      switch (eff.type) {
        case 'sync':
          await syncEntries()
          break
        case 'reload':
          await reloadEntries()
          break
        case 'refresh-state':
          refreshSoon()
          break
        case 'abort':
          void abort().catch((e: unknown) => logError(`Couldn't stop the turn a plan proposal ends: ${errorText(e)}`))
          break
        case 'bridge-reply':
          bridge.onNotify(eff.message)
          break
        case 'view':
          if (eff.open) openView('plugin-view', `${eff.plugin}/${eff.open}`)
          if (eff.data !== undefined) deliverView(eff.plugin, eff.data)
          break
        case 'full-access':
          scope.value = 'yolo'
          void api.setScope(runKey, 'yolo', planning.value).catch((e: unknown) => notify('error', errorText(e)))
          break
        case 'find-plan': {
          const plan = proposedPlanOnPath(tree.value, leafId.value)
          if (plan) dispatch({ type: 'plan-proposed', plan })
          break
        }
        case 'log':
          logError(eff.text)
          break
        case 'refresh-modes':
          refreshModes()
          break
        case 'then':
          await runEffects(dispatch(eff.event))
          if (eff.event.type === 'synced' && !streaming.value) liveAnswer.value = side.value.waiting ? side.value.anchor : undefined
          break
      }
    }
  }

  // ── Agents ─────────────────────────────────────────────────────────────────────────────

  /** What each saved agent's own file adds (see `agentFileFacts`); read when its block is shown. */
  const agentFacts = shallowRef<Record<string, AgentFileFacts>>({})
  const savedAgents = computed(() => agentsFromItems(items.value).map(a => (agentFacts.value[a.id] ? withFileFacts(a, agentFacts.value[a.id]!) : a)))
  /** Only agent frames give this a new identity, so text deltas don't reach the lists below. */
  const liveAgents = view('agents')
  /** A computed list that keeps its previous array while the members are the same objects:
   *  its readers (the sidebar, the composer, every agents block) don't re-run for a rebuild
   *  that changed nothing. */
  const stableList = <T>(get: () => T[]) => computed<T[]>((prev) => {
    const next = get()
    return prev?.length === next.length && next.every((x, i) => x === prev[i]) ? prev : next
  })
  /** Every agent this conversation started: saved ones, with what omp reports live on top. */
  const agents = stableList(() => mergeAgents(savedAgents.value, liveAgents.value))
  const agentMail = stableList(() => mergeMail(liveAgents.value.mail, ...Object.values(agentFacts.value).map(f => f.mail)))
  const activeAgents = stableList(() => agents.value.filter(isActive))
  /** The agent whose own conversation is shown in place of the session's. */
  const openAgent = ref<string>()
  /** A `!cmd` runs through omp (plans/W41-terminal.md §3.2). */
  const shellRunning = ref(false)
  /** The agent picked out in the sidebar's Agents view. */
  const agentPick = ref<string>()
  /** omp's record of the agents, as last read for the Agents view (plans/W39-agent-hub.md). */
  const roster = shallowRef<Roster>({ agents: [] })
  /** omp's magic keywords that are on (plans/W42 §3.9), read once. */
  const keywordList = shallowRef<{ word: string, description: string }[]>([])
  /** The list of messages waiting to be sent later, opened from the live line (§3.8). */
  const scheduledOpen = ref(false)
  /** The goal's or the loop's controls over the composer, opened from the live line (plans/W43). */
  const modeOpen = ref(false)

  // ── Seeing what omp is doing (plans/W44-watching.md) ───────────────────────────────────

  /** The project's services (§3.3), read when the session goes quiet and, while one runs, every
   *  half minute: one may stop between turns. */
  const services = shallowRef<Service[]>([])
  let servicesAsked: Promise<void> | undefined
  function refreshServices(): Promise<void> {
    if (handle.value === undefined || !caps.value.tools) return Promise.resolve()
    return (servicesAsked ??= bridge.call('services', {}, z.object({ services: z.array(ServiceRow).catch([]) }))
      .then((r) => { services.value = r.services }, (e: unknown) => logError(`Couldn't list the services: ${errorText(e)}`))
      .finally(() => { servicesAsked = undefined }))
  }
  watch(() => core.value.activity, a => a === 'idle' && void refreshServices())
  let servicesTimer: ReturnType<typeof setInterval> | undefined
  watch(() => services.value.some(isRunning), (on) => {
    clearInterval(servicesTimer)
    if (on) servicesTimer = setInterval(() => void refreshServices(), 30_000)
  })
  /** Tool calls hidden in this session only (§3.11); undefined follows Settings. */
  const toolsHidden = ref<boolean>()

  // ── Modes (plans/W43-modes.md) ─────────────────────────────────────────────────────────

  /** What the Advisor and Prewalk are doing, asked again after each change omp reports; one
   *  ask at a time, the newest change winning. */
  let modesAsked: Promise<void> | undefined
  let modesAgain = false
  function refreshModes(): void {
    if (handle.value === undefined || !(caps.value.advisor || caps.value.prewalk)) return
    if (modesAsked) return void (modesAgain = true)
    modesAsked = bridge.call('modes', {}, ModesReply)
      .then(m => void dispatch({ type: 'modes', modes: m as Modes }), (e: unknown) => logError(`Couldn't read the Advisor's and Prewalk's state: ${errorText(e)}`))
      .finally(() => {
        modesAsked = undefined
        if (modesAgain) {
          modesAgain = false
          refreshModes()
        }
      })
  }

  /** omp's answer to a `goal` command, which sends no `goal_updated` of its own for it. */
  async function goalOp(op: 'create' | 'pause' | 'resume' | 'drop', args: Record<string, unknown> = {}): Promise<void> {
    await ready()
    const r = await api.request(need(), { type: 'goal', op, ...args }, z.object({ goal: Goal.nullable() }))
    dispatch({ type: 'goal', goal: r.goal })
  }

  // An unsent message belongs to its session, not a particular mount of the composer.
  const draft = {
    text: ref(''),
    files: ref<string[]>([]),
    images: ref<ImageBlock[]>([]),
    pastes: shallowRef(new Map<number, Paste>()),
    pasteCount: 0,
    pasteAsk: ref<string>(),
    /** The text is going because it was sent, or was a recalled prompt: not one to offer again. */
    leaving: false,
  }
  /** A message handed to omp and not confirmed yet, saved so a stop in between can say so
   *  (plans/W77-composer-drafts-and-tray.md §3). */
  const outbox = shallowRef<{ text: string, files: string[], pastes: Map<number, Paste>, images: ImageBlock[], message: string, at: number }>()
  const drafting = computed(() => !!draft.text.value || !!draft.files.value.length || !!draft.images.value.length || !!draft.pasteAsk.value)

  const documentPanel = shallowRef<DocumentPanel>()
  const cancelDocument = (id: string) => bridge.call('files.cancel', { id }, z.object({})).catch(() => undefined)
  const takenBack = shallowRef<TakenBack[]>([])
  const queueWarning = ref('')
  const recoveredDraft = ref(false)
  watch(drafting, (on) => {
    if (!on) recoveredDraft.value = false
  }, { flush: 'sync' })

  /** The loop ompi runs for omp, which has none over RPC (§3.3, W43.D2). A round waits for a draft.
   *  shortcut: kept in this page only; a reload of the window ends the loop. */
  const loop = ref<Loop>()
  const submitting = ref(false)
  // Switching Plan on or off writes a timeline marker, not a first message.
  const setupOnly = computed(() => items.value.every((item) => {
    if (item.kind !== 'event') return false
    const entry = tree.value.byId.get(item.entryId)
    return entry?.type === 'mode_change' && !entry.data?.goal
  }))
  // An optimistic prompt isn't a conversation until omp accepts it or starts the turn.
  const atStart = computed(() => !openAgent.value && setupOnly.value && !live.value.messages.length
    && !streaming.value && (!pendingPrompt.value || submitting.value) && !(phase.value === 'starting' && target.file))
  /** How to make room in the context once the turn in progress ends (plans/W82 §4). */
  const roomNext = shallowRef<Room>()
  let loopTimer: ReturnType<typeof setTimeout> | undefined
  let loopBusy = false
  watch(() => [loop.value, core.value.activity, core.value.settled, drafting.value, core.value.dialogs.length, core.value.pendingPrompt, queue.value, controlBusy.value, admitting.value, compacting.value, roomNext.value] as const, () => {
    clearTimeout(loopTimer)
    if (controlBusy.value || admitting.value || compacting.value || roomNext.value) return
    const l = loop.value
    const q = queue.value
    if (!l || l.paused || loopBusy || core.value.activity !== 'idle' || !core.value.settled || drafting.value || core.value.dialogs.length || core.value.pendingPrompt || q?.steering.length || q?.followUp.length) return
    // As omp's terminal: a moment after the session goes quiet.
    loopTimer = setTimeout(() => void loopRound(), 800)
  })
  async function loopRound(): Promise<void> {
    const l = loop.value
    if (!l || l.paused) return
    loopBusy = true
    try {
      let next = loopStep(l, Date.now())
      if (next.do === 'check') {
        const kind = l.spec.stop.kind as 'until' | 'while'
        const r = await bridge.call('loop.check', { command: next.command }, z.object({ code: z.number(), out: z.string().catch('') }))
        next = afterCheck(kind, next.command, r.code, r.out)
      }
      // Stopped or started again while the condition ran.
      if (loop.value !== l) return
      if (next.do === 'stop') {
        loop.value = undefined
        notify(next.failed ? 'error' : 'info', next.why)
        return
      }
      if (l.spec.compact) await api.request(need(), { type: 'compact' }, undefined, { timeoutMs: COMPACT_TIMEOUT_MS })
      if (loop.value !== l || controlBusy.value) return
      loop.value = { ...l, rounds: l.rounds + 1 }
      await prompt(l.spec.prompt)
    }
    catch (e) {
      if (loop.value) loop.value = { ...loop.value, paused: true }
      notify('error', `The loop paused: ${errorText(e)}`)
    }
    finally {
      loopBusy = false
    }
  }

  /** omp keeps an agent's conversation beside the session's: `<session>/<agent id>.jsonl`. */
  function agentFile(id: string): string | undefined {
    const known = agents.value.find(a => a.id === id)?.sessionFile
    if (known) return known
    return sessionFile.value && !/[\\/]/.test(id) ? join(sessionFile.value.replace(/\.jsonl$/, ''), `${id}.jsonl`) : undefined
  }

  const AgentPage = z.object({ entries: z.array(z.unknown()), nextByte: z.number().catch(0), reset: z.boolean().catch(false) })
  /** An agent's entries from byte `fromByte` of its file. omp reads the files of agents it
   *  started itself; for one from an earlier run, ompi reads the file (the newest part, once). */
  async function agentEntries(id: string, fromByte = 0): Promise<z.infer<typeof AgentPage>> {
    if (handle.value !== undefined) {
      try {
        return await api.request(handle.value, { type: 'get_subagent_messages', subagentId: id, fromByte }, AgentPage)
      }
      catch {
        // Not an agent of this process.
      }
    }
    const file = agentFile(id)
    if (!file) throw new Error(`${id}'s conversation isn't saved.`)
    if (fromByte > 0) return { entries: [], nextByte: fromByte, reset: false }
    return { entries: (await readPage(file)).entries, nextByte: 1, reset: false }
  }

  const factsAsked = new Set<string>()
  /** Read what the files of these agents add, once each has stopped working (a live agent's
   *  frames say more, and its file is still being written). */
  function loadAgentFacts(ids: readonly string[]): void {
    for (const id of ids) {
      const live = core.value.agents.byId[id]
      if (factsAsked.has(id) || (live && isActive(live))) continue
      factsAsked.add(id)
      agentEntries(id).then((page) => {
        agentFacts.value = { ...agentFacts.value, [id]: agentFileFacts(id, page.entries) }
      }, () => undefined)
    }
  }

  /** Ask omp for agent frames, and for the agents already running (a reloaded webview finds
   *  its process mid-run). An omp without them answers with an error: agents then show from
   *  the task tool's own updates. */
  async function watchAgents(h: number): Promise<void> {
    try {
      await api.request(h, { type: 'set_subagent_subscription', level: 'progress' })
      const { subagents } = await api.request(h, { type: 'get_subagents' }, z.object({ subagents: z.array(z.record(z.string(), z.unknown())) }))
      for (const a of subagents) {
        void enqueue(a.progress
          ? { type: 'subagent_progress', payload: { progress: a.progress, sessionFile: a.sessionFile, parentToolCallId: a.parentToolCallId } }
          : { type: 'subagent_lifecycle', payload: { ...a, status: a.status === 'running' ? 'started' : a.status } })
      }
    }
    catch (e) {
      // An omp without the subagent bus says so; agents then show from the task tool's updates.
      // A failure is the same fallback, so it goes to the log only.
      if (!/Unknown command/.test(errorText(e))) logError(`Agents won't show live: ${errorText(e)}`)
    }
  }

  // ── Turns ──────────────────────────────────────────────────────────────────────────────

  /** Artifacts the user edited since the last prompt; the bridge tells omp at the next turn
   *  (plans/W14-artifacts.md §3.1). Kept here, so an edit made while no process runs counts. */
  const edited = new Set<string>()
  const artifactSaves = new Map<string, () => Promise<void>>()
  const artifactConflicts = new Set<string>()
  const pendingMoves: { from: string, to: string }[] = []
  const artifactReady = ref(false)
  let revision = 0
  watch(() => entries.value.some(e => e.type === 'message') || partial.value ? sessionFile.value : undefined, async (file) => {
    const request = ++revision
    artifactMoves.value = []
    artifactReady.value = false
    pendingMoves.length = 0
    edited.clear()
    if (!file || !api.artifactMoves) return
    try {
      const moves = await api.artifactMoves(file)
      if (request !== revision) return
      artifactMoves.value = moves
      artifactReady.value = true
      // A move made just before closing the app still belongs to the next turn.
      if (moves.length) {
        const user = entries.value.findLast(e => e.type === 'message' && e.message.role === 'user')
        const at = user ? Date.parse(user.timestamp) : 0
        for (const { from, to, at: moved } of moves) if (moved > at) pendingMoves.push({ from, to })
      }
    }
    catch (e) {
      if (request === revision) notify('error', `Couldn't read artifact moves: ${errorText(e)}`)
    }
  }, { immediate: true })

  async function organizeArtifact(action: ArtifactAction, name: string, destination?: string): Promise<void> {
    const file = sessionFile.value
    const organize = api.artifactOrganize
    if (!file || !organize) throw new Error('Save this conversation before organizing artifacts.')
    const check = () => {
      if (readOnly.value) throw new Error(readOnly.value.message)
      if (file !== sessionFile.value || phase.value !== 'idle' || !settled.value || submitting.value || shellRunning.value || dialogs.value.length || pendingPrompt.value || queue.value?.followUp.length || queue.value?.steering.length)
        throw new Error('Wait for this conversation to finish before organizing artifacts.')
    }
    await withControl(async () => {
      check()
      const affected = (n: string) => n === name || n.startsWith(`${name}/`)
      for (const [n, flush] of artifactSaves) if (affected(n)) await flush()
      if ([...artifactSaves.keys(), ...artifactConflicts].some(affected)) throw new Error('Resolve unsaved edits before moving this artifact.')
      check()
      const moves = await organize(file, action, name, destination)
      if (file !== sessionFile.value) return
      revision++
      artifactMoves.value = moves
      artifactReady.value = true
      if (action === 'move' && destination) {
        pendingMoves.push({ from: name, to: destination })
        for (const n of [...edited]) {
          if (!affected(n)) continue
          edited.delete(n)
          edited.add(relocated(n, name, destination))
        }
      }
    })
  }

  // Also covers sends outside the composer (including retry and edit-before-rewind).
  function checkMessage(text: string, direct = false) {
    checkControl()
    const route = routeSlash(text, !direct, commands.value, streaming.value || shellRunning.value)
    if (route.kind === 'refuse') throw new Error(route.reason)
    if (route.kind === 'local') throw new Error('Not sent. Run this command in the composer.')
    if (changingPlan) throw new Error('Plan mode is still changing.')
  }

  function sameRun(h: number, id?: string) {
    if (handle.value !== h || state.value?.sessionId !== id) throw new Error('The session changed. Try again.')
  }

  function checkControl() {
    if (controlBusy.value || admitting.value) throw new Error('Wait for the current session action to finish.')
  }

  async function withControl<T>(action: () => Promise<T>): Promise<T> {
    checkControl()
    controlBusy.value = true
    try {
      return await action()
    }
    finally {
      controlBusy.value = false
    }
  }

  /** Stop can overtake image preparation. An acknowledgement alone then doesn't mean admission. */
  let admission: {
    stopped?: Promise<void>
    start: () => void
    observe: (snapshot: NonNullable<typeof queue.value>) => void
    delivered: (text: string) => void
    interrupt: () => void
    returned: (rows: TakenBack[]) => boolean
    recovered?: boolean
  } | undefined
  async function admit(message: string, followUp: boolean, send: () => Promise<void>, fromComposer = false) {
    checkControl()
    const verify = (streaming.value || fromComposer) && queueSupported.value && !message.startsWith('/')
    const name = followUp ? 'followUp' : 'steering'
    const accepted = Promise.withResolvers<undefined>()
    const priorPrompt = pendingPrompt.value
    let submitted = false
    let confirmed = false
    let delivered = false
    let previous = 0
    let duplicate = false
    let cursor: string | undefined
    const h = need()
    const current: NonNullable<typeof admission> = {
      start() {
        submitted = true
        cursor = entries.value.at(-1)?.id
        const q = queue.value
        previous = q?.[name].reduce((n, text) => n + Number(text === message), 0) ?? 0
        duplicate = !!(previous || q?.[followUp ? 'steering' : 'followUp'].includes(message))
      },
      observe(snapshot) {
        if (!submitted || confirmed || current.stopped) return
        const count = snapshot[name].reduce((n, text) => n + Number(text === message), 0)
        if (count > previous) {
          confirmed = true
          accepted.resolve(undefined)
        }
        else previous = count
      },
      delivered(text) {
        // A matching older message may just have left the queue, with different pictures.
        if (!submitted || duplicate || text !== message) return
        delivered = confirmed = true
        accepted.resolve(undefined)
      },
      interrupt: () => accepted.resolve(undefined),
      returned: rows => submitted && rows.reduce((n, row) => n + Number(row.queue === name && row.text === message), 0) > previous,
    }
    admission = current
    admitting.value = true
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      let failure: unknown
      try {
        await send()
      }
      catch (e) {
        if (!verify || !submitted) throw e
        failure = e
      }
      if (verify && !confirmed && !current.stopped && !failure) {
        timer = setTimeout(current.interrupt, 10_000)
        await accepted.promise
      }
      if (verify && !confirmed && !current.stopped && handle.value === h) {
        // A turn may have ended during preparation, or the acknowledgement may have been lost.
        await Promise.all([refreshState().catch(markStale), syncEntries().catch(markStale)])
        if (queue.value) current.observe(queue.value)
        for (let i = entries.value.length - 1; i >= 0; i--) {
          const entry = entries.value[i]!
          if (entry.id === cursor) break
          if (entry.type === 'message' && entry.message.role === 'user') current.delivered(textOf(entry.message.content))
        }
      }
      if (current.stopped) {
        await current.stopped
        if (!current.recovered && !delivered) throw new Error('Stop interrupted submission. Check the conversation before sending again.')
      }
      else if (verify && !confirmed) throw failure ?? new Error('omp did not confirm this message. Check the queue and conversation before sending again.')
    }
    finally {
      clearTimeout(timer)
      if (fromComposer && verify && !delivered && pendingPrompt.value && pendingPrompt.value !== priorPrompt) dispatch({ type: 'prompted' })
      admission = undefined
      admitting.value = false
    }
  }

  /** Send a prompt; while streaming it steers the active turn. Slash commands go through here too. */
  async function prompt(message: string, images?: ImageBlock[], followUp = false, current?: () => boolean, delivery?: Delivery): Promise<void> {
    if (!message.trim() && !images?.length) return
    checkMessage(message, !images?.length)
    return admit(message, followUp, () => submit(message, images, followUp, current, delivery), !!current)
  }

  async function submit(message: string, images: ImageBlock[] | undefined, followUp: boolean, current?: () => boolean, delivery?: Delivery): Promise<void> {
    const id = state.value?.sessionId
    const h = need()
    if (artifactSaves.size) {
      await Promise.all(Array.from(artifactSaves.values(), flush => flush()))
      sameRun(h, id)
    }
    // A failed note mustn't stop the message; the edits stay for the next one.
    if ((edited.size || pendingMoves.length) && caps.value.modes) {
      const names = [...edited]
      const moves = pendingMoves.slice()
      await bridge.call('artifacts.edited', { names, moves }, z.object({}).passthrough()).then(() => {
        names.forEach(n => edited.delete(n))
        pendingMoves.splice(0, moves.length)
      }, () => undefined)
      sameRun(h, id)
    }
    if (delivery) {
      if (delivery.handle !== h || delivery.sessionId !== id || delivery.message !== message) throw new Error('The attachment destination changed.')
      await bridge.call('files.verify', { id: delivery.id }, z.object({ ok: z.literal(true) }))
      sameRun(h, id)
    }
    if (admission?.stopped) return
    if (current && !current()) throw new Error('The destination changed. Nothing was sent.')
    const busy = streaming.value || (current && (!!pendingPrompt.value || queue.value?.followUp.length || queue.value?.steering.length))
    if (delivery && busy) throw new Error('The session became busy. Attachments were not queued.')
    if (busy && followUp && images?.length && !queueSupported.value) throw new Error('Queueing pictures requires a newer omp.')
    // Only an idle prompt gets an optimistic bubble. A queue update isn't a new visible turn.
    if (!busy) dispatch({ type: 'prompted', text: delivery ? message.replace(DOCUMENT_MARKER, '') : message, images })
    const pending = !busy && pendingPrompt.value
    if (!message.startsWith('/')) promptedHere = true
    let waiting = false
    try {
      admission?.start()
      const reply = await api.request(h, {
        type: 'prompt',
        message,
        ...(images?.length ? { images } : {}),
        // omp decides at admission whether to start or queue, even before the first agent_start.
        ...(delivery ? {} : followUp ? { streamingBehavior: 'followUp' } : busy ? { streamingBehavior: 'steer' } : {}),
      })
      // Local builtins such as /reload keep acknowledge synchronously, without a prompt_result.
      waiting = !(reply && typeof reply === 'object' && 'agentInvoked' in reply && reply.agentInvoked === false)
    }
    finally {
      if (!waiting && pending && pendingPrompt.value === pending) dispatch({ type: 'prompted' })
    }
  }

  /** Send a message. A session that isn't running starts again first, as Restart does. */
  async function sendPrompt(message: string, images?: ImageBlock[], current?: () => boolean, delivery?: Delivery): Promise<void> {
    if (readOnly.value) throw new Error(readOnly.value.message)
    const first = atStart.value && !submitting.value
    if (first) submitting.value = true
    try {
      if (handle.value === undefined || startPromise) {
        // Protect the released draft from a second send or a close during cold startup.
        if (current) admitting.value = true
        try {
          if (!startPromise) await start()
          await ready()
          if (current && !current()) throw new Error('The destination changed. Nothing was sent.')
        }
        finally {
          if (current) admitting.value = false
        }
      }
      await prompt(message, images, !!current, current, delivery)
    }
    finally {
      if (first) submitting.value = false
    }
  }

  function clearDraft() {
    draft.leaving = true
    draft.text.value = ''
    draft.leaving = false
    draft.files.value = []
    draft.images.value = []
    draft.pastes.value = new Map()
  }

  /** Release the editor immediately, retaining the exact input until omp confirms receipt. */
  async function submitDraft(message: string, active: () => boolean, delivery?: Delivery) {
    checkMessage(message, !draft.images.value.length && !draft.files.value.length)
    const h = handle.value
    const id = state.value?.sessionId
    const current = () => active() && !openAgent.value && (h === undefined || h === handle.value) && (!id || id === state.value?.sessionId)
    if (!current()) throw new Error('The destination changed. Nothing was sent.')
    if (!streaming.value && pendingPrompt.value?.text.startsWith('/')) throw new Error('Wait for the command to finish.')
    const unconfirmed = { text: draft.text.value, files: draft.files.value, pastes: draft.pastes.value }
    const images = draft.images.value
    const handed = { ...unconfirmed, images, message, at: Date.now() }
    clearDraft()
    outbox.value = handed
    try {
      await sendPrompt(message, images, current, delivery)
    }
    catch (e) {
      if (delivery) void cancelDocument(delivery.id)
      const item: TakenBack = { text: delivery ? unconfirmed.text || unconfirmed.files.join(', ') : message, images, queue: 'followUp', unconfirmed }
      takenBack.value = [...takenBack.value, item]
      const restored = !drafting.value && !openAgent.value && useRecovered(item, 'edit')
      const warning = `${errorText(e)} ${restored ? 'Draft restored.' : 'Draft saved under Taken back.'} Check before resending.`
      queueWarning.value = queueWarning.value ? `${queueWarning.value} ${warning}` : warning
    }
    finally {
      if (outbox.value === handed) outbox.value = undefined
    }
  }

  /** Send `/share` and wait for omp's answer (plans/W50-sessions.md §3.2). Not through
   *  `prompt`: the command a button sends isn't the user's message. A failure throws in omp's words. */
  async function share(timeoutMs = 120_000): Promise<string> {
    const from = reports.value.length
    dispatch({ type: 'sharing', on: true })
    await api.request(need(), { type: 'prompt', message: '/share' }).catch((e: unknown) => {
      dispatch({ type: 'sharing', on: false })
      throw e
    })
    // omp may answer before its reply to the request arrives.
    const got = reports.value.length > from
      ? reports.value[from]!
      : await new Promise<string>((resolve, reject) => {
          const stop = watch(() => reports.value.length, (n) => {
            if (n <= from) return
            clearTimeout(timer)
            stop()
            resolve(reports.value[from]!)
          })
          const timer = setTimeout(() => {
            stop()
            dispatch({ type: 'sharing', on: false })
            reject(new Error('omp didn\'t answer in time.'))
          }, timeoutMs)
        })
    if (got.startsWith('Failed')) throw new Error(got.replace(/^Failed to share session: /, ''))
    return got
  }

  /** Stop the turn, or the `!cmd` running instead of one. */
  async function abort(): Promise<void> {
    // Stopping a turn pauses the loop, as Escape does in omp's terminal (§3.3).
    if (loop.value && !loop.value.paused) loop.value = { ...loop.value, paused: true }
    await api.request(need(), { type: shellRunning.value ? 'abort_bash' : 'abort' })
  }

  function useRecovered(item: TakenBack, action: 'edit' | 'append' | 'discard') {
    if (!takenBack.value.includes(item)) return
    if (action !== 'discard') {
      if (openAgent.value || (drafting.value && action !== 'append')) return
      const source = item.unconfirmed
      const text = source && action === 'edit' ? source.text : recoveredText(source ? { ...item, text: source.text } : item, draft.images.value.length)
      draft.text.value = draft.text.value ? `${draft.text.value}\n\n${text}` : text
      if (item.images?.length) draft.images.value = [...draft.images.value, ...item.images]
      if (source?.files.length) draft.files.value = [...new Set([...draft.files.value, ...source.files])]
      if (source?.pastes.size) draft.pastes.value = new Map([...draft.pastes.value, ...source.pastes])
      recoveredDraft.value = true
    }
    takenBack.value = takenBack.value.filter(row => row !== item)
    return true
  }

  function recover(rows: TakenBack[], complete: boolean, editing = false) {
    if (!rows.length) return
    takenBack.value = [...takenBack.value, ...rows]
    if (complete && visible && (!admitting.value || admission?.recovered) && (editing || takenBack.value.length === 1)) return useRecovered(rows[0]!, 'edit')
  }

  // Only a snapshot changes the chips. A successful withdrawal must survive even a failed refresh.
  async function queueAction<T>(run: (h: number) => Promise<T>, interrupt = false) {
    if (controlBusy.value || (!interrupt && admitting.value)) throw new Error('Another session action is in progress.')
    const h = need()
    controlBusy.value = true
    try {
      return await run(h)
    }
    catch (e) {
      queueWarning.value = `Couldn't confirm the queue change. Check the conversation before trying again. ${errorText(e)}`
      throw e
    }
    finally {
      if (handle.value === h) await refreshState().catch(markStale)
      controlBusy.value = false
    }
  }

  function changeQueued(row: Queued, action: 'edit' | 'remove' | 'promote') {
    const { text: message, queue: name } = row
    if (row.duplicate || row.snapshot !== queue.value) {
      queueWarning.value = 'The queue changed. Choose the first matching message still waiting.'
      return
    }
    return queueAction(async (h) => {
      if (action === 'promote') {
        if (name !== 'followUp' || !queueSupported.value) throw new Error('Steering a follow-up requires a newer omp.')
        const r = await api.request(h, { type: 'promote_queued_message', message }, z.object({ promoted: z.boolean() }))
        if (!r.promoted) queueWarning.value = 'That follow-up is no longer pending. Nothing was sent again.'
        return
      }
      const r = await api.request(h, { type: 'remove_queued_message', message, queue: name }, Withdrawn)
      if (!r.removed) queueWarning.value = 'That message is no longer pending. It may already have been delivered.'
      else if (action === 'edit') {
        if (r.imagesDropped) queueWarning.value = 'omp returned the text but the pictures were too large. Reattach them before sending.'
        return recover([{ text: message, queue: name, images: r.images }], !r.imagesDropped, true)
      }
    })
  }

  function stopAndRecover() {
    if (shellRunning.value || compacting.value || retry.value || !queueSupported.value) return abort()
    if (loop.value && !loop.value.paused) loop.value = { ...loop.value, paused: true }
    const pending = admission
    const stopped = queueAction(async (h) => {
      const result = await api.request(h, { type: 'abort_and_restore_queue' }, Restored)
      const rows: TakenBack[] = []
      for (const name of ['steering', 'followUp'] as const) {
        for (const item of result[name]) rows.push({ ...item, queue: name })
      }
      if (pending) pending.recovered = !result.truncated && !result.imagesDropped && pending.returned(rows)
      if (result.truncated || result.imagesDropped) {
        queueWarning.value = [result.truncated && 'Only part of the queue fit. Later messages were lost.', result.imagesDropped && 'Pictures were too large to return. Reattach them before sending.'].filter(Boolean).join(' ')
      }
      recover(rows, !result.truncated && !result.imagesDropped)
    }, true)
    if (pending) {
      pending.stopped = stopped
      pending.interrupt()
    }
    return stopped
  }

  function deliverQueue() {
    return queueAction(async (h) => {
      if (!queueSupported.value || !streaming.value || shellRunning.value || compacting.value || retry.value) throw new Error('The model turn is no longer running.')
      const r = await api.request(h, { type: 'abort_and_deliver_queue' }, z.object({ aborted: z.boolean() }))
      if (!r.aborted) queueWarning.value = 'There was no running turn with waiting input. Nothing was sent again.'
    })
  }

  /** Abort a running turn and wait for it to end: omp refuses to move in the tree while busy. */
  async function stopTurn(timeoutMs = 10_000): Promise<void> {
    if (!streaming.value) return
    await abort()
    const deadline = Date.now() + timeoutMs
    while (streaming.value) {
      if (Date.now() > deadline) throw new Error('The turn didn\'t stop in time.')
      await new Promise(r => setTimeout(r, 25))
    }
  }

  // ── Plan mode ──────────────────────────────────────────────────────────────────────────

  function applyPlanState(p: { enabled: boolean, planFilePath?: string }): void {
    dispatch({ type: 'plan', enabled: p.enabled, planFilePath: p.planFilePath })
  }

  let changingPlan = false
  async function setPlanning(on: boolean, path?: string): Promise<void> {
    if (changingPlan) throw new Error('Plan mode is still changing.')
    if (on === planning.value && phase.value !== 'starting' && !path) return
    const h = need()
    const id = state.value?.sessionId
    changingPlan = true
    try {
      // omp only guards write/edit. Clamp executable tools before entering; release after exit.
      if (on) {
        await api.setScope(runKey, scope.value, true)
        sameRun(h, id)
        try {
          const r = await bridge.call('plan.enter', path ? { planFilePath: path } : {}, PlanReply)
          sameRun(h, id)
          if (!r.plan.enabled) throw new Error('omp did not enter plan mode.')
          applyPlanState(r.plan)
        }
        catch (error) {
          sameRun(h, id)
          // Enter may have failed after enabling Plan. Confirm exit before releasing the guard.
          const back = await bridge.call('plan.exit', {}, PlanReply)
          sameRun(h, id)
          await api.setScope(runKey, scope.value, back.plan.enabled)
          throw error
        }
      }
      else {
        const r = await bridge.call('plan.exit', {}, PlanReply)
        sameRun(h, id)
        if (r.plan.enabled) throw new Error('omp did not leave plan mode.')
        try {
          await api.setScope(runKey, scope.value, false)
        }
        catch (error) {
          sameRun(h, id)
          // The overlay is still clamped; don't let a retry send a task outside Plan.
          applyPlanState(r.plan)
          const back = await bridge.call('plan.enter', {}, PlanReply)
          sameRun(h, id)
          applyPlanState(back.plan)
          throw error
        }
        sameRun(h, id)
        applyPlanState(r.plan)
      }
      await syncEntries()
    }
    finally {
      changingPlan = false
    }
  }

  async function readPendingPlan(): Promise<string> {
    const p = pendingPlan.value
    const slug = p && planSlug(p.planFilePath)
    if (!slug || !sessionFile.value) throw new Error('No plan is waiting for review.')
    return api.readPlan(sessionFile.value, slug)
  }

  /** `tier`: the model to carry it out with (plans/W43 §3.6), switched to just before the
   *  message that starts it, as omp's terminal does after leaving plan mode. */
  async function preparePlan(mode: ApproveMode, tier?: { provider: string, id: string, thinkingLevel?: string }): Promise<string | undefined> {
    const p = pendingPlan.value
    if (!p) return
    const planText = await readPendingPlan()
    await bridge.call('plan.approve', { planFilePath: p.planFilePath }, PlanReply)
    // Until the session has moved on, a failure puts everything back: plan mode on, the
    // overlay clamped, the review still open, so the user can try again.
    try {
      await api.setScope(runKey, scope.value, false)
      if (mode === 'new') {
        notCancelled(await api.request(need(), { type: 'new_session' }, Switched), 'Starting a new session')
        invalidateContext()
        todoEditor.branchChanged()
      }
      if (mode === 'compact') {
        const title = p.title ?? 'the plan'
        await api.request(need(), { type: 'compact', customInstructions: `Keep what's needed to implement the approved plan "${title}".` }, undefined, { timeoutMs: COMPACT_TIMEOUT_MS })
      }
    }
    catch (e) {
      // omp left plan mode when it approved: back into it, or, if that fails too, plan mode is
      // shown off as it is, and the overlay unclamped to match (plans/W26 §3.6).
      const back = await bridge.call('plan.enter', { planFilePath: p.planFilePath }, PlanReply).then(r => r.plan.enabled, (r: unknown) => {
        logError(`Couldn't put plan mode back after a failed approval: ${errorText(r)}`)
        return false
      })
      if (!back) applyPlanState({ enabled: false })
      await api.setScope(runKey, scope.value, back).catch((r: unknown) => logError(`Couldn't set the overlay after a failed approval: ${errorText(r)}`))
      throw back ? e : new Error(`${errorText(e)} Plan mode couldn't be put back, so it is off.`)
    }
    applyPlanState({ enabled: false })
    const carry = async () => {
      const now = state.value
      if (tier && (tier.provider !== now?.model?.provider || tier.id !== now.model.id)) await changeModel(tier.provider, tier.id)
      if (tier?.thinkingLevel && tier.thinkingLevel !== now?.thinkingLevel) await api.request(need(), { type: 'set_thinking_level', level: tier.thinkingLevel })
      if (tier) await refreshState()
    }
    if (mode === 'new') {
      await api.refreshFile(need())
      // The state names the new file, which the history is read from.
      await refreshState()
      await reloadEntries()
      await carry()
      return `Implement this approved plan:\n\n${planText}`
    }
    await syncEntries()
    await carry()
    return 'Implement the approved plan.'
  }

  // ── Modes ──────────────────────────────────────────────────────────────────────────────

  /** Switch mode: plan mode on or off, the instructions to the bridge, then the mode's model
   *  and thinking level. Applied in that order so a failure leaves the earlier steps done and
   *  the reported error names the step that failed. */
  async function setMode(next: Mode): Promise<void> {
    if (next.plan !== planning.value) await setPlanning(next.plan)
    if (caps.value.modes) await bridge.call('mode.set', await modeArgs(next), ModeReply)
    else if (next.instructions) throw new Error('Custom modes need a newer omp: its extension API has no system-prompt hook.')
    mode.value = next
    if (next.model) {
      const at = next.model.indexOf('/')
      await changeModel(next.model.slice(0, at), next.model.slice(at + 1))
    }
    if (next.thinking) await api.request(need(), { type: 'set_thinking_level', level: next.thinking })
    if (next.model || next.thinking) await refreshState()
  }

  /** What the bridge is given for a mode: a custom one's instructions, or Creator Mode's folder. */
  async function modeArgs(m: Mode): Promise<Record<string, unknown>> {
    if (!m.creator) return { name: m.name, instructions: m.instructions ?? '' }
    if (!caps.value.creator) throw new Error('Creator Mode needs a newer omp: its extension API lacks what the mode uses.')
    return { name: m.name, creator: await host.madeRoot() }
  }

  // ── Creator Mode (plans/W24-creator-mode.md §3.3–3.4) ─────────────────────────────────────

  /** A plugin the user turned on here, to load once the turn ends. */
  let pluginToLoad: string | undefined
  /** The plugin loading now: the session starts again (a live line by the composer). */
  const loadingPlugin = ref<string>()
  /** Load the plugin `name` the user just turned on into this session: when the turn ends the
   *  process starts again, and omp is told whether it loaded, with a turn to try it (W24.D4–D5). */
  function loadPlugin(name: string): void {
    pluginToLoad = name
    if (!streaming.value) void loadNow()
  }
  watch(streaming, (on) => {
    if (!on && pluginToLoad) void loadNow()
  })
  async function loadNow(): Promise<void> {
    const name = pluginToLoad
    pluginToLoad = undefined
    if (!name || loadingPlugin.value) return
    loadingPlugin.value = name
    try {
      if (handle.value !== undefined) await api.close(handle.value)
      handle.value = undefined
      dispatch({ type: 'exited' })
      await start()
      // ponytail: omp reports a load failure on stderr, which the host reads apart from the
      // frames; a moment lets it arrive.
      await new Promise(r => setTimeout(r, 300))
      const errors = core.value.pluginErrors.filter(e => e.replaceAll('\\', '/').includes(`/${name}/`))
      await bridge.call('creator.loaded', { name, errors }, z.object({}))
    }
    catch (e) {
      notify('error', `Couldn't load ${name}: ${errorText(e)}`)
    }
    finally {
      loadingPlugin.value = undefined
    }
  }

  /** Who hears what each plugin's extension sends its views, by plugin. */
  const viewListeners = new Map<string, Set<(data: unknown) => void>>()
  /** What came for a plugin whose view isn't open yet (an extension that opens it and sends at
   *  once): its view gets it when it starts listening. */
  const viewBacklog = new Map<string, unknown[]>()
  function deliverView(plugin: string, data: unknown): void {
    const fs = viewListeners.get(plugin)
    if (fs?.size) for (const f of fs) f(data)
    // ponytail: the newest 20 per plugin; a view that never opens keeps them until the tab closes.
    else viewBacklog.set(plugin, [...(viewBacklog.get(plugin) ?? []), data].slice(-20))
  }
  /** A view's `ompi.call(name, data)`, answered by its plugin's extension. */
  async function viewCall(plugin: string, name: string, data: unknown): Promise<unknown> {
    await ready()
    return (await bridge.call('view.call', { plugin, name, data }, z.object({ data: z.unknown() }))).data
  }

  // ── Branches ───────────────────────────────────────────────────────────────────────────

  /** Move the session's current position within this file (omp `navigateTree`).
   *  Targeting a user message rewinds to just before it, ready for a resend; any other entry
   *  lands on the newest point of its subtree. */
  async function goto(entryId: string, summary?: { instructions?: string }): Promise<Navigated> {
    return withControl(async () => {
      const r = await api.request(
        need(),
        { type: 'navigate_tree', entryId, ...(summary ? { summarize: true, ...(summary.instructions ? { customInstructions: summary.instructions } : {}) } : {}) },
        Navigated,
        summary ? { timeoutMs: COMPACT_TIMEOUT_MS } : undefined,
      )
      if (!r.cancelled) todoEditor.branchChanged()
      await reloadEntries()
      await refreshState()
      return r
    })
  }

  // ── The project (plans/W56-projects.md) ─────────────────────────────────────────────────

  const projectRevision = ref(0)
  /** Give the bridge the project now: the session gains and loses folders to match, and the words
   *  join omp's prompt. */
  async function sendProject(reload = true): Promise<void> {
    const p = target.project?.()
    if (!p || handle.value === undefined || !caps.value.modes) return
    const r = await bridge.call('project.set', p, ProjectReply)
    if (gitFolder.value && !p.folders.some(f => f.path === gitFolder.value)) await setGitFolder(undefined)
    if (r.added.length || r.removed.length) projectRevision.value++
    // The bridge's message is in the file now; a turn going on brings it in when it ends.
    if (reload && !streaming.value && (r.added.length || r.removed.length)) await reloadEntries()
  }
  /** Another of the project's folders the Git view shows; none for the session's own. */
  const gitFolder = ref<string | undefined>(target.gitFolder)
  async function setGitFolder(path: string | undefined): Promise<void> {
    if (gitAction.value) throw new Error('Wait for the Git operation to finish before changing folders.')
    await bridge.call('git.folder', { path: path ?? null }, GitFolderReply)
    gitFolder.value = target.gitFolder = path
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────────────────

  /** Start (or join the start in progress). */
  function start(): Promise<void> {
    startPromise ??= runStart().finally(() => {
      startPromise = undefined
    })
    return startPromise
  }

  async function runStart(): Promise<void> {
    contextCurrent.value = undefined
    dispatch({ type: 'starting' })
    liveAnswer.value = undefined
    stale.value = undefined
    titleAsked = false
    const file = sessionFile.value
    let h: number | undefined
    try {
      startStage.value = 'process'
      const opening = perfSpan('start:open', () => api.open({
        cwd: target.cwd,
        resume: file,
        sessionId: file && state.value?.sessionFile === file ? state.value.sessionId : file === target.file ? target.sessionId : undefined,
        provisional: provisional.value,
        openForChat: openingForChat,
        model: modelOverride ?? (file ? undefined : target.model),
        apiKey: target.apiKey,
        extraDirs: target.project?.()?.folders.slice(1).map(f => f.path),
        workspaceId: target.workspaceId,
        rules: target.rules,
        runKey,
        scope: scope.value,
        planning: false,
      }))
      // A resumed session's newest page needs only its file: it shows while omp starts.
      const history = loadHistory(() => opening.then(o => o.handle))
      history.catch(() => undefined)
      const opened = await opening
      readOnly.value = undefined
      ompVersion.value = opened.ompVersion
      supportsBashExcludeFromContext = opened.supportsBashExcludeFromContext === true
      const own = opened.handle
      h = own
      handle.value = own
      await perfSpan('start:ready', async () => {
        // A reloaded webview finds its process still running: take the scope it runs with.
        if (opened.reattached) scope.value = opened.scope
        await api.attach(own, (raw) => {
          if (handle.value === own) void enqueue(raw)
        })
        if (!shownToHost()) await api.setVisible(own, false)
        startStage.value = 'session'
        // None of these needs another's answer, so they share the round trips. The bridge
        // answers `/ompi` prompts; without it omp would send them to the model as the user's
        // message (plans/W26-error-handling.md §6.2), so it is looked for first.
        const [[commands, hello], status] = await Promise.all([
          api.request(own, { type: 'get_available_commands' }, z.object({ commands: z.array(SlashCommand) })).then(async (c) => {
            if (!c.commands.some(x => x.name === 'ompi')) throw new Error(bridgeMissing())
            return [c, await bridge.call('hello', {}, Hello)] as const
          }),
          api.status(own),
          history.then(() => {
            startStage.value = 'tools'
          }),
          refreshState(),
          watchAgents(own),
        ])
        caps.value = { ...hello.capabilities, goto: true, label: true }
        dispatch({ type: 'computer', on: hello.computer })
        refreshModes()
        dispatch({ type: 'commands', commands: commands.commands })
        // Jobs running before a reload keep running; their pushes only say what changed.
        if (caps.value.jobs) {
          const now = jobsOf(await bridge.call('jobs', {}, Jobs))
          if (now) dispatch({ type: 'jobs', jobs: now })
        }
        // Restore plan mode from the session's own history; this also picks up plans started in the TUI.
        const onPath = planModeOnPath(tree.value, leafId.value)
        if (caps.value.plan && onPath.enabled && !hello.plan.enabled) await setPlanning(true, onPath.planFilePath)
        else applyPlanState(hello.plan)
        // Older pages may still be loading: when the loaded part has no mode change, look again
        // once the rest is in.
        const walk = walking
        if (caps.value.plan && walk && !path.value.some(e => e.type === 'mode_change')) {
          void walk.then(() => {
            const later = planModeOnPath(tree.value, leafId.value)
            return later.enabled && !planning.value ? setPlanning(true, later.planFilePath) : undefined
          }).catch((e: unknown) => notify('error', errorText(e)))
        }
        // The overlay must match plan mode: planning clamps Full access and gates executable tools.
        if (opened.planning !== planning.value) await api.setScope(runKey, scope.value, planning.value)
        // The bridge forgets the mode with its process: give it the instructions again.
        if (caps.value.modes && (mode.value.instructions || mode.value.creator)) await bridge.call('mode.set', { ...(await modeArgs(mode.value)), restore: true }, ModeReply)
        // The bridge tells omp about artifacts unless told not to; it forgets that with its process.
        if (caps.value.modes && target.artifacts?.() === false) await bridge.call('artifacts.set', { on: false }, ArtifactsReply)
        // The project's folders and words, and the folder the Git view shows: the bridge forgets both.
        if (caps.value.modes && target.project?.()) await sendProject(false)
        // Always: a process that outlived a reload may still hold another (plans/W66 §6).
        if (caps.value.git) await bridge.call('git.folder', { path: gitFolder.value ?? null }, GitFolderReply)
        // A name given before the first message lives only in omp's memory until the session's
        // file is written: a process that restarts before then gets it again.
        if (nameBeforeFirst && !items.value.length && state.value?.sessionName !== nameBeforeFirst) {
          await api.request(own, { type: 'set_session_name', name: nameBeforeFirst })
          await refreshState()
        }
        // Reattached mid-turn shows the turn; frames during start win over this (see the reducer).
        dispatch({ type: 'started', activity: status?.phase === 'streaming' ? 'streaming' : 'idle' })
      })
      // The session now records the model it runs with; later restarts use that.
      modelOverride = undefined
    }
    catch (e) {
      // Leave nothing half-open: Restart must be able to start again from scratch.
      if (h !== undefined) {
        handle.value = undefined
        await api.close(h).catch(() => undefined)
      }
      readOnly.value = e instanceof OwnershipError ? e.block : undefined
      dispatch({ type: 'failed', message: errorText(e) })
    }
  }

  /** Why a start found no bridge: its load error, when omp reported one. */
  function bridgeMissing(): string {
    const why = core.value.pluginErrors.filter(e => e.includes('ompi-bridge'))
    return `ompi's extension didn't load into omp, so ompi can't work with this session.${why.length ? `\n\n${why.join('\n')}` : ''}`
  }

  /** What the user does while the session starts waits for it, and fails with its error. */
  async function ready(): Promise<void> {
    if (readOnly.value) throw new Error(readOnly.value.message)
    if (!startPromise) return
    await startPromise
    if (handle.value === undefined) throw new Error(exit.value ?? 'This session isn\'t running.')
  }
  const afterStart = <A extends unknown[], R>(fn: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
    await ready()
    return fn(...args)
  }

  const todoEditor = createTodoEditor({
    controlBusy,
    idle: () => handle.value !== undefined && phase.value === 'idle' && settled.value && !pendingPrompt.value
      && !submitting.value && !admitting.value && !shellRunning.value && !compacting.value && !retry.value
      && !dialogs.value.length && !pendingPlan.value && !changingPlan,
    sessionId: () => handle.value === undefined ? undefined : state.value?.sessionId,
    request: command => api.request(need(), command),
    syncEntries,
    // Clear context keeps the branch's list, including metadata omitted by get_state.
    path: () => activePath(tree.value, leafId.value),
    leafId: () => leafId.value,
    apply(phases) {
      const info = core.value.info
      core.value = { ...core.value, todos: phases, info: info && { ...info, todoPhases: phases } }
    },
  })
  /** What closing the session loses; its draft is saved. */
  const unsavedWork = computed(() => !!takenBack.value.length || !!todoEditor.draft.value || (atStart.value && todos.value.length > 0))
  const hasControlDrafts = computed(() => unsavedWork.value || recoveredDraft.value)
  watch(keepRunning, (keep) => {
    if (!visible && handle.value !== undefined) void api.setVisible(handle.value, keep).catch(() => undefined)
  })

  const context = createContextActions({
    api, handle, core, leafId, loop, controlBusy, syncEntries,
    working: () => admitting.value || submitting.value || shellRunning.value || changingPlan || loopBusy,
    async afterClear() {
      todoEditor.branchChanged()
      invalidateContext()
      dispatch({ type: 'context-cleared' })
      openAgent.value = agentPick.value = undefined
      await Promise.all([
        syncEntries(), refreshState(),
        caps.value.jobs && bridge.call('jobs', {}, Jobs).then((raw) => {
          const jobs = jobsOf(raw)
          if (jobs) dispatch({ type: 'jobs', jobs })
        }),
      ]).catch((e: unknown) => {
        markStale(e)
        throw e
      })
      if (path.value[0]?.type !== 'reset_boundary') {
        const e = new Error('omp did not return the new context boundary.')
        markStale(e)
        throw e
      }
    },
  })

  // A background job keeps omp from settling, and may run for long: it doesn't stand in the way.
  const roomFree = computed(() => handle.value !== undefined && context.idle.value && (settled.value || jobs.value.running.length > 0)
    && !queue.value?.steering.length && !queue.value?.followUp.length && !controlBusy.value && !admitting.value && !submitting.value && !shellRunning.value)
  async function roomNow(room: Room): Promise<void> {
    try {
      await api.request(need(), roomCommand(room), undefined, { timeoutMs: COMPACT_TIMEOUT_MS })
    }
    catch (e) {
      const text = errorText(e)
      const nothing = nothingToDo(text)
      if (nothing) return notify('info', nothing)
      // The user's own Stop.
      if (!/cancelled|aborted/i.test(text)) throw e
    }
  }
  /** Make room in the context now, or once the turn in progress ends: omp would cut it off. */
  async function makeRoom(room: Room): Promise<void> {
    need()
    if (roomFree.value) return roomNow(room)
    roomNext.value = room
  }
  watch(() => roomFree.value ? roomNext.value : undefined, (room) => {
    if (!room) return
    roomNext.value = undefined
    void roomNow(room).catch((e: unknown) => notify('error', `Couldn't make room: ${errorText(e)}`))
  })
  // Another process has another context; and omp compacting by itself has made the room.
  watch(handle, () => (roomNext.value = undefined))
  watch(compacting, (on) => {
    if (on && roomNext.value?.how === 'summary') roomNext.value = undefined
  })

  return {
    target,
    handle,
    makeRoom,
    roomFree,
    roomNext,
    readOnly,
    reviewRecovery,
    provisional,
    checkAgain: start,
    async openForChat() {
      if (!readOnly.value || startPromise) return
      openingForChat = true
      try {
        await start()
      }
      finally {
        openingForChat = false
      }
    },
    phase,
    startStage,
    stale,
    /** Try again after the conversation couldn't be brought up to date. */
    async refresh(): Promise<void> {
      await reloadEntries()
      await refreshState()
    },
    exit,
    sessionFile,
    state,
    entries,
    tree,
    leafId,
    partial,
    items,
    entryLabels,
    versions,
    /** The versions at each prompt of the conversation shown, by its entry id. */
    versionsAt: computed(() => versionsAt(path.value, versions.value)),
    changes,
    turnChanges,
    browser,
    /** omp's suggestion and recap standing since the conversation's last message (plans/W35). */
    side,
    allowSideTurns,
    live,
    streaming,
    status,
    settled,
    dialogs,
    statusChips,
    widgets,
    todos,
    todoEditor,
    context,
    figures,
    jobs,
    jobLines,
    notices,
    commandOutput,
    share,
    commands,
    caps,
    planning,
    /** Computer use is on for this session (plans/W36 §3.1). */
    computer: view('computer'),
    planFilePath,
    pendingPlan,
    pendingPrompt,
    retry,
    compacting,
    scope,

    start,
    /** The model omp could not restore when resuming this session, if that is why it exited. */
    unrestoredModel: computed(() => /Could not restore model (\S+)/.exec(exit.value ?? '')?.[1]),
    /** Resume with `model` (`provider/id`) instead of the session's own, which omp can't restore. */
    async resumeWith(model: string): Promise<void> {
      modelOverride = model
      if (handle.value !== undefined) await api.close(handle.value).catch(() => undefined)
      handle.value = undefined
      await start()
      // `--model` alone is not written to the session file: record it, or the next restart
      // (after the idle reaper, say) fails on the old model again.
      const at = model.indexOf('/')
      if (handle.value !== undefined && at > 0) {
        await changeModel(model.slice(0, at), model.slice(at + 1))
        await refreshState()
      }
    },
    /** Set the session's name; omp saves it in the session file (written with the first
     *  message, so a name given before then is kept here too). */
    async rename(name: string): Promise<void> {
      await ready()
      await api.request(need(), { type: 'set_session_name', name })
      nameBeforeFirst = items.value.length ? undefined : name
      titleAsked = true
      await refreshState()
    },
    loadPlugin,
    loadingPlugin,
    pluginErrors: view('pluginErrors'),
    viewCall,
    /** Hear what `plugin`'s extension sends its view, starting with what came before; returns the
     *  function that stops it. */
    onViewMessage(plugin: string, f: (data: unknown) => void): () => void {
      const fs = viewListeners.get(plugin) ?? new Set()
      viewListeners.set(plugin, fs.add(f))
      for (const d of viewBacklog.get(plugin) ?? []) f(d)
      viewBacklog.delete(plugin)
      return () => fs.delete(f)
    },
    /** Start the process unless it's running or starting. Resumes a session the idle reaper stopped. */
    ensureRunning(): Promise<void> {
      if (readOnly.value) return Promise.resolve()
      return startPromise ?? (handle.value !== undefined ? Promise.resolve() : start())
    },
    /** Shown or hidden in the UI. Hidden idle sessions are stopped after a while, then resumed. */
    async setVisible(v: boolean): Promise<void> {
      visible = v
      if (handle.value !== undefined) await api.setVisible(handle.value, shownToHost())
    },
    async stop(): Promise<void> {
      if (handle.value !== undefined) await api.close(handle.value)
      handle.value = undefined
      dispatch({ type: 'exited' })
    },
    onStatus(s: HostStatus): void {
      if (s.handle !== handle.value) return
      if (s.sessionFile) sessionFile.value = s.sessionFile
      if (s.phase === 'exited') {
        // The process is gone either way; a reaped session restarts on the next ensureRunning().
        handle.value = undefined
        dispatch({ type: 'exited', exit: s.exit === 'stopped while idle' ? undefined : (s.exit ?? undefined) })
      }
    },
    prompt: (message: string, images?: ImageBlock[]) => sendPrompt(message, images),
    documentPanel,
    cancelDocument,
    /** A bounded, read-only look at a file or folder (plans/W77 §5). */
    peekFile: afterStart(async (path: string) => (await bridge.call('files.peek', { path }, z.object({ peek: Peek }))).peek),
    /** A few lines of a file, and which names are files or commits (plans/W79 §3, §4). */
    lookFile: afterStart(async (path: string, line?: number) => (await bridge.call('files.look', { path, line }, z.object({ look: FileLook }))).look),
    whichFiles: afterStart((paths: string[], commits: string[]) => bridge.call('files.which', { paths, commits }, z.object({ files: z.array(z.boolean()), commits: z.array(z.string().nullable()) }))),
    inspectDocuments: afterStart((id: string, paths: string[], limit: number) =>
      bridge.call('files.inspect', { id, paths, limit }, Inspection, 120_000)),
    prepareDocuments: afterStart((id: string, inspection: string, mode: string, tokens: number, confirmed: boolean) =>
      bridge.call('files.prepare', { id, inspection, mode, tokens, confirmed }, z.object({ marker: z.literal(`[ompi-document:${id}]`) }), 120_000)),
    async continueDocument(key: string, start: number, active: () => boolean) {
      checkControl()
      if (streaming.value || pendingPrompt.value || !active()) throw new Error('Wait for the current turn to finish.')
      const h = need()
      const sessionId = state.value!.sessionId
      const id = crypto.randomUUID()
      const { marker } = await bridge.call('files.continue', { id, key, start }, z.object({ marker: z.literal(`[ompi-document:${id}]`) }))
      const message = `Continue reading the attached document from the next range.\n\n${marker}`
      try {
        await prompt(message, undefined, false, active, { id, sessionId, handle: h, message })
      }
      catch (e) {
        void cancelDocument(id)
        throw e
      }
    },
    submitDraft,
    clearDraft,
    async followUp(message: string, images?: ImageBlock[]): Promise<void> {
      await ready()
      checkMessage(message)
      if (images?.length) {
        if (!queueSupported.value) throw new Error('Queueing pictures requires a newer omp.')
        return prompt(message, images, true)
      }
      await admit(message, true, async () => {
        admission?.start()
        await api.request(need(), { type: 'follow_up', message })
      })
    },
    /** A `!cmd` through omp's `bash` (plans/W41-terminal.md §3.2): it shows as sent at once, and
     *  as omp saved it, with its output, once done. `exclude` keeps it out of the model's context. */
    async shell(command: string, exclude: boolean): Promise<void> {
      checkControl()
      if (readOnly.value) throw new Error(readOnly.value.message)
      if (handle.value === undefined && !startPromise) await start()
      await ready()
      checkControl()
      if (exclude && !supportsBashExcludeFromContext) throw new Error('This omp didn’t confirm it can keep !! commands out of the model’s context. Nothing was run or sent.')
      dispatch({ type: 'prompted', text: `${exclude ? '!!' : '!'}${command}` })
      shellRunning.value = true
      try {
        await api.request(need(), { type: 'bash', command, excludeFromContext: exclude }, undefined, { timeoutMs: SHELL_TIMEOUT_MS })
      }
      finally {
        shellRunning.value = false
        dispatch({ type: 'prompted' })
        await reloadEntries()
      }
    },
    shellRunning: computed(() => shellRunning.value),
    abort: afterStart(abort),
    /** Answer an open dialog; build `answer` with utils/omp/requests. */
    async answer(dialog: Dialog, response: Answer): Promise<void> {
      // A replay can arrive during startup. Waiting for startup here can deadlock on
      // the command that raised the dialog. A cancelled card cannot answer its successor.
      if (!dialogs.value.includes(dialog)) throw new Error('This request is no longer waiting for an answer.')
      await api.send(need(), { type: 'extension_ui_response', id: dialog.id, ...response })
      if (dialogs.value.includes(dialog)) dispatch({ type: 'answered', dialogId: dialog.id })
    },
    async setScope(next: Scope): Promise<void> {
      if (changingPlan) throw new Error('Plan mode is still changing.')
      scope.value = next
      await api.setScope(runKey, next, planning.value)
    },
    /** Use the browser without asking while this process runs. */
    allowBrowser: async (): Promise<void> => void await api.allowBrowser?.(runKey),
    setPlanning: afterStart(setPlanning),
    /** Pending editors flush before their tab closes. A failed save keeps the tab open. */
    artifactSaves,
    artifactMoves,
    artifactReady,
    artifactConflicts,
    organizeArtifact,
    /** The user edited artifact `name` in ompi; omp is told before the next message. */
    noteEdited(name: string): void {
      edited.add(name)
    },
    /** Tell a running process whether omp should make artifacts; one that starts later reads it then. */
    async setArtifacts(on: boolean): Promise<void> {
      if (handle.value === undefined || !caps.value.modes) return
      await bridge.call('artifacts.set', { on }, ArtifactsReply)
    },
    /** omp's memory in this process; only with `caps.memory`. */
    memoryStatus: afterStart(() => bridge.call('memory.status', {}, MemoryStatus)),
    /** Apply memory settings ompi stored with `omp config set` to this running process, which
     *  doesn't reread its config; one that starts later reads them then. */
    async applyMemory(values: Record<string, unknown>): Promise<void> {
      if (handle.value === undefined || !caps.value.memory) return
      await bridge.call('memory.apply', { values }, z.object({}).passthrough())
    },
    /** Start recall by meaning's download, or ask whether it is done. */
    warmMemory: afterStart(() => bridge.call('memory.warm', {}, Warming)),
    /** Search what omp remembers, as the model's recall ranks it (50 at most). */
    memorySearch: afterStart(async (query: string) => (await bridge.call('memory.search', { query }, MemoryHits)).result),
    /** Keep `content`. Resolves with how many omp stored (0 with its reason). */
    memorySave: afterStart(async (content: string) => (await bridge.call('memory.save', { content }, z.object({ result: z.object({ stored: z.number(), message: z.string().optional() }) }))).result),
    memoryUpdate: afterStart(async (id: string, content: string) => (await bridge.call('memory.update', { id, content }, MemoryEdit)).result.status),
    /** Delete a memory kept as written; retire one omp summarised. */
    memoryForget: afterStart(async (id: string) => (await bridge.call('memory.forget', { id }, MemoryEdit)).result.status),
    /** omp's `/memory stats` or `diagnose` (Markdown), `sync` or `clear`, without a line in the conversation. */
    memoryRun: afterStart(async (verb: 'stats' | 'diagnose' | 'sync' | 'clear') => (await bridge.call('memory.run', { verb }, z.object({ text: z.string() }))).text),
    /** The files the `local` and `sharpshooter` kinds keep for this project. */
    memoryFiles: afterStart(() => bridge.call('memory.files', {}, z.object({ dir: z.string(), files: z.array(z.object({ name: z.string(), text: z.string() })) }))),
    /** The project's folders again after a change (plans/W56 §3.3); nothing before the start. */
    sendProject: () => sendProject(),
    projectRevision,
    /** The folder whose repository the Git view shows, when not the session's own (W56.D5). */
    gitFolder,
    setGitFolder: afterStart(setGitFolder),
    /** The repository around the session's folder, with omp's git engine (plans/W10). */
    gitStatus: afterStart(async () => (lastGit.value = await bridge.call('git.status', {}, GitStatus))),
    lastGit,
    gitConflictProbe: afterStart(() => bridge.call('git.conflicts', { probe: true }, z.union([ConflictList, z.object({ empty: z.literal(true) })]))),
    gitConflicts: afterStart((root?: string) => bridge.call('git.conflicts', { root }, ConflictList)),
    gitConflictRead: afterStart((target: ConflictTarget) => bridge.call('git.conflictRead', target, ConflictRead)),
    gitConflictSave: afterStart((write: ConflictWrite) => bridge.call('git.conflictSave', write, ConflictSaved, RUN_WAIT_MS)),
    /** One file's change; `staged` for what is in the index. */
    gitDiff: afterStart((file: GitFile, staged: boolean) => bridge.call('git.diff', { path: file.path, origPath: file.origPath, kind: file.kind, staged }, GitDiff)),
    /** Stage these files, or everything without `paths`. */
    gitStage: afterStart((paths?: string[]) => bridge.call('git.stage', { paths }, z.object({}).passthrough())),
    gitUnstage: afterStart((paths?: string[]) => bridge.call('git.unstage', { paths }, z.object({}).passthrough())),
    /** Throw away these files' unstaged changes; an untracked file is deleted. */
    gitDiscard: afterStart((paths: string[]) => bridge.call('git.discard', { paths }, z.object({}).passthrough())),
    /** Apply one hunk's patch to the index (`cached`) or the working tree, or undo it (`reverse`). */
    gitApply: afterStart((patch: string, how: { cached?: boolean, reverse?: boolean }) => bridge.call('git.apply', { patch, ...how }, z.object({}).passthrough())),
    /** Commit what is staged (everything when nothing is), or amend the last commit. Hooks run,
     *  so it may take a while. */
    gitCommit: afterStart((message: string, amend: boolean) => bridge.call('git.commit', { message, amend }, z.object({ sha: z.string().nullable() }), GIT_WAIT_MS)),
    /** A message for what is staged, from the model omp picks for commits. */
    gitMessage: afterStart(() => bridge.call('git.message', {}, z.object({ summary: z.string(), body: z.string(), warning: z.string().optional() }), GIT_WAIT_MS)),
    /** The repository's worktrees, and removing one (plans/W16 §3.3). */
    gitWorktrees: afterStart(() => bridge.call('git.worktrees', {}, Worktrees)),
    gitWorktreeRemove: afterStart((path: string, force: boolean) => bridge.call('git.worktreeRemove', { path, force }, z.object({}).passthrough())),
    /** git or gh in the repository (the session's folder, or `cwd`), never asking (plans/W33
     *  §2.2): the exit code and what it printed. Use `utils/omp/repo.ts`'s `runner`. */
    gitRun: afterStart((program: 'git' | 'gh', args: string[], cwd?: string) => bridge.call('git.run', { program, args, cwd }, RunResult, RUN_WAIT_MS)),
    /** What the Git view is doing that goes on the live line ("Pushing dev"), while it runs. */
    gitWork,
    gitAction,
    gitVisible,
    gitDrafts,
    gitFailures,
    /** Files and folders in the session's folder matching `query`, as omp's `@` list finds them
     *  (plans/W15); paths relative to that folder. */
    findFiles: afterStart(async (query: string) => (await bridge.call('files.find', { query }, z.object({ matches: z.array(z.object({ path: z.string(), dir: z.boolean() })) }))).matches),
    // ── The composer (plans/W42-composer.md) ──
    /** The mention kinds only omp knows: MCP resources, saved secrets' names, SSH hosts (§3.1). */
    mentionExtras: afterStart(async () => bridge.call('mentions.extra', {}, z.object({
      resources: z.array(z.object({ uri: z.string(), label: z.string(), server: z.string() })).catch([]),
      secrets: z.array(z.string()).catch([]),
      ssh: z.array(z.string()).catch([]),
    }))),
    /** Earlier prompts from this project matching every word of `query`, newest first (§3.4). */
    searchHistory: afterStart(async (query: string) => (caps.value.history ? (await bridge.call('history.search', { query }, z.object({ prompts: z.array(z.string()) }))).prompts : [])),
    /** Read omp's magic keywords that are on, each with omp's description of it (§3.9). */
    keywords: afterStart(async () => {
      if (caps.value.keywords) keywordList.value = (await bridge.call('keywords', {}, z.object({ keywords: z.array(z.object({ word: z.string(), description: z.string().catch('') })) }))).keywords
    }),
    keywordList,
    scheduledOpen,
    modeOpen,
    /** A long paste saved in the session's `local://` folder; its `local://paste-N.md` (§3.2). */
    savePaste: afterStart(async (text: string) => {
      checkMessage(text)
      return (await bridge.call('paste.save', { text }, z.object({ url: z.string() }))).url
    }),
    /** Messages waiting to be sent later (§3.8). */
    scheduled: view('scheduled'),
    /** Send `text` at `dueAt` (epoch ms), or when the usage limit resets (`'reset'`). */
    scheduleSend: afterStart(async (text: string, when: number | 'reset') => {
      checkMessage(text)
      await withControl(() => bridge.call('schedule.add', when === 'reset' ? { text, reset: true } : { text, dueAt: when }, z.object({ id: z.number(), dueAt: z.number() })))
    }),
    cancelScheduled: afterStart(async (id: number) => void await withControl(() => bridge.call('schedule.cancel', { id }, z.object({})))),
    /** The side question over the composer (§3.7). */
    btw: view('btw'),
    /** Ask on the side, beside the conversation; `followUp` continues that question's topic. */
    askSide: afterStart(async (question: string, followUp?: string) => {
      checkMessage(question)
      await api.request(need(), { type: 'btw', question, inject: true, ...(followUp ? { recordId: followUp } : {}) })
    }),
    steerFromSide: afterStart(async (text: string) => {
      checkMessage(text)
      await bridge.call('btw.inject', { text }, z.object({}))
    }),
    /** Close the side answer's card, stopping it if it still runs. */
    closeSide(): void {
      const s = core.value.btw
      if (s?.status === 'running' && handle.value !== undefined) void api.request(need(), { type: 'btw_cancel', recordId: s.id }).catch(() => undefined)
      dispatch({ type: 'side-closed' })
    },
    /** Earlier side questions, newest first. */
    sideHistory: afterStart(async () => (await api.request(need(), { type: 'get_btw_history' }, SideHistory)).records),
    /** Carry on a turn the user stopped (omp's `resume`, §3.6). */
    resumeTurn: afterStart(() => withControl(async () => {
      if (streaming.value || queue.value?.steering.length || queue.value?.followUp.length || shellRunning.value) throw new Error('Wait for the current turn and queued messages to finish.')
      await api.request(need(), { type: 'resume' })
    })),
    // ── Modes (plans/W43-modes.md) ──
    /** omp's goal, while there is one (§3.2). */
    goal: view('goal'),
    /** Work towards `objective` until omp says it is done, within `budget` tokens if given. */
    startGoal: afterStart((objective: string, budget?: number) => {
      checkMessage(objective)
      return withControl(() => goalOp('create', { objective, ...(budget ? { token_budget: budget } : {}) }))
    }),
    pauseGoal: afterStart(() => withControl(() => goalOp('pause'))),
    resumeGoal: afterStart(() => withControl(() => goalOp('resume'))),
    dropGoal: afterStart(() => withControl(() => goalOp('drop'))),
    /** A new token budget for the goal, or none. */
    setGoalBudget: afterStart(async (budget?: number) => {
      await bridge.call('goal.budget', budget ? { budget } : {}, z.object({}))
      const r = await api.request(need(), { type: 'goal', op: 'get' }, z.object({ goal: Goal.nullable() }))
      dispatch({ type: 'goal', goal: r.goal })
    }),
    /** The loop ompi runs (§3.3). */
    loop: computed(() => loop.value),
    atStart,
    submitting,
    draft,
    outbox,
    drafting,
    /** Send `spec.prompt` now, and again after each turn until its stop says so. */
    async startLoop(spec: LoopSpec): Promise<void> {
      await ready()
      loop.value = { spec, startedAt: Date.now(), rounds: 1, paused: false }
      await prompt(spec.prompt).catch((e: unknown) => {
        loop.value = undefined
        throw e
      })
    },
    stopLoop(): void {
      loop.value = undefined
    },
    resumeLoop(): void {
      if (loop.value) loop.value = { ...loop.value, paused: false }
    },
    /** What the Advisor and Prewalk are doing (§3.4, §3.5). */
    modes: view('modes'),
    /** The Advisor on or off for this session, as omp's `/advisor`. */
    setAdvisor: afterStart(async (on: boolean) => void await api.request(need(), { type: 'prompt', message: `/advisor ${on ? 'on' : 'off'}` })),
    /** The user's `WATCHDOG.md`, made if missing: what the Advisor looks for. */
    advisorGuide: afterStart(async () => (await bridge.call('advisor.guide', {}, z.object({ path: z.string() }))).path),
    /** Plan on this model, then hand off to `model` (`provider/id`) at the first edit; `off` disarms. */
    setPrewalk: afterStart(async (model: string | 'off') => void await api.request(need(), { type: 'prompt', message: `/prewalk ${model}` })),
    // ── Seeing what omp is doing (plans/W44-watching.md) ──
    /** The project's services (§3.3). */
    services: computed(() => services.value),
    refreshServices: afterStart(refreshServices),
    serviceLog: afterStart(async (name: string) => (await bridge.call('service.log', { name }, z.object({ log: z.string() }))).log),
    stopService: afterStart(async (name: string) => {
      await bridge.call('service.stop', { name }, z.object({}))
      await refreshServices()
    }),
    restartService: afterStart(async (name: string) => {
      await bridge.call('service.restart', { name }, z.object({}), RUN_WAIT_MS)
      await refreshServices()
    }),
    /** omp's language servers and their state (§3.5); `[]` when the session runs without them. */
    languageServers: afterStart(async () => (caps.value.tools ? parseLspStatus((await bridge.call('lsp.status', {}, z.object({ text: z.string().optional() }))).text ?? '') : [])),
    reloadLanguageServers: afterStart(async () => void await bridge.call('lsp.reload', {}, z.object({}), RUN_WAIT_MS)),
    /** When the usage limit resets (epoch ms): omp's state for Claude, else its own reckoning. */
    usageResetAt: afterStart(async (): Promise<number | undefined> => {
      const s = core.value.info?.usageLimit?.resetsAtSec
      if (s) return s * 1000
      return (await bridge.call('usage.resetAt', {}, z.object({ at: z.number().optional() }))).at
    }),
    /** Tool calls hidden in this session only, over Settings; undefined follows them. */
    toolsHidden,
    /** The chosen mode; omp's plan mode, which the agent can also leave, decides between
     *  a planning and a non-planning one. */
    mode,
    currentMode: computed<Mode>(() => (planning.value ? (mode.value.plan ? mode.value : PLAN) : (mode.value.plan ? BUILD : mode.value))),
    setMode: afterStart((next: Mode) => withControl(() => setMode(next))),
    readPendingPlan,
    /** The plan proposed since the last message whose review was closed unanswered (plan mode
     *  left meanwhile), by its file; `reviewPlan` opens it again (plans/W43 §3.6). */
    reviewablePlan: computed(() => (caps.value.plan && !pendingPlan.value ? proposedPlanOnPath(tree.value, leafId.value)?.planFilePath : undefined)),
    reviewPlan: afterStart(async () => {
      const plan = proposedPlanOnPath(tree.value, leafId.value)
      if (!plan) return
      if (!planning.value) await setPlanning(true, plan.planFilePath)
      dispatch({ type: 'plan-proposed', plan })
    }),
    approvePlan: afterStart(async (mode: ApproveMode, tier?: { provider: string, id: string, thinkingLevel?: string }) => {
      const message = await withControl(() => preparePlan(mode, tier))
      if (message) await prompt(message)
    }),
    /** The role models a plan can be carried out with, in omp's order (plans/W43 §3.6); `[]`
     *  from an omp that can't say. */
    planTiers: afterStart(async () => (caps.value.tiers
      ? (await bridge.call('models.cycle', {}, z.object({ tiers: z.array(z.object({ role: z.string(), provider: z.string(), id: z.string(), name: z.string(), thinkingLevel: z.string().optional() })) }))).tiers
      : [])),
    /** Close the review and send the user's comments; the model revises and proposes again. */
    async refinePlan(note: string): Promise<void> {
      await ready()
      checkMessage(note)
      dispatch({ type: 'plan-dismissed' })
      await prompt(note)
    },
    goto: afterStart(goto),
    /** Continue the conversation right after `entryId` (after a user message, its reply branch is dropped).
     *  With `summary`, omp first summarises the branch being left and attaches the summary here. */
    async continueFrom(entryId: string, summary?: { instructions?: string }): Promise<void> {
      await ready()
      if (!tree.value.byId.has(entryId)) return
      const id = continueTarget(tree.value, entryId)
      if (!id) throw new Error('This message has no reply to continue from yet.')
      const r = await goto(id, summary)
      if (r.cancelled) throw new Error(r.aborted ? 'The branch summary was stopped.' : 'Moving there was cancelled.')
    },
    /** Move the conversation back to `entryId` (see `rewindPlan`). The turns after it stay in
     *  the tree; files are not restored. Resolves with the text omp hands back when the target
     *  is a user message. */
    async rewind(entryId: string): Promise<string | undefined> {
      await ready()
      const r = await goto(entryId)
      if (r.cancelled) throw new Error('Rewinding was cancelled.')
      return r.editorText
    },
    /** Stop a branch summary in progress; the move is cancelled. */
    async abortSummary(): Promise<void> {
      await ready()
      await api.request(need(), { type: 'abort_branch_summary' })
    },
    /** Message, token and cost totals for this session (omp's `/session` numbers). */
    stats: afterStart(async (): Promise<SessionStats> => fit(SessionStats, await api.request(need(), { type: 'get_session_stats' }), 'get_session_stats')),
    /** Browser tabs omp manages for this session's process. */
    browserTabs: afterStart(async (): Promise<BrowserTab[]> => (await bridge.call('browser.tabs', {}, BrowserTabs)).tabs),
    closeBrowserTab: afterStart(async ({ name, targetId }: BrowserTab) => void await bridge.call('browser.close', { name, targetId }, z.object({}))),
    /** Everything this session loads (context files, skills, rules, MCP servers, extensions…)
     *  and omp's off-list. */
    inventory: afterStart(async (): Promise<Inventory> => bridge.call('inventory', {}, Inventory)),
    /** Every provider omp takes an API key for (`[]` from an omp that can't say). */
    keyProviders: afterStart(async (): Promise<KeyProvider[]> => (caps.value.keyProviders ? (await bridge.call('keyProviders', {}, KeyProviders)).providers : [])),
    /** Load plugins' skills and commands again (omp's `/reload keep`, plans/W21 §3.3). A
     *  session that isn't running loads them when it starts. */
    async reloadPlugins(): Promise<void> {
      if (handle.value === undefined || !caps.value.plugins) return
      await bridge.call('plugins.reload', {}, z.object({}))
    },
    /** Show omp's browser in a real window (it then stays visible for later sessions too), or hide it again. */
    async showBrowser(visible: boolean): Promise<void> {
      await ready()
      await api.request(need(), { type: 'prompt', message: `/browser ${visible ? 'visible' : 'headless'}` })
    },
    /** Ask omp for the user's likely next message; it lands in the session file (plans/W35 §3.1). */
    async predict(): Promise<void> {
      if (handle.value === undefined || !caps.value.predict) return
      await bridge.call('predict', {}, z.object({}).passthrough())
    },
    /** omp's recap after a pause, held while `blocked`: a draft, or a request waiting (W35 §3.3). */
    async holdRecap(blocked: boolean): Promise<void> {
      if (handle.value === undefined || !caps.value.recap) return
      await bridge.call('recap', { blocked }, z.object({}).passthrough())
    },
    /** The prompts sent from this session's folder, newest first (omp's history, W35 §3.2). */
    async promptHistory(): Promise<string[]> {
      if (handle.value === undefined || !caps.value.history) return []
      return (await bridge.call('history', {}, z.object({ prompts: z.array(z.string()) }))).prompts
    },
    /** Turn computer use on or off for this session (omp's `/computer`, plans/W36 §3.1). */
    async setComputer(on: boolean): Promise<void> {
      await ready()
      await api.request(need(), { type: 'prompt', message: `/computer ${on ? 'on' : 'off'}` })
    },

    /** Switch to sibling `id`'s branch, landing at the newest entry in it. */
    async switchBranch(id: string): Promise<void> {
      await ready()
      const e = tree.value.byId.get(id)
      const isUser = e?.type === 'message' && e.message.role === 'user'
      const leaf = newestLeaf(tree.value, id)
      // A user message with no reply yet would be rewound past by navigateTree; nothing to switch to.
      if (isUser && leaf === id) throw new Error('That branch has no reply yet.')
      await goto(leaf)
    },
    async editUser(entryId: string, text: string, images?: ImageBlock[], files: string[] = []) {
      await ready()
      checkMessage(text)
      if (!tree.value.byId.has(entryId)) return false
      const h = need()
      const id = state.value?.sessionId
      const reviewed = files.length ? await documentPanel.value?.review(files, text, images?.length ?? 0, 'resend') : { message: text }
      if (!reviewed) return false
      const { message, delivery } = reviewed
      try {
        sameRun(h, id)
        checkMessage(message)
        await stopTurn()
        sameRun(h, id)
        // navigateTree on a user message rewinds to just before it; the resend becomes its sibling.
        const result = await goto(entryId)
        sameRun(h, id)
        if (result.cancelled) throw new Error('Rewinding was cancelled.')
        await prompt(message, images, false, undefined, delivery)
        return true
      }
      catch (e) {
        if (delivery) void cancelDocument(delivery.id)
        throw e
      }
    },
    async editAssistant(entryId: string, texts: string[]): Promise<void> {
      await ready()
      await stopTurn()
      await bridge.call('editAssistant', { entryId, texts }, z.object({ entryId: z.string() }))
      await reloadEntries()
    },
    async fork(entryId?: string): Promise<void> {
      await ready()
      await withControl(async () => {
        notCancelled(await api.request(need(), { type: 'fork', ...(entryId ? { entryId } : {}) }, Switched), 'The fork')
        invalidateContext()
        todoEditor.branchChanged()
        await api.refreshFile(need())
        await refreshState()
        await reloadEntries()
      })
    },
    /** Go on in another file of this conversation, at its newest end (plans/W29 §3.2). */
    async switchTo(file: string): Promise<void> {
      await ready()
      await withControl(async () => {
        await api.checkSession?.(file)
        await stopTurn()
        notCancelled(await api.request(need(), { type: 'switch_session', sessionPath: file }, Switched), 'The switch')
        invalidateContext()
        todoEditor.branchChanged()
        try {
          await api.verifySession?.(need(), file)
        }
        catch (e) {
          handle.value = undefined
          dispatch({ type: 'failed', message: errorText(e) })
          throw e
        }
        await api.refreshFile(need())
        await refreshState()
        await reloadEntries()
      })
    },
    async setLabel(entryId: string, label?: string): Promise<void> {
      await ready()
      await api.request(need(), { type: 'set_label', entryId, ...(label ? { label } : {}) })
      await syncEntries()
    },
    async refreshModelOverrides(file: string): Promise<boolean> {
      if (handle.value === undefined || streaming.value || admitting.value || controlBusy.value || pendingPrompt.value) return false
      return withControl(async () => {
        const h = need()
        const r = await bridge.call('models.refresh', { file }, z.object({ refreshed: z.boolean() }))
        if (h !== handle.value) return false
        if (r.refreshed) invalidateContext()
        await refreshState()
        return h === handle.value && r.refreshed
      })
    },
    /** omp watches its config asynchronously. Don't restart a session or assume the write took effect. */
    async refreshContext(expected?: boolean) {
      const h = handle.value
      const revision = modelRevision
      if (h === undefined) return
      await refreshState()
      if (expected === undefined || state.value?.extendedContextEnabled === undefined) return
      for (const wait of [300, 700]) {
        if (state.value?.extendedContextEnabled === expected) break
        await new Promise(resolve => setTimeout(resolve, wait))
        if (h !== handle.value || revision !== modelRevision) return
        await refreshState()
      }
    },
    async setModel(provider: string, modelId: string, role?: string, thinkingLevel?: string): Promise<void> {
      await ready()
      await withControl(async () => {
        await changeModel(provider, modelId, role, thinkingLevel)
        await refreshState()
      })
    },
    /** omp's fast mode (priority service tier). Resolves whether the current model honours it. */
    async setFastMode(enabled: boolean): Promise<boolean> {
      await ready()
      const r = await api.request(need(), { type: 'set_fast_mode', enabled }, z.object({ enabled: z.boolean(), active: z.boolean() }))
      await refreshState()
      return r.active
    },
    async setThinking(level: string): Promise<void> {
      await ready()
      await api.request(need(), { type: 'set_thinking_level', level })
      await refreshState()
    },
    async thinkingLevels(): Promise<string[]> {
      await ready()
      return (await api.request(need(), { type: 'get_available_thinking_levels' }, z.object({ levels: z.array(z.string()) }))).levels
    },
    /** omp's model picker: ranked like the TUI's, Recent first when `query` is empty. */
    async modelPicker(query = '', limit = 100): Promise<{ rows: PickerRow[], recent: number, total: number }> {
      await ready()
      const r = await api.request(need(), { type: 'get_model_picker', ...(query ? { query } : {}), limit }, PickerResult)
      const rows = r.rows.flatMap((x) => {
        const p = PickerRow.safeParse(x)
        return p.success ? [p.data] : []
      })
      return { rows, recent: Math.min(r.recent, rows.length), total: r.total }
    },
    async models(): Promise<Model[]> {
      await ready()
      const r = await api.request(need(), { type: 'get_available_models' }, z.object({ models: z.array(z.unknown()) }))
      return r.models.flatMap((m) => {
        const p = Model.safeParse(m)
        return p.success ? [p.data] : []
      })
    },
    controlBusy,
    admitting,
    hasControlDrafts,
    unsavedWork,
    queue,
    queueSupported,
    queueWarning,
    takenBack,
    useRecovered,
    changeQueued,
    stopAndRecover,
    deliverQueue,
    reloadEntries: afterStart(reloadEntries),

    agents,
    agentMail,
    activeAgents,
    openAgent,
    /** Show an agent's own conversation in place of the session's; undefined goes back. */
    viewAgent(id?: string): void {
      openAgent.value = id
    },
    agentPick,
    agentEntries,
    loadAgentFacts,
    /** Send a running agent a message, as its user. */
    async steerAgent(id: string, message: string): Promise<void> {
      await ready()
      checkMessage(message)
      await api.request(need(), { type: 'steer_subagent', subagentId: id, message })
    },
    roster,
    /** Read omp's record of this session's agents again: who started each, whether it is parked,
     *  what it wrote (plans/W39-agent-hub.md). Stays empty from an omp that can't say. */
    loadRoster: afterStart(async (): Promise<void> => {
      if (caps.value.agents) roster.value = await bridge.call('agents', {}, Roster)
    }),
    /** Message an agent as its user; one that finished, or that omp parked, works again
     *  (W39.D3). omp says why when it can't bring one back. */
    async messageAgent(id: string, message: string): Promise<void> {
      await ready()
      checkMessage(message)
      await bridge.call('agents.message', { id, message }, z.object({}))
    },
    /** Stop one running agent. */
    async stopAgent(id: string): Promise<void> {
      await ready()
      const r = await api.request(need(), { type: 'cancel_subagent', subagentId: id }, z.object({ cancelled: z.boolean().catch(true) }))
      if (!r.cancelled) throw new Error(`${id} isn't running.`)
    },
    /** Stop one background job (`/jobs kill <id>`). */
    async stopJob(id: string): Promise<void> {
      await ready()
      await bridge.call('jobs.cancel', { id }, z.object({}))
    },
    /** The providers omp's `/login` offers, and whether each holds a credential (omp's, shared by
     *  every session). */
    async loginProviders(): Promise<LoginProvider[]> {
      await ready()
      return (await api.request(need(), { type: 'get_login_providers' }, LoginProviders)).providers
    },
    /** The credentials omp holds for a provider. */
    async accounts(providerId: string): Promise<Account[]> {
      await ready()
      return (await api.request(need(), { type: 'get_logout_accounts', providerId }, Accounts)).accounts
    },
    /** Remove one credential; open sessions lose that provider's models at once (W8.0). */
    async logout(providerId: string, credentialId: number): Promise<void> {
      await ready()
      await api.request(need(), { type: 'logout', providerId, credentialId })
    },
    /** Sign in to a provider. omp asks through this session's notices (the sign-in page) and
     *  dialogs (a pasted code or key), and answers once the credential is stored; it waits up to
     *  10 minutes for a pasted answer (W8.0). */
    async login(providerId: string): Promise<void> {
      await ready()
      await api.request(need(), { type: 'login', providerId }, undefined, { timeoutMs: 11 * 60_000 })
    },
  }
}
