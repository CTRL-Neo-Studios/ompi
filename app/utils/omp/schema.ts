// Runtime schemas for the omp data ompi renders. Everything that crosses the RPC boundary is
// parsed here once; the rest of the app works with these typed shapes. Unknown entry types,
// roles and content blocks are kept as `other` so newer omp versions degrade instead of failing.
import { z } from 'zod'
import { TodoPhase } from './todos'
import { readKind } from './mentions'
import { DocumentRange } from './documents'

const text = z.object({ type: z.literal('text'), text: z.string() })
const image = z.object({ type: z.literal('image'), data: z.string(), mimeType: z.string() })
const thinking = z.object({ type: z.literal('thinking'), thinking: z.string() })
const toolCall = z.object({
  type: z.literal('toolCall'),
  id: z.string(),
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()).catch({}),
  intent: z.string().optional(),
})
const otherBlock = z.object({ type: z.string() }).transform(() => ({ type: 'other' as const }))

export const ContentBlock = z.union([text, image, thinking, toolCall, otherBlock])
export type ContentBlock = z.infer<typeof ContentBlock>
export type TextBlock = z.infer<typeof text>
export type ImageBlock = z.infer<typeof image>
export const imageBlock = (data: string, mimeType: string): ImageBlock => ({ type: 'image', data, mimeType })
export type ToolCallBlock = z.infer<typeof toolCall>

// RPC accepts text and images on resend, not audio. Keep its label, not the recording.
const audio = z.object({ type: z.literal('audio'), sourcePath: z.string().optional(), mimeType: z.string().optional() })
export type AudioBlock = z.infer<typeof audio>
const userContent = z.union([z.string(), z.array(z.union([text, image, audio, otherBlock]))])

export const ToolResult = z.object({
  content: z.array(z.union([text, image, otherBlock])).catch([]),
  details: z.record(z.string(), z.unknown()).optional().catch(undefined),
  isError: z.boolean().optional(),
})
export type ToolResult = z.infer<typeof ToolResult>

const usage = z.object({
  input: z.number(),
  output: z.number(),
  totalTokens: z.number().optional(),
  cost: z.object({ total: z.number() }).partial().optional(),
})

export const Message = z.union([
  z.object({ role: z.enum(['user', 'developer']), content: userContent, timestamp: z.number().optional() }),
  z.object({
    role: z.literal('assistant'),
    content: z.array(ContentBlock),
    model: z.string().catch(''),
    provider: z.string().catch(''),
    usage: usage.optional().catch(undefined),
    stopReason: z.string().optional(),
    errorMessage: z.string().optional(),
    /** The provider's HTTP status for a failed turn: 429 is a rate or usage limit (plans/W44 §3.10). */
    errorStatus: z.number().optional().catch(undefined),
  }),
  z.object({
    role: z.literal('toolResult'),
    toolCallId: z.string(),
    toolName: z.string(),
    content: ToolResult.shape.content,
    details: ToolResult.shape.details,
    isError: z.boolean().catch(false),
  }),
  // The files a prompt's mentions attached, right after it (plans/W15 §6): what omp did with
  // each, without the contents.
  z.object({
    role: z.literal('fileMention'),
    files: z.array(z.object({ path: z.string(), content: z.string().catch(''), lineCount: z.number().optional(), skippedReason: z.string().optional(), image: z.unknown().optional(), audio: z.unknown().optional() })
      .transform(f => ({ path: f.path, kind: readKind(f), lines: f.lineCount }))).catch([]),
  }),
  // A `!cmd` the user ran through omp (plans/W41-terminal.md §3.2).
  z.object({
    role: z.literal('bashExecution'),
    command: z.string(),
    output: z.string().catch(''),
    exitCode: z.number().optional().catch(undefined),
    cancelled: z.boolean().catch(false),
    truncated: z.boolean().catch(false),
    excludeFromContext: z.boolean().catch(false),
    meta: z.object({ truncation: z.object({ artifactId: z.string().regex(/^\d+$/) }) }).optional().catch(undefined),
  }),
  z.object({ role: z.string() }).transform(m => ({ role: 'other' as const, originalRole: m.role })),
])
export type Message = z.infer<typeof Message>

/** omp's goal mode: what it works towards and how much it has spent (plans/W43 §3.2). */
export const Goal = z.object({
  id: z.string(),
  objective: z.string(),
  status: z.string(),
  tokensUsed: z.number().catch(0),
  timeUsedSeconds: z.number().catch(0),
  tokenBudget: z.number().optional().catch(undefined),
})
export type Goal = z.infer<typeof Goal>

const base = { id: z.string(), parentId: z.string().nullable(), timestamp: z.string().catch('') }

export const Entry = z.union([
  z.object({ ...base, type: z.literal('message'), message: Message }),
  z.object({ ...base, type: z.literal('reset_boundary') }),
  // `role: 'prewalk'`: Prewalk's handoff to its model at the first edit (plans/W43 §3.5).
  // `role: 'fallback'`: omp's switch to a fallback model (with `fallback`) or back (without, plans/W44 §3.9).
  z.object({ ...base, type: z.literal('model_change'), model: z.string(), role: z.string().optional().catch(undefined), fallback: z.object({ from: z.string().optional(), trigger: z.string().optional(), reason: z.string().optional() }).optional().catch(undefined) }),
  z.object({ ...base, type: z.literal('thinking_level_change'), thinkingLevel: z.string().nullable().optional() }),
  // Plan mode's, and a goal's on each change of it (`goal`, `goal_paused`, then `none`; plans/W43 §6).
  z.object({ ...base, type: z.literal('mode_change'), mode: z.string(), data: z.object({ planFilePath: z.string().optional(), goal: Goal.optional().catch(undefined) }).partial().optional().catch(undefined) }),
  // `firstKeptEntryId`: the first entry the model still sees as it is; empty when omp kept none.
  // `method` and `tokensAfter` when omp knows them (plans/W44 §3.9).
  z.object({ ...base, type: z.literal('compaction'), summary: z.string().catch(''), tokensBefore: z.number().catch(0), tokensAfter: z.number().optional().catch(undefined), method: z.string().optional().catch(undefined), firstKeptEntryId: z.string().catch('') }),
  // Heavy content dropped without a summary, by `/shake` or while idle (plans/W82 §4).
  z.object({ ...base, type: z.literal('custom'), customType: z.literal('shake-delta-v1'), data: z.object({
    ops: z.array(z.object({ kind: z.string() })).catch([]),
    marker: z.object({ tokensBefore: z.number(), tokensFreed: z.number() }).optional().catch(undefined),
  }) }),
  // A stream rule omp injected, dropping the partial reply and trying again (plans/W44 §3.9).
  z.object({ ...base, type: z.literal('ttsr_injection'), injectedRules: z.array(z.string()).catch([]) }),
  z.object({ ...base, type: z.literal('branch_summary'), summary: z.string().catch('') }),
  z.object({ ...base, type: z.literal('label'), targetId: z.string(), label: z.string().optional() }),
  // The session's folder moved, by `/wt` or `/move` (plans/W16-worktrees.md §6).
  z.object({ ...base, type: z.literal('custom_message'), customType: z.literal('session-move'), details: z.object({ fromCwd: z.string(), cwd: z.string() }) }),
  z.object({ ...base, type: z.literal('custom_message'), customType: z.literal('btw-inject'), content: userContent }),
  z.object({ ...base, type: z.literal('custom_message'), customType: z.literal('ompi-attachments'), details: z.object({ paths: z.array(z.string()) }) }),
  z.object({ ...base, type: z.literal('custom_message'), customType: z.literal('ompi-document'), details: z.object({
    id: z.string(), files: z.array(DocumentRange), continued: z.boolean(),
  }) }),
  // A message one agent sent another, as the receiver's own file records it.
  z.object({ ...base, type: z.literal('custom_message'), customType: z.literal('irc:incoming'), details: z.object({ from: z.string(), message: z.string() }) }),
  // A plugin the user turned on in Creator Mode, and whether it loaded (plans/W24-creator-mode.md
  // §3.3); the bridge sends it when the session has started again.
  z.object({ ...base, type: z.literal('custom_message'), customType: z.literal('ompi-plugin'), details: z.object({ name: z.string(), errors: z.array(z.string()).catch([]) }) }),
  // The bridge telling omp of the project's folders (plans/W56-projects.md §3.5): those added or
  // removed while the session ran, and those it started without. Its first words carry none.
  z.object({ ...base, type: z.literal('custom_message'), customType: z.literal('ompi-project'), details: z.object({ added: z.array(z.string()).catch([]), removed: z.array(z.string()).catch([]), missing: z.array(z.string()).catch([]) }).catch({ added: [], removed: [], missing: [] }) }),
  // The note ompi's bridge gave omp that the user edited these artifacts (plans/W14-artifacts.md
  // §3.1); it may ride on another of the bridge's messages, so it gets a type of its own.
  z.object({ ...base, type: z.literal('custom_message'), customType: z.string().startsWith('ompi-'), details: z.object({ edited: z.array(z.string()).min(1) }) })
    .transform(e => ({ id: e.id, parentId: e.parentId, timestamp: e.timestamp, type: 'artifacts_edited' as const, names: e.details.edited })),
  // Keep the raw edit: get_state can hide fields a replacement would discard.
  z.object({ ...base, type: z.literal('custom'), customType: z.literal('user_todo_edit'), data: z.object({ phases: z.unknown() }) }),
  // The memories omp recalled into a session's first turn (plans/W9-memory.md §6); written just
  // before that turn's user message. Empty when nothing matched or recall failed.
  z.object({ ...base, type: z.literal('custom'), customType: z.literal('memory_recall'), data: z.object({ memories: z.array(z.object({ id: z.string(), text: z.string() })).catch([]) }) }),
  // A background `task` call's agents all ended (plans/W17-review.md §6): their rows, with what
  // each reported through `yield`.
  z.object({ ...base, type: z.literal('custom'), customType: z.literal('job_result'), data: z.object({ toolCallId: z.string(), result: z.object({ details: z.object({ progress: z.array(z.unknown()).catch([]) }).catch({ progress: [] }) }).catch({ details: { progress: [] } }) }) })
    .transform(e => ({ id: e.id, parentId: e.parentId, timestamp: e.timestamp, type: e.type, customType: e.customType, toolCallId: e.data.toolCallId, progress: e.data.result.details.progress })),
  // A background job's result given to the model when nothing waited for it; its text holds the
  // agents' answers (`<task-result>`).
  z.object({ ...base, type: z.literal('custom_message'), customType: z.literal('async-result'), content: z.string().catch('') }),
  // Problems a language server reported after the edit that caused them (plans/W44 §3.5).
  z.object({ ...base, type: z.literal('custom_message'), customType: z.literal('lsp-late-diagnostic'), details: z.object({ files: z.array(z.object({ path: z.string(), summary: z.string().catch(''), errored: z.boolean().catch(false), messages: z.array(z.string()).catch([]) })).catch([]) }) }),
  // An advisor's notes on the turns before it (plans/W43 §3.4).
  z.object({ ...base, type: z.literal('custom_message'), customType: z.literal('advisor'), details: z.object({ notes: z.array(z.object({ note: z.string(), severity: z.enum(['nit', 'concern', 'blocker']).optional().catch(undefined), advisor: z.string().optional().catch(undefined) })).catch([]) }) }),
  // A side turn's finished reply (`model_usage` with its purpose), kept for the empty composer
  // (plans/W35-empty-composer.md, `composer-side.ts`).
  z.object({
    ...base,
    type: z.string(),
    purpose: z.string().optional().catch(undefined),
    stopReason: z.string().optional().catch(undefined),
    completion: z.object({ reply: z.string().optional().catch(undefined) }).optional().catch(undefined),
  }).transform(e => ({
    id: e.id,
    parentId: e.parentId,
    timestamp: e.timestamp,
    type: 'other' as const,
    originalType: e.type,
    side: e.type === 'model_usage' && e.purpose && e.stopReason === 'stop' && e.completion?.reply ? { purpose: e.purpose, reply: e.completion.reply } : undefined,
  })),
])
export type Entry = z.infer<typeof Entry>
export type MessageEntry = Extract<Entry, { type: 'message' }>

export const EntriesPage = z.object({ entries: z.array(z.unknown()), leafId: z.string().nullable() })
/** A page of a session file read from its end (`session_page`). */
export const SessionPage = z.object({ entries: z.array(z.unknown()), start: z.number(), size: z.number(), omittedBytes: z.number().nonnegative().optional() })
export type SessionPage = z.infer<typeof SessionPage>

/** Parse entries one by one so a single malformed record never hides the transcript. */
export function parseEntries(raw: unknown[]): Entry[] {
  const out: Entry[] = []
  for (const r of raw) {
    const p = Entry.safeParse(r)
    if (p.success) out.push(p.data)
  }
  return out
}

export const Model = z.object({
  provider: z.string(),
  id: z.string(),
  name: z.string().catch(''),
  reasoning: z.boolean().optional(),
  input: z.array(z.string()).optional(),
  contextWindow: z.number().optional(),
  pricingStatus: z.enum(['free', 'included', 'variable', 'unknown']).optional().catch(undefined),
  cost: z.object({ input: z.number(), output: z.number() }).partial().optional().catch(undefined),
})
export type Model = z.infer<typeof Model>

/** A row of omp's own model picker (`get_model_picker`): the TUI's ranking, roles and thinking. */
export const PickerRow = z.object({
  provider: z.string(),
  id: z.string(),
  name: z.string().catch(''),
  role: z.string().optional().catch(undefined),
  roles: z.array(z.object({ role: z.string(), label: z.string(), auto: z.boolean().optional() })).optional().catch(undefined),
  thinkingLevel: z.string().optional().catch(undefined),
  overContext: z.boolean().optional().catch(undefined),
  current: z.boolean().optional().catch(undefined),
})
export type PickerRow = z.infer<typeof PickerRow>
export const PickerResult = z.object({ rows: z.array(z.unknown()), recent: z.number().catch(0), total: z.number().catch(0) })

export const SessionState = z.object({
  model: Model.optional().catch(undefined),
  thinkingLevel: z.string().optional(),
  isStreaming: z.boolean().catch(false),
  isCompacting: z.boolean().catch(false),
  sessionId: z.string(),
  sessionFile: z.string().optional(),
  sessionName: z.string().optional(),
  followUpMode: z.enum(['one-at-a-time', 'all']).optional().catch(undefined),
  queuedMessages: z.object({ steering: z.array(z.string()), followUp: z.array(z.string()) }).optional().catch(undefined),
  contextUsage: z.object({ tokens: z.number().nonnegative(), contextWindow: z.number().nonnegative(), percent: z.number() }).optional().catch(undefined),
  /** Absent on older omp; null means no automatic compaction. Never use the earlier speculation point. */
  compactionBoundaries: z.object({ thresholdPercent: z.number().min(0).max(100) }).nullish().catch(null),
  extendedContextEnabled: z.boolean().optional().catch(undefined),
  fastModeEnabled: z.boolean().optional(),
  /** Fast mode is on and the active model honours it. */
  fastModeActive: z.boolean().optional(),
  /** The agent's to-do list; absent from an omp that predates it. */
  todoPhases: z.array(TodoPhase).optional().catch(undefined),
  /** The goal, `null` when there is none (plans/W43 §3.2). */
  goal: Goal.nullable().optional().catch(undefined),
  /** Past a usage limit (Claude): when it resets, in epoch seconds (plans/W44 §3.10). */
  usageLimit: z.object({ resetsAtSec: z.number() }).optional().catch(undefined),
})
export type SessionState = z.infer<typeof SessionState>

export const SlashCommand = z.object({
  name: z.string(),
  source: z.string(),
  description: z.string().optional(),
  aliases: z.array(z.string()).optional(),
  input: z.object({ hint: z.string().optional() }).optional(),
  subcommands: z.array(z.object({ name: z.string(), description: z.string().optional(), usage: z.string().optional() })).optional(),
})
export type SlashCommand = z.infer<typeof SlashCommand>

export const AskQuestion = z.object({
  id: z.string(),
  question: z.string(),
  options: z.array(z.object({ label: z.string(), description: z.string().optional() })),
  multi: z.boolean().optional(),
})
export type AskQuestion = z.infer<typeof AskQuestion>

export const Dialog = z.discriminatedUnion('method', [
  z.object({ id: z.string(), method: z.literal('select'), title: z.string(), options: z.array(z.string()), optionDetails: z.array(z.object({ description: z.string().optional() })).optional(), timeout: z.number().optional(),
    /** omp sends a flag and, from 19.7.1, call ids. The host can replace the flag with the bridge's tag. */
    approval: z.union([z.boolean(), z.object({ approvalId: z.string(), toolCallId: z.string(), toolName: z.string() })]).optional(),
    toolCallId: z.string().optional(), parentToolCallId: z.string().optional() }),
  z.object({ id: z.string(), method: z.literal('confirm'), title: z.string(), message: z.string().catch(''), timeout: z.number().optional() }),
  z.object({ id: z.string(), method: z.literal('input'), title: z.string(), placeholder: z.string().optional(), timeout: z.number().optional() }),
  z.object({ id: z.string(), method: z.literal('editor'), title: z.string(), prefill: z.string().optional() }),
  z.object({ id: z.string(), method: z.literal('ask'), questions: z.array(AskQuestion) }),
  /** omp 19's `ask` tool: one HTML form, parsed by `form.ts` and answered with `{data}`. */
  z.object({ id: z.string(), method: z.literal('form'), html: z.string(), timeout: z.number().optional() }),
])
export type Dialog = z.infer<typeof Dialog>

export const BridgeReply = z.object({ req: z.string(), ok: z.boolean(), error: z.string().optional() }).passthrough()

const Propose = z.object({ tool: z.literal('propose'), inner: z.object({ planFilePath: z.string(), title: z.string().optional() }) })
export type ProposedPlan = z.infer<typeof Propose>['inner']
/** Tool-result details → the plan a `propose` call submitted, or undefined. omp 18 runs it as
 *  `write xd://propose` (`details.xdev`); omp 19 as `bash propose <slug>` (one of `details.toolCommands`). */
export const ProposeDetails = z.union([
  z.object({ xdev: Propose }).transform(d => d.xdev.inner),
  z.object({ toolCommands: z.array(z.unknown()) }).transform(d => d.toolCommands.map(c => Propose.safeParse(c).data).find(Boolean)?.inner),
])
