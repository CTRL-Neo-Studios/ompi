import { z } from 'zod'
import type { Session } from '~/composables/useSession'
import type { HostApi } from './host'
import type { Entry } from './schema'
import { EntriesPage, SessionPage } from './schema'
import { activePath, textOf } from './transcript'
import type { Tree } from './transcript'

export interface InterruptedTurn {
  leaf: string
  prompt: string
  entry: string
  model?: string
  kind: 'pending' | 'length' | 'tools' | 'results'
}

/** omp records a process exit with the same stopReason as a user Stop. */
export function isInterruptedAbort(entry: Entry | undefined): boolean {
  return entry?.type === 'message' && entry.message.role === 'assistant' && entry.message.stopReason === 'aborted'
    && entry.message.errorMessage === 'Previous OMP process exited before completing the turn.'
}

/** Startup can append session_activation after the last message. Only that branch, and never
 *  a prompt from before Clear, can be continued. An incomplete batch needs real restoration. */
export function interruptedTurn(tree: Tree, leaf: string | null): InterruptedTurn | undefined {
  if (!leaf) return
  const path = activePath(tree, leaf)
  const last = path.findLast(e => e.type === 'message' || e.type === 'reset_boundary')
  if (!last || last.type !== 'message') return
  const m = last.message
  if (m.role !== 'user' && m.role !== 'assistant' && m.role !== 'toolResult') return
  const crash = isInterruptedAbort(last)
  if (m.role === 'assistant' && !crash && (m.stopReason === 'aborted' || m.stopReason === 'error'
    || (m.stopReason !== 'length' && !m.content.some(b => b.type === 'toolCall')))) return

  const prompt = path.findLast(e => e.type === 'reset_boundary' || (e.type === 'message' && e.message.role === 'user'))
  if (prompt?.type !== 'message' || prompt.message.role !== 'user') return
  if (crash && m.role === 'assistant') {
    // Exit recovery may also have closed a tool with a synthetic result. Don't mistake that
    // for a complete batch. Only a directly unanswered user prompt is safe to continue.
    const previous = path.findLast(e => e !== last && e.type === 'message')
    return { leaf, prompt: textOf(prompt.message.content), entry: last.id, model: `${m.provider}/${m.model}`, kind: previous === prompt ? 'pending' : 'tools' }
  }
  let kind: InterruptedTurn['kind'] = m.role === 'user' ? 'pending' : 'length'
  let model: string | undefined
  const results = new Set<string>()
  for (let i = path.lastIndexOf(last); i >= 0; i--) {
    const e = path[i]!
    // Clear keeps the model. Only the model lookup may cross the context boundary.
    if (m.role === 'user' && e.type === 'model_change' && !e.role) {
      model = e.model
      break
    }
    if (e === prompt && m.role !== 'user') break
    if (e.type !== 'message') continue
    if (e.message.role === 'toolResult') results.add(e.message.toolCallId)
    if (e.message.role !== 'assistant') continue
    if (m.role !== 'user') {
      if (e.message.stopReason === 'aborted' || e.message.stopReason === 'error') return
      const calls = e.message.content.filter(b => b.type === 'toolCall')
      if (calls.length) kind = calls.every(c => results.has(c.id)) ? 'results' : 'tools'
      else if (m.role === 'toolResult') return
    }
    if (e.message.provider && e.message.model) {
      model = `${e.message.provider}/${e.message.model}`
      break
    }
    if (m.role !== 'user') break
  }
  if (m.role === 'toolResult' && kind === 'length') return
  return { leaf, prompt: textOf(prompt.message.content), entry: last.id, model, kind }
}

export interface RecoveryReview extends InterruptedTurn { file: string, id: string, handle?: number }

// The display parser tolerates missing fields. A continuation can't safely assume missing means idle.
const State = z.object({
  sessionId: z.string(), sessionFile: z.string(),
  model: z.object({ provider: z.string(), id: z.string() }),
  isStreaming: z.boolean(), isCompacting: z.boolean(), isSettled: z.boolean(), hasPendingAsyncWork: z.boolean(),
  queuedMessageCount: z.number(), queuedMessages: z.object({ steering: z.array(z.unknown()), followUp: z.array(z.unknown()), liveSteered: z.number().optional() }),
})

const busy = 'Wait for the session to be idle, with no pending or scheduled input.'
const changed = 'The session changed. Review the latest turn before continuing.'

/** No fallback to prompt, provider selection or retry. The admission response needn't carry data. */
export async function continueInterrupted(
  s: Session, review: RecoveryReview, active: () => boolean,
  api: Pick<HostApi, 'request' | 'sessionPage'> & { checkOwner(handle: number, file: string): Promise<void> },
): Promise<void> {
  if (s.controlBusy.value) throw new Error(busy)
  const { handle, file, id, leaf, model } = review
  if (handle === undefined || !model || review.kind === 'tools') throw new Error('This turn cannot be continued without restoring the missing work.')
  function check() {
    const info = s.state.value
    if (!active() || s.handle.value !== handle || s.sessionFile.value !== file || info?.sessionId !== id
      || s.leafId.value !== leaf || s.entries.value.at(-1)?.id !== leaf || `${info.model?.provider}/${info.model?.id}` !== model) throw new Error(changed)
    if (s.readOnly.value || s.phase.value !== 'idle' || !s.settled.value || s.admitting.value || s.submitting.value
      || s.pendingPrompt.value || s.shellRunning.value || s.compacting.value || s.retry.value || s.dialogs.value.length
      || s.pendingPlan.value || s.scheduled.value.length || s.jobs.value.running.length || s.activeAgents.value.length
      || s.queue.value?.steering.length || s.queue.value?.followUp.length || (s.loop.value && !s.loop.value.paused)) throw new Error(busy)
  }
  s.controlBusy.value = true
  try {
    check()
    const models = await s.models()
    if (!models.some(m => `${m.provider}/${m.id}` === model)) throw new Error(`${model} isn't available. No other model was chosen.`)
    check()
    await api.checkOwner(handle, file)
    const [saved, current] = await Promise.all([
      api.sessionPage(file, undefined, 1),
      api.request(handle, { type: 'get_entries', since: leaf }, EntriesPage),
    ])
    const latest = SessionPage.parse(saved).entries.at(-1)
    if (current.leafId !== leaf || current.entries.length || z.object({ id: z.string() }).parse(latest).id !== leaf) throw new Error(changed)
    const state = await api.request(handle, { type: 'get_state' }, State)
    if (state.sessionId !== id || state.sessionFile !== file || `${state.model.provider}/${state.model.id}` !== model) throw new Error(changed)
    if (state.isStreaming || state.isCompacting || !state.isSettled || state.hasPendingAsyncWork || state.queuedMessageCount
      || state.queuedMessages.steering.length || state.queuedMessages.followUp.length || state.queuedMessages.liveSteered) throw new Error(busy)
    check()
    await api.request(handle, { type: 'resume' })
  }
  finally {
    s.controlBusy.value = false
  }
}
