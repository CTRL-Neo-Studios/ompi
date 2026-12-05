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

function messageFor(live: LiveTurn, id: string): LiveMessage {
  let m = live.messages.find(x => x.id === id)
  if (!m) {
    m = { id, parts: [] }
    live.messages.push(m)
  }
  return m
}

/** Text and thinking deltas carry `contentIndex`: one part per content block. */
function appendDelta(m: LiveMessage, kind: 'text' | 'thinking', delta: string, index: number | undefined): void {
  if (index === undefined) {
    const last = m.parts.at(-1)
    if (last && last.kind === kind) last.text += delta
    else m.parts.push({ kind, text: delta })
    return
  }
  while (m.parts.length < index) m.parts.push({ kind: 'text', text: '' })
  const slot = m.parts[index]
  if (slot && slot.kind === kind) slot.text += delta
  else if (!slot) m.parts.push({ kind, text: delta })
  else m.parts.splice(index, 0, { kind, text: delta })
}

/** Apply one frame. Returns true when the live view changed. */
export function applyFrame(live: LiveTurn, f: Frame): boolean {
  switch (f.type) {
    case 'message_update': {
      const ev = f.assistantMessageEvent
      if (!ev.delta || (ev.type !== 'text_delta' && ev.type !== 'thinking_delta')) return false
      appendDelta(messageFor(live, f.messageId), ev.type === 'text_delta' ? 'text' : 'thinking', ev.delta, ev.contentIndex)
      return true
    }
    case 'tool_execution_start': {
      const view: ToolView = { id: f.toolCallId, name: f.toolName, args: f.args, intent: f.intent, status: 'running' }
      live.tools.set(f.toolCallId, view);
      (live.messages.at(-1) ?? messageFor(live, `tool-${f.toolCallId}`)).parts.push({ kind: 'tool', call: view })
      return true
    }
    case 'tool_execution_update': {
      const view = live.tools.get(f.toolCallId)
      if (!view) return false
      view.result = f.partialResult
      return true
    }
    case 'tool_execution_end': {
      const view = live.tools.get(f.toolCallId)
      if (!view) return false
      view.result = f.result
      view.status = f.isError ? 'error' : 'done'
      return true
    }
    default:
      return false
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
