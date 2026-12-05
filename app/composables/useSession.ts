// One live omp session: transcript (persisted entries + streaming overlay), dialogs, state,
// commands, and bridge operations. The tab registry caches one per session tab.
import { computed, ref, shallowRef, triggerRef } from 'vue'
import { z } from 'zod'
import { stripAnsi } from '~/utils/ansi'
import { createBridge } from '~/utils/omp/bridge'
import { parseFrame } from '~/utils/omp/frames'
import type { Frame } from '~/utils/omp/frames'
import { host } from '~/utils/omp/host'
import type { HostApi } from '~/utils/omp/host'
import { errorText } from '~/utils/background'
import { applyFrame, emptyLive } from '~/utils/omp/live'
import type { LiveTurn } from '~/utils/omp/live'
import { EntriesPage, Model, ProposeDetails, SessionState, SlashCommand, parseEntries } from '~/utils/omp/schema'
import type { Dialog, Entry, ImageBlock, ProposedPlan } from '~/utils/omp/schema'
import { buildItems, buildTree, continueTarget, labels, newestLeaf, planModeOnPath, planSlug, proposedPlanOnPath } from '~/utils/omp/transcript'
import type { BridgeCapabilities, HostStatus, Phase, Scope } from '~/utils/omp/types'

export interface SessionTarget {
  cwd: string
  workspaceId: string
  /** Existing session file to resume; absent for a new session. */
  file?: string
  /** `provider/model` for a new session. Resumed sessions keep their own model. */
  model?: string
  extraDirs?: string[]
}

export interface Notice {
  id: number
  level: 'info' | 'warning' | 'error'
  text: string
}

export type ApproveMode = 'here' | 'compact' | 'new'

export type Session = ReturnType<typeof createSession>

const PlanReply = z.object({ plan: z.object({ enabled: z.boolean(), planFilePath: z.string().optional() }) })
const Hello = PlanReply.extend({
  capabilities: z.object({ plan: z.boolean().catch(false), editAssistant: z.boolean().catch(false), context: z.boolean().catch(false) }),
})
const Navigated = z.object({ cancelled: z.boolean(), aborted: z.boolean().optional(), editorText: z.string().optional() })
export type Navigated = z.infer<typeof Navigated>
const Breakdown = z.object({
  contextWindow: z.number().catch(0),
  usedTokens: z.number().catch(0),
  autoCompactBufferTokens: z.number().catch(0),
  freeTokens: z.number().catch(0),
  categories: z.array(z.object({ label: z.string(), tokens: z.number() })).catch([]),
  unavailable: z.string().optional(),
})

const NOTICE_LIMIT = 6
/** Compaction answers only when it has finished. */
const COMPACT_TIMEOUT_MS = 10 * 60_000

/** `key` must be stable for the tab across webview reloads: the Rust host reattaches by it.
 *  `api` is the Rust host; tests pass a fake. */
export function createSession(target: SessionTarget, initialScope: Scope, key: string, api: HostApi = host) {
  const handle = ref<number>()
  const phase = ref<Phase>('starting')
  const exit = ref<string>()
  const sessionFile = ref(target.file)
  const state = shallowRef<SessionState>()
  const entries = shallowRef<Entry[]>([])
  const leafId = ref<string | null>(null)
  const live = shallowRef<LiveTurn>(emptyLive())
  const dialogs = ref<Dialog[]>([])
  const statusChips = ref<Record<string, string>>({})
  const widgets = ref<Record<string, string[]>>({})
  const notices = ref<Notice[]>([])
  const commandOutput = ref<{ id: number, text: string }[]>([])
  const commands = shallowRef<SlashCommand[]>([])
  const caps = ref<BridgeCapabilities>({ plan: false, goto: false, editAssistant: false, label: false, context: false })
  const planning = ref(false)
  const planFilePath = ref<string>()
  const pendingPlan = ref<ProposedPlan>()
  const retry = ref<string>()
  const compacting = ref(false)
  const scope = ref<Scope>(initialScope)
  // One overlay file per process (rewriting it changes approval behaviour live), keyed by tab.
  const runKey = key

  let seq = 0
  let startPromise: Promise<void> | undefined
  let visible = true

  const tree = computed(() => buildTree(entries.value))
  const items = computed(() => buildItems(tree.value, leafId.value))
  const entryLabels = computed(() => labels(entries.value))
  const streaming = computed(() => phase.value === 'streaming')

  const notify = (level: Notice['level'], text: string) => {
    notices.value = [...notices.value.slice(-(NOTICE_LIMIT - 1)), { id: ++seq, level, text }]
  }

  const need = (): number => {
    if (handle.value === undefined) throw new Error('This session isn\'t running.')
    return handle.value
  }

  const bridge = createBridge(message => api.request(need(), { type: 'prompt', message }))

  // ── Entries and state ──────────────────────────────────────────────────────────────────

  async function reloadEntries(): Promise<void> {
    const page = await api.request(need(), { type: 'get_entries' }, EntriesPage)
    entries.value = parseEntries(page.entries)
    leafId.value = page.leafId
  }

  /** Append only what's new; fall back to a full reload when the cursor entry is gone.
   *  `turn_end` and `agent_end` both sync, so calls are chained: two in flight would both
   *  fetch from the same cursor and append the same entries twice. */
  let syncChain: Promise<void> = Promise.resolve()
  function syncEntries(): Promise<void> {
    syncChain = syncChain.then(async () => {
      const last = entries.value.at(-1)?.id
      if (!last) return reloadEntries()
      try {
        const page = await api.request(need(), { type: 'get_entries', since: last }, EntriesPage)
        const known = new Set(entries.value.map(e => e.id))
        const fresh = parseEntries(page.entries).filter(e => !known.has(e.id))
        if (fresh.length) entries.value = [...entries.value, ...fresh]
        leafId.value = page.leafId
      }
      catch {
        await reloadEntries()
      }
    }, () => undefined)
    return syncChain
  }

  /** `get_state` carries the system prompt and every tool schema (tens of kB), so refreshes
   *  are merged: while one is in flight, further calls share a single follow-up. */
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
      try {
        state.value = await api.request(need(), { type: 'get_state' }, SessionState)
        if (state.value.sessionFile) sessionFile.value = state.value.sessionFile
      }
      finally {
        stateInFlight = undefined
      }
    })()
    return stateInFlight
  }

  /** From the frame queue: refresh without holding up the frames behind this one. */
  function refreshSoon(): void {
    refreshState().catch((e: unknown) => notify('error', errorText(e)))
  }

  // ── Frames ─────────────────────────────────────────────────────────────────────────────

  /** Frames are handled one at a time, in arrival order. A turn_end that is still syncing
   *  must not reset the live view after the next turn's text has started arriving. */
  let frameChain: Promise<void> = Promise.resolve()
  function enqueue(raw: unknown): Promise<void> {
    frameChain = frameChain.then(() => onFrame(raw)).catch((e: unknown) => notify('error', errorText(e)))
    return frameChain
  }

  async function onFrame(raw: unknown): Promise<void> {
    const f = parseFrame(raw)
    if (applyFrame(live.value, f)) {
      triggerRef(live)
      // Like the TUI: a submitted plan ends the turn so the model can't keep going (or
      // re-propose in a loop) while the review is open.
      if (f.type === 'tool_execution_end' && planning.value && !f.isError) {
        const plan = ProposeDetails.safeParse(f.result.details).data
        if (plan) {
          pendingPlan.value = plan
          void abort().catch(() => undefined)
        }
      }
      return
    }
    switch (f.type) {
      case 'agent_start':
        phase.value = 'streaming'
        live.value = emptyLive()
        return
      case 'turn_end':
        await syncEntries()
        live.value = emptyLive()
        return
      case 'agent_end':
        if (f.isTerminal === false) return
        phase.value = 'idle'
        await syncEntries()
        live.value = emptyLive()
        if (planning.value) pendingPlan.value = proposedPlanOnPath(tree.value, leafId.value) ?? pendingPlan.value
        return
      case 'session_settled':
        // Once per stretch of activity, after agent_end and prompt_result: queue, model and
        // context usage are final now.
        return refreshSoon()
      case 'dialog':
        if (!dialogs.value.some(d => d.id === f.id)) dialogs.value = [...dialogs.value, f]
        return
      case 'ui':
        return onUi(f)
      case 'command_output':
        commandOutput.value = [...commandOutput.value, { id: ++seq, text: stripAnsi(f.text) }]
        return
      case 'available_commands_update':
        commands.value = f.commands
        return
      case 'session_info_update':
        if (state.value) state.value = { ...state.value, sessionName: f.title }
        return
      case 'config_update':
      case 'model_changed':
      case 'thinking_level_changed':
        return refreshSoon()
      case 'notice':
        // omp's info notices are mostly MCP mount chatter; surface our own and real problems.
        if (f.source === 'ompi' || f.level !== 'info') notify(f.level, f.message)
        return
      case 'auto_compaction_start':
        compacting.value = true
        return
      case 'auto_compaction_end':
        compacting.value = false
        if (f.errorMessage) notify('error', `Compaction failed: ${f.errorMessage}`)
        return reloadEntries()
      case 'auto_retry_start':
        retry.value = `Retrying (${f.attempt}/${f.maxAttempts}) in ${Math.round(f.delayMs / 1000)} s: ${f.errorMessage}`
        return
      case 'auto_retry_end':
        retry.value = undefined
        return
    }
  }

  function onUi(f: Extract<Frame, { type: 'ui' }>): void {
    switch (f.method) {
      case 'cancel':
        dialogs.value = dialogs.value.filter(d => d.id !== f.targetId)
        return
      case 'notify':
        if (!bridge.onNotify(f.message)) notify(f.notifyType ?? 'info', f.message)
        return
      case 'setStatus': {
        const { [f.statusKey]: _, ...rest } = statusChips.value
        statusChips.value = f.statusText ? { ...rest, [f.statusKey]: stripAnsi(f.statusText) } : rest
        return
      }
      case 'setWidget': {
        const { [f.widgetKey]: _, ...rest } = widgets.value
        widgets.value = f.widgetLines?.length ? { ...rest, [f.widgetKey]: f.widgetLines.map(stripAnsi) } : rest
        return
      }
      case 'open_url':
        notify('info', f.instructions ?? `Open ${f.launchUrl ?? f.url} to continue.`)
        return
    }
  }

  // ── Turns ──────────────────────────────────────────────────────────────────────────────

  /** Send a prompt; while streaming it steers the active turn. Slash commands go through here too. */
  async function prompt(message: string, images?: ImageBlock[]): Promise<void> {
    if (!message.trim() && !images?.length) return
    await api.request(need(), {
      type: 'prompt',
      message,
      ...(images?.length ? { images } : {}),
      ...(streaming.value ? { streamingBehavior: 'steer' } : {}),
    })
  }

  async function abort(): Promise<void> {
    await api.request(need(), { type: 'abort' })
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
    planning.value = p.enabled
    planFilePath.value = p.planFilePath
    if (!p.enabled) pendingPlan.value = undefined
  }

  async function setPlanning(on: boolean, path?: string): Promise<void> {
    const r = on ? await bridge.call('plan.enter', path ? { planFilePath: path } : {}, PlanReply) : await bridge.call('plan.exit', {}, PlanReply)
    applyPlanState(r.plan)
    // omp's plan guard only blocks write/edit, so executable tools are clamped while planning.
    await api.setScope(runKey, scope.value, r.plan.enabled)
    await syncEntries()
  }

  async function readPendingPlan(): Promise<string> {
    const p = pendingPlan.value
    const slug = p && planSlug(p.planFilePath)
    if (!slug || !sessionFile.value) throw new Error('No plan is waiting for review.')
    return api.readPlan(sessionFile.value, slug)
  }

  async function approvePlan(mode: ApproveMode): Promise<void> {
    const p = pendingPlan.value
    if (!p) return
    const planText = await readPendingPlan()
    await bridge.call('plan.approve', { planFilePath: p.planFilePath }, PlanReply)
    applyPlanState({ enabled: false })
    await api.setScope(runKey, scope.value, false)
    if (mode === 'new') {
      await api.request(need(), { type: 'new_session' })
      await api.refreshFile(need())
      await Promise.all([reloadEntries(), refreshState()])
      return prompt(`Implement this approved plan:\n\n${planText}`)
    }
    if (mode === 'compact') {
      const title = p.title ?? 'the plan'
      await api.request(need(), { type: 'compact', customInstructions: `Keep what's needed to implement the approved plan "${title}".` }, undefined, { timeoutMs: COMPACT_TIMEOUT_MS })
    }
    await syncEntries()
    await prompt('Implement the approved plan.')
  }

  // ── Branches ───────────────────────────────────────────────────────────────────────────

  /** Move the session's current position within this file (omp `navigateTree`).
   *  Targeting a user message rewinds to just before it, ready for a resend; any other entry
   *  lands on the newest point of its subtree. */
  async function goto(entryId: string): Promise<Navigated> {
    const r = await api.request(need(), { type: 'navigate_tree', entryId }, Navigated)
    await reloadEntries()
    return r
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────────────────

  async function start(): Promise<void> {
    phase.value = 'starting'
    exit.value = undefined
    let h: number | undefined
    try {
      const opened = await api.open({
        cwd: target.cwd,
        resume: sessionFile.value,
        model: sessionFile.value ? undefined : target.model,
        extraDirs: target.extraDirs,
        workspaceId: target.workspaceId,
        runKey,
        scope: scope.value,
        planning: false,
      })
      h = opened.handle
      handle.value = h
      // A reloaded webview finds its process still running: take the scope it runs with.
      if (opened.reattached) scope.value = opened.scope
      await api.attach(h, raw => void enqueue(raw))
      if (!visible) await api.setVisible(h, false)
      await Promise.all([reloadEntries(), refreshState()])
      const hello = await bridge.call('hello', {}, Hello)
      caps.value = { ...hello.capabilities, goto: true, label: true }
      // Restore plan mode from the session's own history; this also picks up plans started in the TUI.
      const onPath = planModeOnPath(tree.value, leafId.value)
      if (caps.value.plan && onPath.enabled && !hello.plan.enabled) await setPlanning(true, onPath.planFilePath)
      else applyPlanState(hello.plan)
      // The overlay must match plan mode: planning clamps Full access and gates executable tools.
      if (opened.planning !== planning.value) await api.setScope(runKey, scope.value, planning.value)
      commands.value = (await api.request(h, { type: 'get_available_commands' }, z.object({ commands: z.array(SlashCommand) }))).commands
      // Reattached mid-turn, or a turn began while starting: frames have already set the phase.
      if (phase.value === 'starting') phase.value = (await api.status(h))?.phase === 'streaming' ? 'streaming' : 'idle'
    }
    catch (e) {
      // Leave nothing half-open: Restart must be able to start again from scratch.
      if (h !== undefined) {
        handle.value = undefined
        await api.close(h).catch(() => undefined)
      }
      phase.value = 'exited'
      exit.value = errorText(e)
    }
  }

  return {
    target,
    handle,
    phase,
    exit,
    sessionFile,
    state,
    entries,
    tree,
    leafId,
    items,
    entryLabels,
    live,
    streaming,
    dialogs,
    statusChips,
    widgets,
    notices,
    commandOutput,
    commands,
    caps,
    planning,
    planFilePath,
    pendingPlan,
    retry,
    compacting,
    scope,

    start,
    /** Start the process unless it's running or starting. Resumes a session the idle reaper stopped. */
    ensureRunning(): Promise<void> {
      if (handle.value !== undefined || startPromise) return startPromise ?? Promise.resolve()
      startPromise = start().finally(() => {
        startPromise = undefined
      })
      return startPromise
    },
    /** Shown or hidden in the UI. Hidden idle sessions are stopped after a while, then resumed. */
    async setVisible(v: boolean): Promise<void> {
      visible = v
      if (handle.value !== undefined) await api.setVisible(handle.value, v)
    },
    async stop(): Promise<void> {
      if (handle.value !== undefined) await api.close(handle.value)
      handle.value = undefined
      phase.value = 'exited'
    },
    onStatus(s: HostStatus): void {
      if (s.handle !== handle.value) return
      if (s.sessionFile) sessionFile.value = s.sessionFile
      if (s.phase === 'exited') {
        // The process is gone either way; a reaped session restarts on the next ensureRunning().
        handle.value = undefined
        live.value = emptyLive()
        dialogs.value = []
        phase.value = 'exited'
        exit.value = s.exit === 'stopped while idle' ? undefined : (s.exit ?? undefined)
      }
    },
    prompt,
    async followUp(message: string): Promise<void> {
      await api.request(need(), { type: 'follow_up', message })
    },
    abort,
    async answer(dialog: Dialog, response: object): Promise<void> {
      dialogs.value = dialogs.value.filter(d => d.id !== dialog.id)
      await api.send(need(), { type: 'extension_ui_response', id: dialog.id, ...response })
    },
    async setScope(next: Scope): Promise<void> {
      scope.value = next
      await api.setScope(runKey, next, planning.value)
    },
    setPlanning,
    readPendingPlan,
    approvePlan,
    /** Close the review and send the user's comments; the model revises and proposes again. */
    async refinePlan(note: string): Promise<void> {
      pendingPlan.value = undefined
      await prompt(note)
    },
    goto,
    /** Continue the conversation right after `entryId` (after a user message, its reply branch is dropped). */
    async continueFrom(entryId: string): Promise<void> {
      if (!tree.value.byId.has(entryId)) return
      const id = continueTarget(tree.value, entryId)
      if (!id) throw new Error('This message has no reply to continue from yet.')
      await goto(id)
    },
    /** Switch to sibling `id`'s branch, landing at the newest entry in it. */
    async switchBranch(id: string): Promise<void> {
      const e = tree.value.byId.get(id)
      const isUser = e?.type === 'message' && e.message.role === 'user'
      const leaf = newestLeaf(tree.value, id)
      // A user message with no reply yet would be rewound past by navigateTree; nothing to switch to.
      if (isUser && leaf === id) throw new Error('That branch has no reply yet.')
      await goto(leaf)
    },
    async editUser(entryId: string, text: string, images?: ImageBlock[]): Promise<void> {
      if (!tree.value.byId.has(entryId)) return
      await stopTurn()
      // navigateTree on a user message rewinds to just before it; the resend becomes its sibling.
      await goto(entryId)
      await prompt(text, images)
    },
    async editAssistant(entryId: string, texts: string[]): Promise<void> {
      await stopTurn()
      await bridge.call('editAssistant', { entryId, texts }, z.object({ entryId: z.string() }))
      await reloadEntries()
    },
    async fork(entryId?: string): Promise<void> {
      await api.request(need(), { type: 'fork', ...(entryId ? { entryId } : {}) })
      await api.refreshFile(need())
      await Promise.all([reloadEntries(), refreshState()])
    },
    async setLabel(entryId: string, label?: string): Promise<void> {
      await api.request(need(), { type: 'set_label', entryId, ...(label ? { label } : {}) })
      await syncEntries()
    },
    contextBreakdown: () => bridge.call('context', {}, Breakdown),
    async setModel(provider: string, modelId: string): Promise<void> {
      await api.request(need(), { type: 'set_model', provider, modelId })
      await refreshState()
    },
    async setThinking(level: string): Promise<void> {
      await api.request(need(), { type: 'set_thinking_level', level })
      await refreshState()
    },
    async thinkingLevels(): Promise<string[]> {
      return (await api.request(need(), { type: 'get_available_thinking_levels' }, z.object({ levels: z.array(z.string()) }))).levels
    },
    async models(): Promise<Model[]> {
      const r = await api.request(need(), { type: 'get_available_models' }, z.object({ models: z.array(z.unknown()) }))
      return r.models.flatMap((m) => {
        const p = Model.safeParse(m)
        return p.success ? [p.data] : []
      })
    },
    async removeQueued(message: string, queue: 'steering' | 'followUp'): Promise<void> {
      await api.request(need(), { type: 'remove_queued_message', message, queue })
      await refreshState()
    },
    reloadEntries,
  }
}
