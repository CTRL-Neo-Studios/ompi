import type { z } from 'zod'
import { useTabs } from '~/composables/useTabs'
import { host, type RequestOptions } from '~/utils/omp/host'
import { composer, feeds, nextFrame, painted, round, type RunConfig } from './probe'

/** `queue-actions@t40`: real controls, admission and reducer, with only the generated
 *  session's RPC peer replaced. Timings include local frame delivery, never a model. */
export async function queueActions(current: RunConfig, detail: Record<string, unknown>): Promise<void> {
  const tabs = useTabs()
  const s = tabs.activeSession.value
  const file = current.open?.file
  const handle = s?.handle.value
  const feed = handle !== undefined && feeds.get(handle)
  if (!s || !feed || !file || s.sessionFile.value !== file || !current.name.startsWith('queue-actions@t40')
    || s.streaming.value || s.drafting.value || s.hasControlDrafts.value || s.dialogs.value.length || !s.queueSupported.value
    || s.queue.value?.followUp.length || s.queue.value?.steering.length
    || !(await host.sessionList()).some(m => m.file === file && m.title === 'perf 40 turns')) throw new Error('Expected an idle generated t40 with queue support')

  const box = composer()
  const island = box.el.closest<HTMLElement>('.island')
  const slot = island?.querySelector<HTMLElement>('.slot')
  if (!island || !slot || (current.markdown !== undefined && box.el.matches('.ProseMirror') !== current.markdown)) throw new Error('Wrong queue editor or missing request slot')
  const buttons = (root: Element, label: string) => [...root.querySelectorAll('button')].filter(b => b.textContent.trim() === label)
  const button = (root: Element, label: string) => {
    const b = buttons(root, label).find(b => b.offsetParent && !b.disabled)
    if (!b) throw new Error(`No usable ${label} button`)
    return b
  }
  const rows = () => island.querySelectorAll<HTMLElement>('.queue-shelf li')
  const stop = () => island.querySelector<HTMLButtonElement>('button[aria-label="Stop and take back queued messages"]:enabled')
  const ready = () => !s.controlBusy.value && !s.admitting.value
  const focused = () => document.activeElement === box.el
  const ms: Record<string, number> = {}
  let unexpected = ''
  const measure = async (name: string, action: () => void, done: () => boolean) => {
    const start = performance.now()
    action()
    ms[name] = round(await painted(start, () => {
      if (unexpected || s.queueWarning.value) throw new Error(`${name}: ${unexpected || s.queueWarning.value}`)
      if (tabs.activeSession.value !== s || s.handle.value !== handle || !box.el.isConnected || !document.hasFocus()) throw new Error(`${name}: lost window, session or editor`)
      return done()
    }, `${name}: expected UI state not painted`))
  }

  const { request, send } = host
  const messages = ['Repeat', 'Later', 'Repeat', 'Revise']
  let sent = 0
  let steering: string[] = []
  let followUp: string[] = []
  let stopped = false
  const update = () => feed({ type: 'queue_update', steering, followUp })
  const reject = (type: unknown): never => {
    unexpected = `Unexpected fixture RPC: ${type}`
    throw new Error('Unexpected fixture RPC')
  }
  host.request = async <T>(h: number, command: object, schema?: z.ZodType<T>, opts?: RequestOptions) => {
    if (h !== handle) return request(h, command, schema, opts)
    const { type, message, streamingBehavior, queue } = command as Record<string, unknown>
    let reply: unknown
    if (type === 'get_state') reply = { ...s.state.value, isStreaming: !stopped, queuedMessages: { steering, followUp } }
    else if (typeof type === 'string' && type.startsWith('get_')) return request(h, command, schema, opts)
    else if (type === 'prompt') {
      if (typeof message === 'string' && message.startsWith('/ompi ')) {
        const { op } = JSON.parse(atob(message.slice(6).replaceAll('-', '+').replaceAll('_', '/')))
        if (['services', 'git.status', 'git.conflicts', 'modes', 'browser.tabs'].includes(op)) return request(h, command, schema, opts)
        if (op === 'predict' || op === 'recap') throw new Error('No side turn in the queue fixture')
        return reject(op)
      }
      if (typeof message !== 'string' || message !== messages[sent] || streamingBehavior !== 'followUp') return reject(type)
      sent++
      followUp = [...followUp, message]
      update()
      reply = { agentInvoked: true }
    }
    else if (type === 'remove_queued_message' || type === 'promote_queued_message') {
      const edit = type === 'remove_queued_message'
      const i = typeof message === 'string' ? followUp.indexOf(message) : -1
      if (i < 0 || (edit && queue !== 'followUp')) return reject(type)
      if (!edit) steering = [...steering, followUp[i]!]
      followUp = followUp.toSpliced(i, 1)
      update()
      reply = edit ? { removed: true } : { promoted: true }
    }
    else if (type === 'abort_and_restore_queue' && !stopped) {
      stopped = true
      reply = { steering: steering.map(text => ({ text })), followUp: followUp.map(text => ({ text })) }
      steering = []
      followUp = []
      update()
      feed({ type: 'agent_end' })
      feed({ type: 'session_settled' })
    }
    else return reject(type)
    return schema ? schema.parse(reply) : reply as T
  }
  let answered = false
  let timedOutAt = 0
  host.send = async (h, frame) => {
    if (h !== handle) return send(h, frame)
    const { type, id, data, timedOut, cancelled } = frame as Record<string, unknown>
    if (type !== 'extension_ui_response') return reject(type)
    if (id === 'perf-queue-other' && !answered && !cancelled && data && typeof data === 'object' && 'pick' in data && data.pick === 'Custom') answered = true
    else if (id === 'perf-queue-timeout' && answered && !timedOutAt && timedOut === true && cancelled === true && !data) timedOutAt = performance.now()
    else return reject(type)
  }

  try {
    await measure('start', () => feed({ type: 'agent_start' }), () => s.streaming.value && focused())
    for (const [i, message] of messages.entries()) {
      box.insert(message)
      await nextFrame()
      const enqueue = island.querySelector<HTMLButtonElement>('button[aria-label="Queue message"]:enabled')
      if (!enqueue?.offsetParent || s.draft.text.value !== message) throw new Error('Queue input lost or unavailable')
      await measure(`queue${i + 1}`, () => enqueue.click(), () => ready() && focused() && !s.drafting.value && sent === i + 1
        && (i === 0 ? rows().length === 1 : !!island.querySelector(`[aria-label="Show all ${i + 1} queued messages"]`)))
    }
    const draft = 'Keep this draft'
    box.insert(draft)
    await nextFrame()
    const expand = island.querySelector<HTMLButtonElement>('.queue-shelf [aria-expanded="false"]')
    if (!expand || !stop()?.offsetParent) throw new Error('Queue or Stop unavailable')
    await measure('expand', () => expand.click(), () => rows().length === 4)
    const duplicate = rows()[2]!
    if (!buttons(duplicate, 'Duplicate').length || buttons(duplicate, 'Edit').length || buttons(duplicate, 'Send now').length) throw new Error('Ambiguous duplicate actions')
    for (const [i, index] of [0, 2].entries()) {
      const edit = button(rows()[index]!, 'Edit')
      await measure(`edit${i + 1}`, () => edit.click(), () => ready() && rows().length === 3 - i && s.takenBack.value.length === i + 1)
      if (s.draft.text.value !== draft || !stop()?.offsetParent) throw new Error('Edit replaced the draft or lost Stop')
    }
    const summary = [...island.querySelectorAll('summary')].find(el => el.textContent.includes('Taken back'))
    if (!summary || s.takenBack.value.map(r => r.text).join() !== 'Repeat,Revise') throw new Error('Wrong withdrawals')
    summary.click()
    await nextFrame()
    const append = button(summary.parentElement!, 'Append')
    const combined = `${draft}\n\nRepeat`
    await measure('append', () => append.click(), () => focused() && s.draft.text.value === combined && s.takenBack.value.length === 1)
    summary.click()
    const promote = button(rows()[1]!, 'Send now')
    await measure('sendNow', () => promote.click(), () => ready() && !!rows()[0]?.textContent.includes('Steering'))
    if (s.queue.value?.steering.join() !== 'Repeat' || s.queue.value.followUp.join() !== 'Later' || !s.streaming.value) throw new Error('Send now reordered the queue or interrupted the turn')

    const html = '<form><fieldset><legend>Pick one</legend><label><input required type="radio" name="pick" value="a">A</label><label><input type="radio" name="pick" value="b">B</label></fieldset></form>'
    const form = { type: 'extension_ui_request', method: 'form', html }
    const open = () => slot.classList.contains('open') && slot.offsetHeight > 0 && !!slot.querySelector('.qopt')
    const closed = () => !slot.offsetHeight && !s.dialogs.value.length
    await measure('form', () => feed({ ...form, id: 'perf-queue-other' }), open)
    if (!focused() || !stop()?.offsetParent) throw new Error('Question stole draft focus or hid Stop')
    const other = slot.querySelector<HTMLButtonElement>('.qopt:last-child')
    const submit = slot.querySelector<HTMLButtonElement>('.qfoot button:last-child')
    if (!other?.textContent.includes('Other') || !submit?.textContent.includes('Submit')) throw new Error('Missing Other or Submit')
    await measure('other', () => other.click(), () => other.ariaPressed === 'true' && !!slot.querySelector('input[aria-label="Your answer"]:focus'))
    await measure('validation', () => submit.click(), () => !answered && !!slot.querySelector('[role="alert"]')?.textContent.includes('Required'))
    const input = slot.querySelector<HTMLInputElement>('input[aria-label="Your answer"]')!
    await measure('correct', () => {
      input.value = 'Custom'
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }, () => !slot.querySelector('[role="alert"]'))
    await measure('submit', () => submit.click(), () => answered && !slot.classList.contains('open') && focused())
    await painted(performance.now(), closed, 'Form did not close')
    const timeout = 600
    const start = performance.now()
    await measure('timedForm', () => feed({ ...form, id: 'perf-queue-timeout', timeout }), open)
    if (!focused()) throw new Error('Timed form stole focus')
    await painted(start, () => !!timedOutAt && !slot.classList.contains('open'), 'Missing timeout response')
    if (timedOutAt - start < timeout - 1) throw new Error('Question timed out early')
    ms.timeoutDismiss = round(performance.now() - timedOutAt)
    await painted(start, closed, 'Timed form did not close')
    const interrupt = stop()
    if (!interrupt?.offsetParent || !focused()) throw new Error('Timeout lost Stop or draft focus')
    await measure('stop', () => interrupt.click(), () => stopped && ready() && !s.streaming.value && !rows().length && focused())
    if (s.takenBack.value.map(r => `${r.queue}:${r.text}`).join() !== 'followUp:Revise,steering:Repeat,followUp:Later'
      || s.draft.text.value !== combined || s.dialogs.value.length || s.pendingPrompt.value || sent !== messages.length) throw new Error('Stop lost or reordered queued input or changed the draft')
    Object.assign(detail, { queuePass: true, queueMs: ms })
  }
  finally {
    try {
      // Disarm pending fixture timeouts and avoid the unsaved-work modal even on failure.
      host.send = async (h, frame) => h === handle ? undefined : send(h, frame)
      for (const dialog of s.dialogs.value) {
        if (dialog.id.startsWith('perf-queue-')) await s.answer(dialog, { cancelled: true })
      }
      s.clearDraft()
      for (const item of s.takenBack.value) s.useRecovered(item, 'discard')
      await nextFrame()
    }
    finally {
      host.request = request
      host.send = send
    }
  }
}
