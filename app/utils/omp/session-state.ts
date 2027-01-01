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
import { nothingToDo } from './room'
import { ProposeDetails } from './schema'
import type { Dialog, Goal, ImageBlock, ProposedPlan, SessionState, SlashCommand } from './schema'
import { todosOf } from './todos'
import type { TodoPhase } from './todos'
import { JOBS_PREFIX, jobOutput, jobsOf } from './jobs'
import type { Jobs } from './jobs'

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  }
  catch {
    return undefined
  }
}

export type Activity = 'starting' | 'idle' | 'streaming' | 'exited'
export type Status = Activity | 'waiting'

export interface Notice {
  id: number
  level: 'info' | 'warning' | 'error'
  text: string
  /** A web page omp asks the user to open (a sign-in), offered as a button, never opened unasked. */
  url?: string
}

/** A message waiting to be sent later (omp's scheduler, plans/W42 §3.8). */
export interface Scheduled { id: number, text: string, dueAt: number }
/** A side question and its answer (omp's `btw`, plans/W42 §3.7). `closed`: the user closed its
 *  card; omp's later records of it leave it closed. */
export interface SideAnswer { id: string, question: string, answer: string, status: string, inject?: string, error?: string, closed?: boolean }
/** What the Advisor and Prewalk are doing, as the bridge reads them (plans/W43 §3.4, §3.5). */
export interface Modes {
  prewalk?: { provider: string, id: string, name: string }
  advisor?: { advisors: { name: string, status: string, yielded: boolean }[], model?: string, modelName?: string, contextTokens?: number, contextWindow?: number, tokens?: number, cost?: number }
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
  /** The agent's to-do list: `get_state`'s, then each `todo` result's and `todo_updated`'s. */
  todos: TodoPhase[]
  /** Background jobs, as the bridge last reported them (`jobs.ts`). */
  jobs: Jobs
  /** The last line each backgrounded `bash` job printed, by job id. */
  jobLines: Record<string, string>
  dialogs: Dialog[]
  statusChips: Record<string, string>
  widgets: Record<string, string[]>
  notices: Notice[]
  commandOutput: { id: number, text: string }[]
  /** ompi's Share sent `/share` and waits for omp's answer (plans/W50-sessions.md §3.2), which
   *  goes to `reports`, not a row; a `/share` typed by the user is answered in the conversation. */
  sharing: boolean
  reports: string[]
  commands: SlashCommand[]
  /** Last `get_state`, with `session_info_update` titles applied. */
  info?: SessionState
  /** A snapshot can arrive before the initial get_state response. */
  queue?: SessionState['queuedMessages']
  retry?: string
  compacting: boolean
  planning: boolean
  planFilePath?: string
  pendingPlan?: ProposedPlan
  /** A prompt sent from idle, shown until its entry is persisted (or omp says it is done with it). */
  pendingPrompt?: { text: string, images: ImageBlock[] }
  /** Bridge replies whose own `prompt_result` is still to come. Each op is a `/ompi` prompt, and
   *  its result must not be taken for the pending prompt's: the Git view asks while `/commit` is
   *  being drafted, and the bubble went. */
  bridgeResults: number
  /** ompi asked omp for a title (`/rename`); its one-line report is not shown as command output. */
  titling: boolean
  /** Computer use is on for this session (omp's `/computer`, plans/W36 §3.1); undefined until
   *  the bridge or omp says. */
  computer?: boolean
  /** Plugin failures since the process started (`extension_error`), as `path: error`
   *  (plans/W24-creator-mode.md §3.3). */
  pluginErrors: string[]
  /** Kinds of frame omp sent that ompi knows but couldn't read, each said once (W26.D8). */
  unread: string[]
  /** Messages waiting to be sent later, as omp's scheduler holds them (plans/W42 §3.8). */
  scheduled: Scheduled[]
  /** The side question shown over the composer, its answer as it streams (plans/W42 §3.7). */
  btw?: SideAnswer
  /** omp's goal, while there is one (plans/W43 §3.2). */
  goal?: Goal
  modes: Modes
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
    | { type: 'context-cleared' }
    | { type: 'answered', dialogId: string }
    | { type: 'state', info: SessionState }
    /** The bridge's `jobs` answer, on attach. */
    | { type: 'jobs', jobs: Jobs }
    | { type: 'commands', commands: SlashCommand[] }
    | { type: 'plan', enabled: boolean, planFilePath?: string }
    | { type: 'plan-proposed', plan: ProposedPlan }
    | { type: 'plan-dismissed' }
    | { type: 'notice', level: Notice['level'], text: string }
    /** A prompt was sent from idle; `undefined` text clears it (the send failed). */
    | { type: 'prompted', text?: string, images?: ImageBlock[] }
    /** ompi's Share sent `/share` (`on`), or the send failed or went unanswered. */
    | { type: 'sharing', on: boolean }
    /** ompi sent `/rename` to title the session. */
    /** ompi asked omp for a title (`on`), or the request failed. */
    | { type: 'titling', on: boolean }
    /** What the bridge says of computer use when the session starts. */
    | { type: 'computer', on: boolean }
    /** The side question's card was closed. */
    | { type: 'side-closed' }
    /** omp's answer to a `goal` command: the goal, or `null` once dropped. */
    | { type: 'goal', goal: Goal | null }
    | { type: 'modes', modes: Modes }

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
    /** A plugin's extension sent its view something, or asked to open it (plans/W24 §3.4). */
    | { type: 'view', plugin: string, data?: unknown, open?: string }
    /** Look for a plan proposed on the active path (needs the synced entries). */
    | { type: 'find-plan' }
    /** Write this to ompi's log. */
    | { type: 'log', text: string }
    /** Ask the bridge again what the Advisor and Prewalk are doing. */
    | { type: 'refresh-modes' }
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
/** What a plugin's extension sends its view, through the bridge. */
const VIEW_PREFIX = 'ompi-view:'
/** A suggestion or a recap is journaled in the session file (plans/W35, `composer-side.ts`). */
const SIDE_PREFIX = 'ompi-side:'
/** The bridge's list of messages waiting to be sent later (plans/W42 §3.8). */
const SCHEDULE_PREFIX = 'ompi-schedule:'
/** omp's answer to `/forget-approvals`, which ompi sends from its menus: a notice, not text above
 *  the composer. */
const FORGOTTEN = /^Remembered approvals forgotten/
/** omp's report of a `/wt` or `/move` that worked: the `session-move` row says it (plans/W16
 *  §3.1), and it is there after a reload, which this text isn't. Refusals still show. */
const MOVED = /^Moved to (worktree )?\//
/** The saved compaction divider already shows the token counts and opens the summary. */
const COMPACTION_REPORT = /^(?:Server compacted|Snapcompacted|Handed off|Soft compacted|Spotlit|Shaken|Smolscanned|Compacted)\. Tokens: \d+ (?:→|->) \d+(?: \(saved \d+\))?\.$/
/** The same of `/shake`: its line has the figures (plans/W82 §4). */
const DROP_REPORT = /^(?:Shaken|Shook|Spotlit|Spotlight-compacted):? /
/** omp's answer to `/share`, worked or failed. */
export const SHARED = /^(Share URL: |Failed to share session: )/
/** omp's answer to `/computer`: the switch shows it (plans/W36 §3.1). */
const COMPUTER = /^Computer use (enabled|disabled) for this session\./
/** omp's answers to `/advisor on|off` and `/prewalk`: the switch and the model button show them,
 *  a missing advisor model included (plans/W43 §3.4, §3.5); Prewalk's notices say the rest. */
const MODE_REPORT = /^(Advisor (enabled|disabled)\.|Advisor setting enabled, but no model|Prewalk (on|off|restarted|reset):)/

export function initialCore(): SessionCore {
  return {
    activity: 'starting',
    settled: true,
    live: emptyLive(),
    agents: emptyAgents(),
    todos: [],
    jobs: { running: [], recent: [] },
    jobLines: {},
    dialogs: [],
    statusChips: {},
    widgets: {},
    notices: [],
    commandOutput: [],
    sharing: false,
    reports: [],
    titling: false,
    pluginErrors: [],
    unread: [],
    commands: [],
    compacting: false,
    planning: false,
    seq: 0,
    bridgeResults: 0,
    scheduled: [],
    modes: {},
  }
}

export function statusOf(s: SessionCore): Status {
  if ((s.activity === 'idle' || s.activity === 'streaming') && s.dialogs.length > 0) return 'waiting'
  return s.activity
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
      return step({ ...s, activity: 'starting', exit: undefined, pluginErrors: [] })
    case 'started':
      // Frames during start (a turn that began, or ended) already set the activity.
      return step(s.activity === 'starting' ? { ...s, activity: e.activity } : s)
    case 'failed':
      return step({ ...ended(s), exit: e.message })
    case 'exited':
      return step({ ...ended(s), exit: e.exit })
    case 'synced':
      return step({ ...s, live: emptyLive(), pendingPrompt: undefined })
    case 'context-cleared': {
      const queue = { steering: [], followUp: [] }
      return step({
        ...s, queue, live: emptyLive(), agents: emptyAgents(), jobs: { running: [], recent: [] }, jobLines: {}, todos: [],
        pendingPrompt: undefined, pendingPlan: undefined, btw: undefined, commandOutput: [], settled: true,
        info: s.info && { ...s.info, queuedMessages: queue, contextUsage: undefined, todoPhases: [] },
      })
    }
    case 'titling':
      return step({ ...s, titling: e.on })
    case 'computer':
      return step({ ...s, computer: e.on })
    case 'side-closed':
      return step(s.btw ? { ...s, btw: { ...s.btw, closed: true } } : s)
    case 'goal':
      return step({ ...s, goal: e.goal ?? undefined })
    case 'modes':
      return step({ ...s, modes: e.modes })
    case 'prompted':
      return step({ ...s, pendingPrompt: e.text === undefined ? undefined : { text: e.text, images: e.images ?? [] } })
    case 'sharing':
      return step({ ...s, sharing: e.on })
    case 'answered':
      return step({ ...s, dialogs: s.dialogs.filter(d => d.id !== e.dialogId) })
    case 'state':
      return step({ ...s, info: e.info, queue: e.info.queuedMessages, todos: e.info.todoPhases ?? s.todos, ...(e.info.goal !== undefined && { goal: e.info.goal ?? undefined }) })
    case 'jobs':
      return step({ ...s, jobs: e.jobs })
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

/** Process gone: nothing live, nothing pending, no stale flags. Its jobs ended with it. */
function ended(s: SessionCore): SessionCore {
  return { ...s, activity: 'exited', queue: undefined, live: emptyLive(), agents: agentsStopped(s.agents, Date.now()), dialogs: [], settled: true, retry: undefined, compacting: false, statusChips: {}, widgets: {}, pendingPrompt: undefined, bridgeResults: 0, jobs: { running: [], recent: s.jobs.recent } }
}

function onFrame(before: SessionCore, f: Frame, at: number): Step {
  const agents = agentsOnFrame(before.agents, f, at)
  const todos = f.type === 'todo_updated' ? f.phases : f.type === 'tool_execution_end' && f.toolName === 'todo' && !f.isError ? todosOf(f.result.details) : undefined
  const out = f.type === 'tool_execution_update' ? jobOutput(f.partialResult) : undefined
  const jobLines = out && out.line !== before.jobLines[out.jobId] ? { ...before.jobLines, [out.jobId]: out.line } : undefined
  const s = agents || todos || jobLines ? { ...before, ...(agents && { agents }), ...(todos && { todos }), ...(jobLines && { jobLines }) } : before
  const live = applyFrame(s.live, f)
  if (live) {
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
    // A bridge reply comes just before its own prompt's result, which is not the user's.
    case 'prompt_result':
      if (s.bridgeResults > 0 && !f.agentInvoked) return step({ ...s, bridgeResults: s.bridgeResults - 1 })
      return step(s.pendingPrompt ? { ...s, pendingPrompt: undefined } : s)
    case 'queue_update': {
      const queue = { steering: f.steering, followUp: f.followUp }
      return step({ ...s, queue, info: s.info && { ...s.info, queuedMessages: queue } })
    }
    case 'session_settled':
      return step({ ...s, settled: true }, { type: 'refresh-state' })
    case 'dialog':
      return step(s.dialogs.some(d => d.id === f.id) ? s : { ...s, dialogs: [...s.dialogs, f] })
    case 'ui':
      return onUi(s, f)
    case 'command_output': {
      if (s.titling && TITLE_REPORT.test(f.text)) return step({ ...s, titling: false })
      if (FORGOTTEN.test(f.text)) return step(notice(s, 'info', stripAnsi(f.text)))
      if (MOVED.test(f.text)) return step(s)
      if (s.sharing && SHARED.test(f.text)) return step({ ...s, sharing: false, reports: [...s.reports, stripAnsi(f.text)] })
      if (MODE_REPORT.test(f.text)) return step(s, { type: 'refresh-modes' })
      const computer = COMPUTER.exec(f.text)
      if (computer) return step({ ...s, computer: computer[1] === 'enabled' })
      const text = stripAnsi(f.text)
      if (COMPACTION_REPORT.test(text.trim())) return step(s)
      // omp says nothing else of a drop, not even that there is an entry to read.
      if (DROP_REPORT.test(text)) return step(s, { type: 'sync' }, { type: 'refresh-state' })
      const nothing = nothingToDo(text)
      if (nothing) return step(notice(s, 'info', nothing))
      const seq = s.seq + 1
      return step({ ...s, seq, commandOutput: [...s.commandOutput, { id: seq, text }] })
    }
    case 'available_commands_update':
      return step({ ...s, commands: f.commands })
    // A message omp adds outside a turn (the `session-move` row after `/wt` or `/move`) has no
    // turn_end to sync it, and a move renames the session's file after omp's config_update.
    case 'message_end':
      if (s.activity === 'streaming' || f.message.role !== 'other' || f.message.originalRole !== 'custom') return step(s)
      return step(s, { type: 'sync' }, { type: 'refresh-state' })
    case 'session_info_update':
      return step(s.info ? { ...s, info: { ...s.info, sessionName: f.title } } : s)
    case 'config_update':
    case 'model_changed':
    case 'thinking_level_changed':
      return step(s, { type: 'refresh-state' })
    // A plugin that failed to load (the host reads it off omp's stderr) or threw in a handler.
    case 'extension_error': {
      const what = f.event === 'load' ? `A plugin didn't load: ${f.extensionPath}` : `A plugin failed in ${f.extensionPath || f.event}`
      return step({ ...notice(s, 'error', `${what}: ${f.error}`), pluginErrors: [...s.pluginErrors, `${f.extensionPath}: ${f.error}`] })
    }
    case 'notice':
      // omp's info notices are mostly MCP mount chatter; surface our own, Prewalk's steps
      // (plans/W43 §3.5), and real problems.
      if (f.source === 'prewalk') return step(notice(s, f.level, f.message), { type: 'refresh-modes' })
      return step(f.source === 'ompi' || f.level !== 'info' ? notice(s, f.level, f.message) : s)
    case 'goal_updated':
      return step({ ...s, goal: f.goal ?? undefined })
    case 'advisor_yielded':
    case 'advisor_cost_changed':
    case 'advisor_catchup_start':
    case 'advisor_catchup_end':
      return step(s, { type: 'refresh-modes' })
    // Progress belongs on the live line. On success the transcript gets the summary.
    case 'auto_compaction_start':
    case 'manual_compaction_start':
      return step({ ...s, compacting: true })
    case 'auto_compaction_end': {
      const next = { ...s, compacting: false }
      return step(f.errorMessage ? notice(next, 'error', `Compaction failed: ${f.errorMessage}`) : next, { type: 'reload' }, { type: 'refresh-state' })
    }
    case 'manual_compaction_end':
      return step({ ...s, compacting: false }, ...(f.result ? [{ type: 'reload' }, { type: 'refresh-state' }] as const : []))
    // A side question (plans/W42 §3.7): omp's record each time its state changes, the answer's
    // text in between. Only the question asked here is followed.
    case 'btw_record': {
      const { id, followUps } = f.record
      const { question, answer, status, error } = followUps?.at(-1) ?? f.record
      return step({ ...s, btw: { id, question, answer, status, error, inject: f.inject, closed: s.btw?.id === id && s.btw.closed } })
    }
    case 'btw_delta':
      return step(s.btw?.id === f.recordId ? { ...s, btw: { ...s.btw, answer: s.btw.answer + f.delta } } : s)
    case 'auto_retry_start':
      return step({ ...s, retry: `Retrying (${f.attempt}/${f.maxAttempts}) in ${Math.round(f.delayMs / 1000)} s: ${f.errorMessage}` })
    case 'auto_retry_end':
      return step({ ...s, retry: undefined })
    // A kind ompi knows that didn't fit: omp changed it (plans/W26-error-handling.md W26.D8).
    case 'ignored':
      if (!f.unread) return step(s)
      return step(
        s.unread.includes(f.unread.type) ? s : { ...notice(s, 'warning', `omp sent something ompi couldn't read (${f.unread.type}). ompi may need an update.`), unread: [...s.unread, f.unread.type] },
        { type: 'log', text: `omp's ${f.unread.type} frame didn't fit: ${f.unread.issues}` },
      )
    default:
      return step(s)
  }
}

function onUi(s: SessionCore, f: Extract<Frame, { type: 'ui' }>): Step {
  switch (f.method) {
    case 'cancel':
      return step({ ...s, dialogs: s.dialogs.filter(d => d.id !== f.targetId) })
    case 'notify':
      if (f.message.startsWith(BRIDGE_PREFIX)) return step({ ...s, bridgeResults: s.bridgeResults + 1 }, { type: 'bridge-reply', message: f.message })
      if (f.message === 'ompi-files:pending') return step({ ...s, bridgeResults: s.bridgeResults + 1 })
      if (f.message.startsWith('ompi-files:')) return step(s, { type: 'bridge-reply', message: BRIDGE_PREFIX + f.message.slice('ompi-files:'.length) })
      if (f.message.startsWith(ACCESS_PREFIX)) return step(s, { type: 'full-access' })
      if (f.message.startsWith(SIDE_PREFIX)) return step(s, { type: 'sync' })
      if (f.message.startsWith(SCHEDULE_PREFIX)) {
        const list = parseJson(f.message.slice(SCHEDULE_PREFIX.length))
        return step(Array.isArray(list) ? { ...s, scheduled: list.filter((p): p is Scheduled => typeof p?.id === 'number' && typeof p.text === 'string' && typeof p.dueAt === 'number') } : s)
      }
      if (f.message.startsWith(VIEW_PREFIX)) {
        const m = parseJson(f.message.slice(VIEW_PREFIX.length)) as { plugin?: unknown, data?: unknown, open?: unknown } | undefined
        return typeof m?.plugin === 'string' ? step(s, { type: 'view', plugin: m.plugin, data: m.data, open: typeof m.open === 'string' ? m.open : undefined }) : step(s)
      }
      if (f.message.startsWith(JOBS_PREFIX)) {
        const jobs = jobsOf(parseJson(f.message.slice(JOBS_PREFIX.length)))
        return step(jobs ? { ...s, jobs } : s)
      }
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
