// In-progress assistant output built from streaming frames. It's dropped once the turn's
// persisted entries arrive (`get_entries {since}`), so it only has to look right, not be durable.
import type { Frame } from './frames'
import type { Dialog } from './schema'
import { approvalTool } from './requests'
import type { Part, ToolView } from './transcript'

export type ApprovalDialog = Extract<Dialog, { method: 'select' }>

export interface LiveMessage {
  id: string
  parts: Part[]
}

export interface LiveTurn {
  messages: LiveMessage[]
  tools: Map<string, ToolView>
}

export const emptyLive = (): LiveTurn => ({ messages: [], tools: new Map() })

/** Text and thinking deltas carry `contentIndex`: one part per content block. Returns a new
 *  parts array in which only the part the delta lands in is new. */
function appendDelta(parts: readonly Part[], kind: 'text' | 'thinking', delta: string, index: number | undefined): Part[] {
  const out = [...parts]
  if (index === undefined) {
    const last = out.at(-1)
    if (last && last.kind === kind) out[out.length - 1] = { kind, text: last.text + delta }
    else out.push({ kind, text: delta })
    return out
  }
  while (out.length < index) out.push({ kind: 'text', text: '' })
  const slot = out[index]
  if (slot && slot.kind === kind) out[index] = { kind, text: slot.text + delta }
  else if (!slot) out.push({ kind, text: delta })
  else out.splice(index, 0, { kind, text: delta })
  return out
}

/** The turn with tool call `old` replaced by `view`, in the map and in the part showing it. */
function withTool(live: LiveTurn, old: ToolView, view: ToolView): LiveTurn {
  const tools = new Map(live.tools).set(view.id, view)
  const at = live.messages.findLastIndex(m => m.parts.some(p => p.kind === 'tool' && p.call === old))
  if (at < 0) return { messages: live.messages, tools }
  const messages = [...live.messages]
  const m = messages[at]!
  messages[at] = { id: m.id, parts: m.parts.map((p): Part => (p.kind === 'tool' && p.call === old ? { kind: 'tool', call: view } : p)) }
  return { messages, tools }
}

/** Apply one frame without touching `live`: only the message, part and tool call the frame
 *  changes are copied, so everything else keeps its identity (and its rendering). Undefined
 *  when the frame doesn't change the live view. */
export function applyFrame(live: LiveTurn, f: Frame): LiveTurn | undefined {
  switch (f.type) {
    case 'message_update': {
      const ev = f.assistantMessageEvent
      if (!ev.delta || (ev.type !== 'text_delta' && ev.type !== 'thinking_delta')) return undefined
      const kind = ev.type === 'text_delta' ? 'text' : 'thinking'
      const at = live.messages.findIndex(x => x.id === f.messageId)
      const messages = [...live.messages]
      if (at < 0) messages.push({ id: f.messageId, parts: appendDelta([], kind, ev.delta, ev.contentIndex) })
      else messages[at] = { id: f.messageId, parts: appendDelta(messages[at]!.parts, kind, ev.delta, ev.contentIndex) }
      return { messages, tools: live.tools }
    }
    case 'tool_execution_start': {
      const view: ToolView = { id: f.toolCallId, name: f.toolName, args: f.args, intent: f.intent, status: 'running' }
      const part: Part = { kind: 'tool', call: view }
      const last = live.messages.at(-1)
      const messages = last
        ? [...live.messages.slice(0, -1), { id: last.id, parts: [...last.parts, part] }]
        : [{ id: `tool-${f.toolCallId}`, parts: [part] }]
      return { messages, tools: new Map(live.tools).set(f.toolCallId, view) }
    }
    case 'tool_execution_update': {
      const old = live.tools.get(f.toolCallId)
      return old && withTool(live, old, { ...old, result: f.partialResult })
    }
    case 'tool_execution_end': {
      const old = live.tools.get(f.toolCallId)
      return old && withTool(live, old, { ...old, result: f.result, status: f.isError ? 'error' : 'done' })
    }
    default:
      return undefined
  }
}

/** omp's tool approvals are `select` dialogs titled `Allow tool: <name>`. The host tags each with
 *  its call id from the bridge's note; one without a tag (an older bridge) attaches to the newest
 *  running call of that tool that has none yet. Keyed by call id. */
export function approvalsByCall(dialogs: readonly Dialog[], tools: Iterable<ToolView>): Map<string, ApprovalDialog> {
  const running = [...tools].filter(t => t.status === 'running').reverse()
  const out = new Map<string, ApprovalDialog>()
  const selects = dialogs.filter((d): d is ApprovalDialog => d.method === 'select')
  for (const d of selects) {
    if (d.approval && running.some(t => t.id === d.approval!.toolCallId)) out.set(d.approval.toolCallId, d)
  }
  for (const d of selects) {
    if (d.approval) continue
    const tool = approvalTool(d)
    const call = tool && running.find(t => t.name === tool && !out.has(t.id))
    if (call) out.set(call.id, d)
  }
  return out
}
