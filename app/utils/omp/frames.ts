// Discriminated parse of the stdout frames ompi acts on. Frames that fail to parse or that
// ompi doesn't route on come back as `{ type: "ignored" }`; a kind ompi knows that didn't fit
// carries `unread`, to be logged and said (plans/W26-error-handling.md W26.D8).
import { z } from 'zod'
import { AgentProgress } from './agents'
import { Dialog, Goal, Message, SlashCommand, ToolResult } from './schema'
import { TodoPhase } from './todos'

const ui = z.discriminatedUnion('method', [
  z.object({ method: z.literal('cancel'), id: z.string(), targetId: z.string() }),
  z.object({ method: z.literal('notify'), id: z.string(), message: z.string(), notifyType: z.enum(['info', 'warning', 'error']).optional() }),
  z.object({ method: z.literal('setStatus'), id: z.string(), statusKey: z.string(), statusText: z.string().optional() }),
  z.object({ method: z.literal('setWidget'), id: z.string(), widgetKey: z.string(), widgetLines: z.array(z.string()).optional() }),
  z.object({ method: z.literal('open_url'), id: z.string(), url: z.string(), launchUrl: z.string().optional(), instructions: z.string().optional() }),
])

const sideTurn = z.object({
  question: z.string().catch(''),
  answer: z.string().catch(''),
  status: z.string().catch('running'),
  error: z.string().optional(),
})
const sideRecord = sideTurn.extend({ id: z.string(), followUps: z.array(sideTurn).optional() })
export const SideHistory = z.object({ records: z.array(sideRecord) })

const events = z.discriminatedUnion('type', [
  z.object({ type: z.literal('response'), id: z.string().optional(), command: z.string(), success: z.boolean(), data: z.unknown().optional(), error: z.string().optional() }),
  z.object({ type: z.literal('agent_start') }),
  z.object({ type: z.literal('agent_end'), isTerminal: z.boolean().optional() }),
  z.object({ type: z.literal('turn_end') }),
  z.object({ type: z.literal('message_start'), messageId: z.string().optional(), message: z.object({ role: z.string() }).passthrough() }),
  z.object({
    type: z.literal('message_update'),
    messageId: z.string(),
    // `partial` (the whole message so far) is read only for the id and name of the tool call a
    // `toolcall_*` event belongs to; everything else in it is dropped here.
    assistantMessageEvent: z.object({
      type: z.string(),
      contentIndex: z.number().optional(),
      delta: z.string().optional(),
      partial: z.object({ content: z.array(z.object({ id: z.string().optional(), name: z.string().optional() }).catch({})) }).optional().catch(undefined),
    }),
  }),
  z.object({ type: z.literal('message_end'), messageId: z.string().optional(), message: Message }),
  z.object({ type: z.literal('tool_execution_start'), toolCallId: z.string(), toolName: z.string(), args: z.record(z.string(), z.unknown()).catch({}), intent: z.string().optional() }),
  z.object({ type: z.literal('tool_execution_update'), toolCallId: z.string(), toolName: z.string(), partialResult: ToolResult }),
  z.object({ type: z.literal('tool_execution_end'), toolCallId: z.string(), toolName: z.string(), result: ToolResult, isError: z.boolean().optional() }),
  // The list changed outside the `todo` tool's own result: from code omp ran, `/todo`, `set_todos`.
  z.object({ type: z.literal('todo_updated'), phases: z.array(TodoPhase) }),
  z.object({ type: z.literal('prompt_result'), id: z.string().optional(), agentInvoked: z.boolean() }),
  z.object({ type: z.literal('session_settled') }),
  z.object({ type: z.literal('queue_update'), steering: z.array(z.string()), followUp: z.array(z.string()) }),
  z.object({ type: z.literal('command_output'), text: z.string() }),
  z.object({ type: z.literal('available_commands_update'), commands: z.array(SlashCommand) }),
  z.object({ type: z.literal('session_info_update'), title: z.string().optional(), sessionId: z.string() }),
  z.object({ type: z.literal('config_update') }),
  z.object({ type: z.literal('model_changed') }),
  z.object({ type: z.literal('thinking_level_changed') }),
  z.object({ type: z.literal('notice'), level: z.enum(['info', 'warning', 'error']), message: z.string(), source: z.string().optional() }),
  // An extension that threw in a handler, or (from the host, off omp's stderr) failed to load.
  z.object({ type: z.literal('extension_error'), extensionPath: z.string().catch(''), event: z.string().catch(''), error: z.string().catch('') }),
  z.object({ type: z.literal('auto_compaction_start'), reason: z.string().catch('') }),
  z.object({ type: z.literal('auto_compaction_end'), aborted: z.boolean().catch(false), errorMessage: z.string().optional() }),
  // `/compact`, the Compact button, and the compaction before an approved plan.
  z.object({ type: z.literal('manual_compaction_start') }),
  z.object({ type: z.literal('manual_compaction_end'), result: z.unknown().optional() }),
  // A side question (omp's `btw`, plans/W42 §3.7): its record on each change, its answer between.
  z.object({ type: z.literal('btw_record'), record: sideRecord, inject: z.string().optional() }),
  z.object({ type: z.literal('btw_delta'), recordId: z.string(), delta: z.string().catch('') }),
  // A goal's every change, the agent's own included; `null` once it is gone (plans/W43 §3.2).
  z.object({ type: z.literal('goal_updated'), goal: Goal.nullable().catch(null) }),
  // The Advisor reviewed, or spent (plans/W43 §3.4): its state is asked for again.
  z.object({ type: z.enum(['advisor_yielded', 'advisor_cost_changed', 'advisor_catchup_start', 'advisor_catchup_end']) }),
  z.object({ type: z.literal('auto_retry_start'), attempt: z.number(), maxAttempts: z.number(), delayMs: z.number(), errorMessage: z.string().catch('') }),
  z.object({ type: z.literal('auto_retry_end'), success: z.boolean() }),
  // Agents the task tool started (`set_subagent_subscription`), and the messages between them.
  z.object({ type: z.literal('subagent_lifecycle'), payload: z.object({ id: z.string(), index: z.number().catch(0), agent: z.string().catch('task'), status: z.string(), description: z.string().optional(), sessionFile: z.string().optional(), parentToolCallId: z.string().optional() }) }),
  z.object({ type: z.literal('subagent_progress'), payload: z.object({ progress: AgentProgress, sessionFile: z.string().optional(), parentToolCallId: z.string().optional() }) }),
  // One to the main conversation comes in the shape omp saves it in, with no receiver.
  z.object({ type: z.literal('irc_message'), message: z.object({ details: z.union([
    z.object({ from: z.string(), to: z.string(), body: z.string() }),
    z.object({ from: z.string(), message: z.string() }),
  ]), timestamp: z.number().optional() }) }),
])

export type Frame
  = | z.infer<typeof events>
    | ({ type: 'dialog' } & Dialog)
    | ({ type: 'ui' } & z.infer<typeof ui>)
    | { type: 'ignored', unread?: { type: string, issues: string } }

export function parseFrame(raw: unknown): Frame {
  if (raw && typeof raw === 'object' && 'type' in raw && raw.type === 'extension_ui_request') {
    const d = Dialog.safeParse(raw)
    if (d.success) return { type: 'dialog', ...d.data }
    const u = ui.safeParse(raw)
    return u.success ? { type: 'ui', ...u.data } : { type: 'ignored' }
  }
  const e = events.safeParse(raw)
  if (e.success) return e.data
  // A type that matched one of the union's (the issue isn't the union's own) didn't fit it.
  const type = raw && typeof raw === 'object' && 'type' in raw && typeof raw.type === 'string' ? raw.type : undefined
  return type && e.error.issues[0]?.code !== 'invalid_union' ? { type: 'ignored', unread: { type, issues: e.error.message } } : { type: 'ignored' }
}
