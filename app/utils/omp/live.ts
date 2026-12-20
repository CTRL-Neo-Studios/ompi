// In-progress assistant output built from streaming frames. It's dropped once the turn's
// persisted entries arrive (`get_entries {since}`), so it only has to look right, not be durable.
import type { Frame } from './frames'
import type { Dialog } from './schema'
import { approvalTool, isApproval } from './requests'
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

/** A string field of a tool call's arguments as far as the model has written them, from their
 *  JSON so far; `complete` once its closing quote has arrived. */
export function draftField(json: string, key: string): { text: string, complete: boolean } | undefined {
  const m = new RegExp(`"${key}"\\s*:\\s*"`).exec(json)
  if (!m) return undefined
  let rest = json.slice(m.index + m[0].length)
  const end = /^(?:[^"\\]|\\.)*"/.exec(rest)
  if (end) return { text: JSON.parse(`"${end[0]}`) as string, complete: true }
  // Cut an escape the next delta finishes: an odd run of backslashes, or a short `\u`.
  if ((/\\+$/.exec(rest)?.[0].length ?? 0) % 2) rest = rest.slice(0, -1)
  rest = rest.replace(/(^|[^\\])\\u[0-9a-f]{0,3}$/i, '$1')
  try {
    return { text: JSON.parse(`"${rest}"`) as string, complete: false }
  }
  catch {
    return undefined
  }
}

/** The end of a string field being written: its last `max` lines, and how many lines it has so
 *  far. Only the end is unescaped, so following a long write costs little per delta. A `\\n`
 *  in the text (a backslash, then `n`) counts as a line break here. */
export function draftTail(json: string, key: string, max: number): { text: string, lines: number } | undefined {
  const m = new RegExp(`"${key}"\\s*:\\s*"`).exec(json)
  if (!m) return undefined
  const start = m.index + m[0].length
  let lines = 1
  for (let i = json.indexOf('\\n', start); i >= 0; i = json.indexOf('\\n', i + 2)) lines++
  let from = start
  for (let k = 0, i = json.length; k < max; k++) {
    i = json.lastIndexOf('\\n', i - 1)
    if (i < start) {
      from = start
      break
    }
    from = i + 2
  }
  return { text: max ? (draftField(`"${key}":"${json.slice(from)}`, key)?.text ?? '') : '', lines }
}

/** Apply one frame without touching `live`: only the message, part and tool call the frame
 *  changes are copied, so everything else keeps its identity (and its rendering). Undefined
 *  when the frame doesn't change the live view. */
export function applyFrame(live: LiveTurn, f: Frame): LiveTurn | undefined {
  switch (f.type) {
    case 'message_update': {
      const ev = f.assistantMessageEvent
      // A `write` shows while the model writes it (an artifact's card and stage follow its
      // content); other tool calls appear when they start running.
      if (ev.type === 'toolcall_start' || ev.type === 'toolcall_delta') {
        const block = ev.contentIndex === undefined ? undefined : ev.partial?.content[ev.contentIndex]
        if (!block?.id) return undefined
        const old = live.tools.get(block.id)
        if (!old) {
          if (ev.type !== 'toolcall_start' || block.name !== 'write') return undefined
          const view: ToolView = { id: block.id, name: 'write', args: {}, status: 'running', draft: ev.delta ?? '' }
          const at = live.messages.findIndex(x => x.id === f.messageId)
          const messages = [...live.messages]
          const parts = at < 0 ? [] : [...messages[at]!.parts]
          parts.splice(Math.min(ev.contentIndex!, parts.length), 0, { kind: 'tool', call: view })
          if (at < 0) messages.push({ id: f.messageId, parts })
          else messages[at] = { id: f.messageId, parts }
          return { messages, tools: new Map(live.tools).set(block.id, view) }
        }
        if (old.draft === undefined || !ev.delta) return undefined
        const draft = old.draft + ev.delta
        const path = old.args.path === undefined ? draftField(draft, 'path') : undefined
        return withTool(live, old, { ...old, draft, ...(path?.complete && { args: { path: path.text } }) })
      }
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
      // A write shown as a draft becomes the running call in its place.
      const draft = live.tools.get(f.toolCallId)
      if (draft) return withTool(live, draft, view)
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

/** Reserve exact matches before pairing older, id-less approvals with the newest free row by title.
 *  Calls inside eval or bash have no execution row of their own; their parent waits for them. */
export function approvalsByCall(dialogs: readonly Dialog[], tools: Iterable<ToolView>): Map<string, ApprovalDialog> {
  const running = [...tools].filter(t => t.status === 'running').reverse()
  const out = new Map<string, ApprovalDialog>()
  const unlinked: ApprovalDialog[] = []
  for (const d of dialogs) {
    if (!isApproval(d)) continue
    const id = d.parentToolCallId ?? d.toolCallId ?? (typeof d.approval === 'object' ? d.approval.toolCallId : undefined)
    if (id === undefined) unlinked.push(d)
    else if (!out.has(id) && running.some(t => t.id === id)) out.set(id, d)
  }
  for (const d of unlinked) {
    const tool = approvalTool(d)
    const call = tool && running.find(t => t.name === tool && !out.has(t.id))
    if (call) out.set(call.id, d)
  }
  return out
}
