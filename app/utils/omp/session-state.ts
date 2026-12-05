// The session state machine, as a pure reducer. `useSession` owns the I/O: it feeds frames and
// lifecycle events in, stores the state, and runs the effects that come back, in order.
//
//   starting ──started──▶ idle ◀──agent_end── streaming
//      │                   │ └──agent_start──▶ ─┘
//      └──failed──▶ exited ◀──exited── (any)
//
// `waiting` is not a stored state: it is idle or streaming with a dialog open (see `statusOf`).
import { stripAnsi } from '../ansi'
import { webUrl } from '../links'
import { agentsOnFrame, agentsStopped, emptyAgents } from './agents'
import type { AgentsState } from './agents'
import type { Frame } from './frames'
import { applyFrame, emptyLive } from './live'
import type { LiveTurn } from './live'
import { ProposeDetails } from './schema'
import type { Dialog, ImageBlock, ProposedPlan, SessionState, SlashCommand } from './schema'
import type { Part, ToolView } from './transcript'

export type Activity = 'starting' | 'idle' | 'streaming' | 'exited'
export type Status = Activity | 'waiting'

export interface Notice {
  id: number
  level: 'info' | 'warning' | 'error'
  text: string
  /** A web page omp asks the user to open (a sign-in), offered as a button, never opened unasked. */
  url?: string
}

export interface SessionCore {
  activity: Activity
  /** Why the process ended; undefined while running, and for a session the reaper stopped. */
  exit?: string
  /** omp said `session_settled`: nothing is running, queued or scheduled. */
  settled: boolean
  live: LiveTurn
  /** Agents the task tool started, as the frames report them (see `agents.ts`). */
  agents: AgentsState
  dialogs: Dialog[]
  statusChips: Record<string, string>
  widgets: Record<string, string[]>
  notices: Notice[]
  commandOutput: { id: number, text: string }[]
  commands: SlashCommand[]
  /** Last `get_state`, with `session_info_update` titles applied. */
  info?: SessionState
  retry?: string
  compacting: boolean
  planning: boolean
  planFilePath?: string
  pendingPlan?: ProposedPlan
  /** A prompt sent from idle, shown until its entry is persisted (or omp says it is done with it). */
  pendingPrompt?: { text: string, images: ImageBlock[] }
  /** ompi asked omp for a title (`/rename`); its one-line report is not shown as command output. */
  titling: boolean
  seq: number
}

export type SessionEvent
  /** `at`: when the frame arrived (ms), for the agents' clocks. */
  = | { type: 'frame', frame: Frame, at?: number }
    | { type: 'starting' }
    /** The start sequence finished; `activity` is what the host reports (a reattach can be mid-turn). */
    | { type: 'started', activity: 'idle' | 'streaming' }
    | { type: 'failed', message: string }
    | { type: 'exited', exit?: string }
    /** The turn's entries are persisted: the live overlay can go. */
    | { type: 'synced' }
    | { type: 'answered', dialogId: string }
    | { type: 'state', info: SessionState }
    | { type: 'commands', commands: SlashCommand[] }
    | { type: 'plan', enabled: boolean, planFilePath?: string }
    | { type: 'plan-proposed', plan: ProposedPlan }
    | { type: 'plan-dismissed' }
    | { type: 'notice', level: Notice['level'], text: string }
    /** A prompt was sent from idle; `undefined` text clears it (the send failed). */
    | { type: 'prompted', text?: string, images?: ImageBlock[] }
    /** ompi sent `/rename` to title the session. */
    | { type: 'titling' }

export type Effect
  /** Fetch new entries (awaited before the next effect). */
  = | { type: 'sync' }
    /** Reload all entries (awaited). */
    | { type: 'reload' }
    /** Fetch `get_state` without holding up later frames. */
    | { type: 'refresh-state' }
    | { type: 'abort' }
    /** A bridge reply, for the bridge client to resolve. */
    | { type: 'bridge-reply', message: string }
    /** The user chose "Switch to full access" in the bridge's file guard. */
    | { type: 'full-access' }
    /** Look for a plan proposed on the active path (needs the synced entries). */
    | { type: 'find-plan' }
    /** Dispatch this event once the effects before it are done. */
    | { type: 'then', event: SessionEvent }

export interface Step {
  state: SessionCore
  effects: Effect[]
}

const NOTICE_LIMIT = 6
const BRIDGE_PREFIX = 'ompi:'
/** What `/rename` without a title reports: renamed, declined (too little to go on), or failed. */
const TITLE_REPORT = /^(Session renamed to |Could not generate a session title|Rename failed: |Session name not changed)/
/** The file guard's request to switch the session to full access; ompi owns the access overlay. */
const ACCESS_PREFIX = 'ompi-access:'

export function initialCore(): SessionCore {
  return {
    activity: 'starting',
    settled: true,
    live: emptyLive(),
    agents: emptyAgents(),
    dialogs: [],
    statusChips: {},
    widgets: {},
    notices: [],
    commandOutput: [],
    titling: false,
    commands: [],
    compacting: false,
    planning: false,
    seq: 0,
  }
}

export function statusOf(s: SessionCore): Status {
  if ((s.activity === 'idle' || s.activity === 'streaming') && s.dialogs.length > 0) return 'waiting'
  return s.activity
}

/** A copy of the live turn that `applyFrame` can mutate without touching `live`. */
export function cloneLive(live: LiveTurn): LiveTurn {
  const tools = new Map<string, ToolView>()
  for (const [id, v] of live.tools) tools.set(id, { ...v })
  const part = (p: Part): Part => (p.kind === 'tool' ? { kind: 'tool', call: tools.get(p.call.id) ?? { ...p.call } } : { ...p })
  return { messages: live.messages.map(m => ({ id: m.id, parts: m.parts.map(part) })), tools }
}

function notice(s: SessionCore, level: Notice['level'], text: string, url?: string): SessionCore {
  const seq = s.seq + 1
  return { ...s, seq, notices: [...s.notices.slice(-(NOTICE_LIMIT - 1)), { id: seq, level, text, ...(url ? { url } : {}) }] }
}

const step = (state: SessionCore, ...effects: Effect[]): Step => ({ state, effects })

export function reduce(s: SessionCore, e: SessionEvent): Step {
  switch (e.type) {
    case 'frame':
      return onFrame(s, e.frame, e.at ?? Date.now())
    case 'starting':
      return step({ ...s, activity: 'starting', exit: undefined })
    case 'started':
      // Frames during start (a turn that began, or ended) already set the activity.
      return step(s.activity === 'starting' ? { ...s, activity: e.activity } : s)
    case 'failed':
      return step({ ...ended(s), exit: e.message })
    case 'exited':
      return step({ ...ended(s), exit: e.exit })
    case 'synced':
      return step({ ...s, live: emptyLive(), pendingPrompt: undefined })
    case 'titling':
      return step({ ...s, titling: true })
    case 'prompted':
      return step({ ...s, pendingPrompt: e.text === undefined ? undefined : { text: e.text, images: e.images ?? [] } })
    case 'answered':
      return step({ ...s, dialogs: s.dialogs.filter(d => d.id !== e.dialogId) })
    case 'state':
      return step({ ...s, info: e.info })
    case 'commands':
      return step({ ...s, commands: e.commands })
    case 'plan':
      return step({ ...s, planning: e.enabled, planFilePath: e.planFilePath, pendingPlan: e.enabled ? s.pendingPlan : undefined })
    case 'plan-proposed':
      return step({ ...s, pendingPlan: e.plan })
    case 'plan-dismissed':
      return step({ ...s, pendingPlan: undefined })
    case 'notice':
      return step(notice(s, e.level, e.text))
  }
}

/** Process gone: nothing live, nothing pending, no stale flags. */
function ended(s: SessionCore): SessionCore {
  return { ...s, activity: 'exited', live: emptyLive(), agents: agentsStopped(s.agents, Date.now()), dialogs: [], settled: true, retry: undefined, compacting: false, statusChips: {}, widgets: {}, pendingPrompt: undefined }
}

function onFrame(before: SessionCore, f: Frame, at: number): Step {
  const agents = agentsOnFrame(before.agents, f, at)
  const s = agents ? { ...before, agents } : before
  const live = cloneLive(s.live)
  if (applyFrame(live, f)) {
    const next = { ...s, live }
    // Like the TUI: a submitted plan ends the turn so the model can't keep going (or
    // re-propose in a loop) while the review is open.
    if (f.type === 'tool_execution_end' && s.planning && !f.isError) {
      const plan = ProposeDetails.safeParse(f.result.details).data
      if (plan) return step({ ...next, pendingPlan: plan }, { type: 'abort' })
    }
    return step(next)
  }
  switch (f.type) {
    case 'agent_start':
      return step({ ...s, activity: 'streaming', settled: false, live: emptyLive() })
    case 'turn_end':
      return step(s, { type: 'sync' }, { type: 'then', event: { type: 'synced' } })
    case 'agent_end':
      if (f.isTerminal === false) return step(s)
      return step(
        { ...s, activity: s.activity === 'exited' ? 'exited' : 'idle' },
        { type: 'sync' },
        { type: 'then', event: { type: 'synced' } },
        ...(s.planning ? [{ type: 'find-plan' } as const] : []),
      )
    // Sent once per prompt: a slash command that never reached the agent leaves nothing to sync.
    case 'prompt_result':
      return step(s.pendingPrompt ? { ...s, pendingPrompt: undefined } : s)
    case 'session_settled':
      return step({ ...s, settled: true }, { type: 'refresh-state' })
    case 'dialog':
      return step(s.dialogs.some(d => d.id === f.id) ? s : { ...s, dialogs: [...s.dialogs, f] })
    case 'ui':
      return onUi(s, f)
    case 'command_output': {
      if (s.titling && TITLE_REPORT.test(f.text)) return step({ ...s, titling: false })
      const seq = s.seq + 1
      return step({ ...s, seq, commandOutput: [...s.commandOutput, { id: seq, text: stripAnsi(f.text) }] })
    }
    case 'available_commands_update':
      return step({ ...s, commands: f.commands })
    case 'session_info_update':
      return step(s.info ? { ...s, info: { ...s.info, sessionName: f.title } } : s)
    case 'config_update':
    case 'model_changed':
    case 'thinking_level_changed':
      return step(s, { type: 'refresh-state' })
    case 'notice':
      // omp's info notices are mostly MCP mount chatter; surface our own and real problems.
      return step(f.source === 'ompi' || f.level !== 'info' ? notice(s, f.level, f.message) : s)
    // omp compacts on its own when the context passes its threshold. Say so both times: the
    // conversation the model sees changes, and nothing else on screen would show why.
    case 'auto_compaction_start':
      return step(notice({ ...s, compacting: true }, 'info', f.reason === 'overflow' ? 'The context is full: omp is compacting the conversation' : 'omp is compacting the conversation to free up context'))
    case 'auto_compaction_end': {
      const next = { ...s, compacting: false }
      return step(f.errorMessage ? notice(next, 'error', `Compaction failed: ${f.errorMessage}`) : f.aborted ? next : notice(next, 'info', 'Context compacted'), { type: 'reload' })
    }
    case 'auto_retry_start':
      return step({ ...s, retry: `Retrying (${f.attempt}/${f.maxAttempts}) in ${Math.round(f.delayMs / 1000)} s: ${f.errorMessage}` })
    case 'auto_retry_end':
      return step({ ...s, retry: undefined })
    default:
      return step(s)
  }
}

function onUi(s: SessionCore, f: Extract<Frame, { type: 'ui' }>): Step {
  switch (f.method) {
    case 'cancel':
      return step({ ...s, dialogs: s.dialogs.filter(d => d.id !== f.targetId) })
    case 'notify':
      if (f.message.startsWith(BRIDGE_PREFIX)) return step(s, { type: 'bridge-reply', message: f.message })
      if (f.message.startsWith(ACCESS_PREFIX)) return step(s, { type: 'full-access' })
      return step(notice(s, f.notifyType ?? 'info', f.message))
    case 'setStatus': {
      const { [f.statusKey]: _, ...rest } = s.statusChips
      return step({ ...s, statusChips: f.statusText ? { ...rest, [f.statusKey]: stripAnsi(f.statusText) } : rest })
    }
    case 'setWidget': {
      const { [f.widgetKey]: _, ...rest } = s.widgets
      return step({ ...s, widgets: f.widgetLines?.length ? { ...rest, [f.widgetKey]: f.widgetLines.map(stripAnsi) } : rest })
    }
    case 'open_url': {
      // omp sends this during a provider sign-in. `launchUrl` is the page to open when it differs
      // from the one to show (a device-code page, for instance).
      const url = webUrl(f.launchUrl) ?? webUrl(f.url)
      return step(notice(s, 'info', f.instructions ?? (url ? 'Open the sign-in page to continue.' : `Open ${f.url} to continue.`), url))
    }
  }
}
