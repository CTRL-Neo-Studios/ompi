// bun test app/composables
// The session lifecycle against an in-memory host. The bridge's `/ompi` prompts are answered
// with notify frames, as the real bridge extension does.
import { describe, expect, test } from 'bun:test'
import { watch } from 'vue'
import type { z } from 'zod'
import type { HostApi, Opened } from '~/utils/omp/host'
import type { Phase } from '~/utils/omp/types'
import { OwnershipError } from '~/utils/omp/ownership'
import { continueInterrupted, interruptedTurn } from '~/utils/omp/recovery'
import { createSession } from './useSession'
import { runPlan } from '~/utils/omp/slash'
import { queueRows } from '~/utils/omp/queue'

interface Options {
  opened?: Partial<Opened>
  status?: Phase
  hello?: { plan?: { enabled: boolean, planFilePath?: string } } | Error
  entries?: (cmd: Record<string, unknown>) => Promise<unknown>
  state?: () => Promise<unknown>
  replies?: Record<string, (cmd: Record<string, unknown>) => unknown>
  promptReply?: { agentInvoked: boolean }
  /** The session file's entries, one line each, oldest first. */
  file?: unknown[]
  /** How many bytes each line of `file` counts as (pages are cut by bytes). */
  lineBytes?: number
  /** Command types that fail. */
  fail?: string[]
  /** omp started without ompi's bridge: no `/ompi` command. */
  noBridge?: boolean
  /** Fail the `at`-th call to the host, counting every method from 1 (plans/W26 §3.4). */
  fault?: { at: number, how: Fault }
}

/** How a call fails: refused at once; refused when the host's own bound runs out (every host
 *  call has one: 60 s for a request or a start, 7 s for a close; the rest answer at once);
 *  answered, then the process ends; or the process ends before it answers. */
type Fault = 'refuse' | 'timeout' | 'late' | 'end'

function fakeHost(o: Options = {}) {
  let deliver: ((raw: unknown) => void) | undefined
  let notifySeq = 0
  const calls: string[] = []
  const prompts: Record<string, unknown>[] = []
  const scopes: { scope: string, planning: boolean }[] = []
  const requests: Record<string, unknown>[] = []
  /** `>type` when a request is sent, `<type` when it is answered. */
  const log: string[] = []
  const pages: { before?: number, maxBytes?: number }[] = []
  const ops: string[] = []

  const answer: Record<string, (cmd: Record<string, unknown>) => unknown> = {
    get_entries: cmd => (o.entries ? o.entries(cmd) : { entries: [], leafId: null }),
    get_state: () => (o.state ? o.state() : { sessionId: 's1' }),
    navigate_tree: cmd => ({ cancelled: false, ...(cmd.entryId === 'u1' ? { editorText: 'first question' } : {}) }),
    set_label: () => undefined,
    set_session_name: () => undefined,
    set_model: () => undefined,
    fork: () => ({ cancelled: o.fail?.includes('fork-cancel') ?? false }),
    get_available_commands: () => ({
      commands: o.noBridge
        ? []
        : [
            { name: 'ompi', source: 'extension' },
            { name: 'review', source: 'custom' },
            { name: 'reload', source: 'builtin', aliases: ['refresh'] },
          ],
    }),
    prompt(cmd) {
      const message = String(cmd.message)
      if (!message.startsWith('/ompi ')) {
        prompts.push(cmd)
        return o.promptReply
      }
      const req = JSON.parse(Buffer.from(message.slice(6), 'base64url').toString('utf8')) as { req: string, op: string }
      ops.push(req.op)
      if (req.op === 'hello' && o.hello instanceof Error) throw o.hello
      const reply = req.op === 'hello'
        ? { ok: true, capabilities: { plan: true, editAssistant: true, context: false, modes: true }, plan: { enabled: false }, ...(o.hello as object) }
        : req.op === 'mode.set'
          ? { ok: true, mode: 'set' }
          : { ok: true, plan: { enabled: req.op === 'plan.enter' } }
      queueMicrotask(() => deliver?.({ type: 'extension_ui_request', id: `n${++notifySeq}`, method: 'notify', message: `ompi:${JSON.stringify({ req: req.req, ...reply })}` }))
      return undefined
    },
  }

  const api: HostApi = {
    async open() {
      calls.push('open')
      return { handle: calls.filter(c => c === 'open').length, reattached: false, scope: 'write', planning: false, ...o.opened }
    },
    async close() {
      calls.push('close')
    },
    status: async handle => ({ handle, phase: o.status ?? 'idle', needsInput: false, sessionFile: null, exit: null }),
    async attach(_h, onFrame) {
      deliver = onFrame
    },
    setVisible: async () => undefined,
    refreshFile: async () => undefined,
    readPlan: async () => '',
    // Whole lines read backwards from `before`, at least one, as `session_page` does.
    async sessionPage(_file, before, maxBytes = 4 * 1024 * 1024) {
      pages.push({ before, maxBytes })
      const lines = o.file ?? []
      const bytes = o.lineBytes ?? 1000
      const end = before === undefined ? lines.length : before / bytes
      let start = end
      while (start > 0 && (start === end || (end - start + 1) * bytes <= maxBytes)) start--
      return { entries: lines.slice(start, end), start: start * bytes, size: lines.length * bytes }
    },
    async setScope(_key, scope, planning) {
      scopes.push({ scope, planning })
    },
    send: async () => undefined,
    request: (async (_h: number, command: Record<string, unknown>, schema?: z.ZodType) => {
      requests.push(command)
      log.push(`>${String(command.type)}`)
      if (o.fail?.includes(String(command.type))) throw new Error(`${String(command.type)} failed`)
      const respond = o.replies?.[String(command.type)] ?? answer[String(command.type)]
      const data = await (respond?.(command) ?? {})
      log.push(`<${String(command.type)}`)
      return schema ? schema.parse(data) : data
    }) as HostApi['request'],
  }
  const count = (type: string) => requests.filter(r => r.type === type).length
  /** Processes that have ended, which refuse every call; each call made, by method (a request
   *  by its command type), in order; and who hears an end. */
  const ended = new Set<number>()
  const trail: string[] = []
  /** `faulted`: the fault took effect (answering, then ending, a call with no process is none). */
  const out = { api, calls, prompts, scopes, requests, ops, log, pages, count, trail, ended, faulted: false, exited: undefined as ((handle: number) => void) | undefined, frame: (raw: unknown) => deliver?.(raw) }
  for (const [k, f] of Object.entries(api) as [string, (...a: unknown[]) => Promise<unknown>][]) {
    (api as Record<string, unknown>)[k] = async (...args: unknown[]) => {
      trail.push(k === 'request' ? `request ${String((args[1] as { type?: unknown }).type)}` : k)
      const how = o.fault?.at === trail.length ? o.fault.how : undefined
      const held = typeof args[0] === 'number' ? args[0] : undefined
      if (held !== undefined && ended.has(held) && k !== 'close') throw new Error('session process exited before replying')
      if (how) out.faulted = how !== 'late'
      if (how === 'refuse') throw new Error(`${k} refused`)
      if (how === 'timeout') {
        await new Promise(r => setTimeout(r, 50))
        throw new Error(`omp did not answer ${k} within 60 s`)
      }
      const end = (handle?: number) => {
        if (handle === undefined) return
        out.faulted = true
        ended.add(handle)
        out.exited?.(handle)
      }
      if (how === 'end') {
        end(held)
        throw new Error(k === 'open' ? 'omp exited before it was ready' : 'session process exited before replying')
      }
      const r = await f(...args)
      if (how === 'late') end(held ?? (r as { handle?: number } | undefined)?.handle)
      return r
    }
  }
  return out
}

const target = { cwd: '/work/project', workspaceId: 'ws' }
const settle = () => new Promise(r => setTimeout(r, 5))
const delta = (messageId: string, text: string) => ({
  type: 'message_update', messageId, assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: text },
})

test('a reattached approval can answer during startup; a cancelled card cannot answer a later request with the same id', async () => {
  const reading = Promise.withResolvers<unknown>()
  const attached = Promise.withResolvers<undefined>()
  const h = fakeHost({ opened: { reattached: true }, state: () => reading.promise })
  const sent: unknown[] = []
  h.api.send = async (_handle, frame) => {
    sent.push(frame)
  }
  const attach = h.api.attach
  const request = { type: 'extension_ui_request', method: 'select', id: 'd', title: 'Allow tool: eval', options: ['Approve', 'Deny'] }
  h.api.attach = async (handle, receive) => {
    await attach(handle, receive)
    receive(request)
    receive(request)
    attached.resolve(undefined)
  }
  const s = createSession(target, 'write', 'reattach', h.api)
  const starting = s.start()
  await attached.promise
  await settle()
  expect(s.dialogs.value).toHaveLength(1)
  const old = s.dialogs.value[0]!
  await s.answer(old, { value: 'Deny' })
  expect(s.dialogs.value).toEqual([])
  reading.resolve({ sessionId: 'original' })
  await starting
  h.frame(request)
  await settle()
  const cancelled = s.dialogs.value[0]!
  h.frame({ type: 'extension_ui_request', method: 'cancel', id: 'cancel', targetId: request.id })
  h.frame({ ...request, title: 'Allow tool: write' })
  await settle()
  await expect(s.answer(cancelled, { value: 'Approve' })).rejects.toThrow('no longer waiting')
  expect(s.dialogs.value).toMatchObject([{ title: 'Allow tool: write' }])
  expect(sent).toEqual([{ type: 'extension_ui_response', id: 'd', value: 'Deny' }])
})

test('moving a folder waits for nested editors and refuses conflicts or failed saves', async () => {
  const h = fakeHost({ state: async () => ({ sessionId: 's1', sessionFile: '/session.jsonl' }) })
  const actions: string[] = []
  h.api.artifactOrganize = async (_, action) => {
    actions.push(action)
    return []
  }
  const s = createSession(target, 'write', 'move', h.api)
  await s.start()
  const table = 'old/a.csv'
  s.artifactSaves.set(table, async () => {
    actions.push('failed')
  })
  const move = () => s.organizeArtifact('move', 'old', 'new')
  await expect(move()).rejects.toThrow('Resolve unsaved edits')
  s.artifactSaves.set(table, async () => {
    actions.push('commit cell')
    s.artifactSaves.delete(table)
    s.artifactConflicts.add(table)
  })
  await expect(move()).rejects.toThrow('Resolve unsaved edits')
  s.artifactConflicts.clear()
  await move()
  expect(actions).toEqual(['failed', 'commit cell', 'move'])
  await s.stop()
})

describe('live queue and draft recovery', () => {
  const opened = { ompVersion: '19.8.6' }
  const image = { type: 'image' as const, mimeType: 'image/png', data: 'AA==' }
  const queuedMessages = { steering: [], followUp: ['repeat', 'repeat'] }
  const state = async () => ({ sessionId: 's1', queuedMessages })

  const active = () => true

  test('a cold start reserves the first submission without locking the editor or switching destinations', async () => {
    const starting = Promise.withResolvers<unknown>()
    const h = fakeHost({ opened, state: () => starting.promise })
    const s = createSession(target, 'write', 'initial-draft', h.api)
    let here = true
    s.draft.text.value = 'first'
    const first = s.submitDraft('first', () => here)
    expect(s.admitting.value).toBe(true)
    s.draft.text.value = 'second'
    await expect(s.submitDraft('second', active)).rejects.toThrow('Wait')
    here = false
    starting.resolve({ sessionId: 's1' })
    await first
    expect(h.prompts).toEqual([])
    expect(s.draft.text.value).toBe('second')
    expect(s.takenBack.value.map(item => item.text)).toEqual(['first'])
    expect(s.admitting.value).toBe(false)
  })

  test('before agent_start the composer waits for delivery, releases the editor and sends only once', async () => {
    const h = fakeHost({ opened })
    const s = createSession(target, 'write', 'first-input', h.api)
    await s.ensureRunning()
    s.draft.text.value = 'first [Image #1]'
    s.draft.images.value = [image]
    const first = s.submitDraft(s.draft.text.value, active)
    expect(s.admitting.value).toBe(true)
    expect(s.draft.text.value).toBe('')
    expect(s.draft.images.value).toEqual([])
    s.draft.text.value = 'new draft'
    await expect(s.submitDraft('new draft', active)).rejects.toThrow('Wait')
    expect(h.prompts).toEqual([{ type: 'prompt', message: 'first [Image #1]', images: [image], streamingBehavior: 'followUp' }])
    h.frame({ type: 'agent_start' })
    h.frame({ type: 'message_end', message: { role: 'user', content: [{ type: 'text', text: 'first [Image #1]' }, { ...image, mimeType: 'image/webp' }] } })
    await first
    expect(s.draft.text.value).toBe('new draft')
    expect(s.admitting.value).toBe(false)
    expect(s.queueWarning.value).toBe('')
  })

  test('A/B/C: editing withdraws B with its pictures; Send now promotes only C after B is requeued', async () => {
    const q = { steering: [] as string[], followUp: [] as string[] }
    const h = fakeHost({ opened, status: 'streaming', state: async () => ({ sessionId: 's1', followUpMode: 'all', queuedMessages: q }), replies: {
      remove_queued_message: ({ message }) => {
        const i = q.followUp.indexOf(String(message))
        if (i < 0) return { removed: false }
        q.followUp.splice(i, 1)
        return { removed: true, images: [image] }
      },
      promote_queued_message: ({ message }) => {
        const i = q.followUp.indexOf(String(message))
        if (i < 0) return { promoted: false }
        q.steering.push(...q.followUp.splice(i, 1))
        return { promoted: true }
      },
    } })
    const s = createSession(target, 'write', 'stack', h.api)
    await s.ensureRunning()
    const queue = async (text: string) => {
      s.draft.text.value = text
      const submitting = s.submitDraft(text, active)
      expect(s.pendingPrompt.value).toBeUndefined()
      q.followUp.push(text)
      h.frame({ type: 'queue_update', ...q })
      await submitting
    }
    await queue('A')
    s.draft.images.value = [image]
    await queue('B [Image #1]')
    await queue('C')
    expect(s.state.value?.followUpMode).toBe('all')
    await s.changeQueued(queueRows(s.queue.value)[1]!, 'edit')
    expect(s.draft.text.value).toBe('B [Image #1]')
    expect(s.draft.images.value).toEqual([image])
    expect(s.queue.value?.followUp).toEqual(['A', 'C'])
    await queue('edited B [Image #1]')
    await s.changeQueued(queueRows(s.queue.value)[1]!, 'promote')
    expect(queueRows(s.queue.value).map(r => [r.queue, r.text])).toEqual([['steering', 'C'], ['followUp', 'A'], ['followUp', 'edited B [Image #1]']])
    expect(h.prompts.map(p => [p.message, p.streamingBehavior, p.images])).toEqual([
      ['A', 'followUp', undefined], ['B [Image #1]', 'followUp', [image]], ['C', 'followUp', undefined], ['edited B [Image #1]', 'followUp', [image]],
    ])
    expect(h.count('promote_queued_message')).toBe(1)
    expect(h.count('abort')).toBe(0)
  })

  test('a matching message delivered during image preparation cannot confirm its replacement', async () => {
    const h = fakeHost({ opened, status: 'streaming', state })
    const s = createSession(target, 'write', 'same-text', h.api)
    await s.ensureRunning()
    s.draft.text.value = 'repeat'
    s.draft.images.value = [image]
    const pending = s.submitDraft('repeat', active)
    h.frame({ type: 'queue_update', steering: [], followUp: ['repeat'] })
    h.frame({ type: 'message_end', message: { role: 'user', content: 'repeat' } })
    await settle()
    expect(s.admitting.value).toBe(true)
    h.frame({ type: 'queue_update', ...queuedMessages })
    await pending
    expect(h.prompts).toEqual([{ type: 'prompt', message: 'repeat', images: [image], streamingBehavior: 'followUp' }])
    expect(s.draft.text.value).toBe('')
  })

  test('a change of destination during preparation keeps both drafts, files, folded paste and pictures', async () => {
    const h = fakeHost({ opened, status: 'streaming' })
    const s = createSession(target, 'write', 'prepare', h.api)
    await s.ensureRunning()
    const prepared = Promise.withResolvers<undefined>()
    s.artifactSaves.set('a', () => prepared.promise)
    let here = true
    const paste = { text: 'long input', wrapped: false }
    s.draft.text.value = '[Pasted text #1] [Image #1]'
    s.draft.images.value = [image]
    s.draft.files.value = ['notes']
    s.draft.pastes.value = new Map([[1, paste]])
    const pending = s.submitDraft('long input [Image #1]\n\n@notes', () => here)
    s.draft.text.value = 'a different thought'
    here = false
    prepared.resolve(undefined)
    await pending
    expect(h.prompts).toEqual([])
    expect(s.queueWarning.value).toContain('destination changed')
    expect(s.draft.text.value).toBe('a different thought')
    expect(s.draft.images.value).toEqual([])
    expect(s.draft.files.value).toEqual([])
    expect(s.draft.pastes.value.size).toBe(0)
    s.clearDraft()
    s.useRecovered(s.takenBack.value[0]!, 'edit')
    expect(s.draft.text.value).toBe('[Pasted text #1] [Image #1]')
    expect(s.draft.images.value).toEqual([image])
    expect(s.draft.files.value).toEqual(['notes'])
    expect(s.draft.pastes.value.get(1)).toEqual(paste)
  })

  test('if the turn ends during preparation the same RPC starts one turn instead of losing the follow-up', async () => {
    const h = fakeHost({ opened, status: 'streaming' })
    const s = createSession(target, 'write', 'handoff', h.api)
    await s.ensureRunning()
    const prepared = Promise.withResolvers<undefined>()
    s.artifactSaves.set('a', () => prepared.promise)
    s.draft.text.value = 'next'
    const pending = s.submitDraft('next', active)
    h.frame({ type: 'agent_end' })
    await settle()
    prepared.resolve(undefined)
    await settle()
    expect(h.prompts).toEqual([{ type: 'prompt', message: 'next', streamingBehavior: 'followUp' }])
    h.frame({ type: 'message_end', message: { role: 'user', content: 'next' } })
    await pending
    expect(s.takenBack.value).toEqual([])
    expect(s.queueWarning.value).toBe('')
  })

  test('an uncertain send reconciles a lost acknowledgement and never retries or treats old history as delivery', async () => {
    for (const result of ['queued', 'delivered', 'unknown']) {
      const old = { type: 'message', id: 'old', parentId: null, message: { role: 'user', content: 'check' } }
      const fail: string[] = []
      const options: Options = { opened, status: 'streaming', fail, entries: async () => ({ entries: [old], leafId: 'old' }) }
      const h = fakeHost(options)
      const s = createSession(target, 'write', result, h.api)
      await s.ensureRunning()
      fail.push('prompt')
      if (result === 'queued') options.state = async () => ({ sessionId: 's1', queuedMessages: { steering: [], followUp: ['check'] } })
      if (result === 'delivered') options.entries = async () => ({ entries: [{ ...old, id: 'new', parentId: 'old' }], leafId: 'new' })
      const before = h.count('prompt')
      s.draft.text.value = 'check'
      await s.submitDraft('check', active)
      expect(h.count('prompt')).toBe(before + 1)
      expect(s.draft.text.value).toBe(result === 'unknown' ? 'check' : '')
      expect(!!s.queueWarning.value).toBe(result === 'unknown')
    }
  })

  test('Stop before release of a prepared send keeps it out of the RPC and restores its source', async () => {
    const h = fakeHost({ opened, status: 'streaming', replies: { abort_and_restore_queue: () => ({ steering: [], followUp: [] }) } })
    const s = createSession(target, 'write', 'stop-preparation', h.api)
    await s.ensureRunning()
    const prepared = Promise.withResolvers<undefined>()
    s.artifactSaves.set('a', () => prepared.promise)
    s.draft.text.value = 'hold this'
    const pending = s.submitDraft('hold this', active)
    await s.stopAndRecover()
    prepared.resolve(undefined)
    await pending
    expect(h.prompts).toEqual([])
    expect(s.draft.text.value).toBe('hold this')
    expect(s.queueWarning.value).toContain('Stop interrupted submission')
  })

  test('Edit with an occupied draft only takes back the first matching message, including its picture', async () => {
    const opts: Options = { opened, state, replies: { remove_queued_message: () => ({ removed: true, images: [image] }) } }
    const h = fakeHost(opts)
    const s = createSession(target, 'write', 'edit-occupied', h.api)
    await s.ensureRunning()
    s.draft.text.value = 'keep writing'
    const rows = queueRows(s.queue.value)
    await s.changeQueued(rows[1]!, 'edit')
    expect(h.count('remove_queued_message')).toBe(0)
    opts.state = async () => ({ sessionId: 's1', queuedMessages: { steering: [], followUp: ['repeat'] } })
    await s.changeQueued(rows[0]!, 'edit')
    expect(s.draft.text.value).toBe('keep writing')
    expect(s.takenBack.value).toEqual([{ text: 'repeat', queue: 'followUp', images: [image] }])
    s.clearDraft()
    opts.state = async () => ({ sessionId: 's1', queuedMessages: { steering: [], followUp: [] } })
    await s.changeQueued(queueRows(s.queue.value)[0]!, 'edit')
    expect(s.draft.text.value).toBe('repeat [Image #1]')
    expect(s.takenBack.value).toHaveLength(1)
    expect(h.prompts).toEqual([])
  })

  test('Stop returning the in-flight input restores it once instead of also keeping a failed copy', async () => {
    const h = fakeHost({ opened, status: 'streaming', replies: {
      abort_and_restore_queue: () => ({ steering: [], followUp: [{ text: 'returned', images: [image] }] }),
    } })
    const s = createSession(target, 'write', 'restored-once', h.api)
    await s.ensureRunning()
    s.draft.text.value = 'returned'
    s.draft.images.value = [image]
    const sending = s.submitDraft('returned', active)
    await s.stopAndRecover()
    await sending
    expect(s.draft.text.value).toBe('returned [Image #1]')
    expect(s.draft.images.value).toEqual([image])
    expect(s.takenBack.value).toEqual([])
    expect(s.queueWarning.value).toBe('')
    expect(h.prompts).toHaveLength(1)
  })

  test('legacy pictures and a pending command keep their draft instead of becoming queued text', async () => {
    const h = fakeHost({ status: 'streaming', opened: { ompVersion: '19.4.0' } })
    const s = createSession(target, 'write', 'legacy-pictures', h.api)
    await s.ensureRunning()
    s.draft.text.value = 'picture [Image #1]'
    s.draft.images.value = [image]
    await s.submitDraft(s.draft.text.value, active)
    expect(h.prompts).toEqual([])
    expect(s.queueWarning.value).toContain('newer omp')
    expect(s.draft.images.value).toEqual([image])

    const other = fakeHost({ opened })
    const pending = createSession(target, 'write', 'command', other.api)
    await pending.ensureRunning()
    await pending.prompt('/review')
    pending.draft.text.value = 'not a command'
    await expect(pending.submitDraft('not a command', active)).rejects.toThrow('command to finish')
    expect(other.prompts).toEqual([{ type: 'prompt', message: '/review' }])
    expect(pending.pendingPrompt.value?.text).toBe('/review')
    expect(pending.draft.text.value).toBe('not a command')
  })

  test('a live delivery beats an older state read and a stale menu cannot affect the next copy', async () => {
    const pending = Promise.withResolvers<unknown>()
    const opts: Options = { opened, state }
    const h = fakeHost(opts)
    const s = createSession(target, 'write', 'race', h.api)
    await s.ensureRunning()
    const rows = queueRows(s.queue.value)
    await s.changeQueued(rows[1]!, 'remove')
    expect(h.count('remove_queued_message')).toBe(0)
    opts.state = () => pending.promise
    const refresh = s.refresh()
    await settle()
    h.frame({ type: 'queue_update', steering: [], followUp: ['repeat'] })
    await settle()
    pending.resolve(await state())
    await refresh
    expect(s.state.value?.queuedMessages?.followUp).toEqual(['repeat'])
    await s.changeQueued(rows[0]!, 'promote')
    expect(h.count('promote_queued_message')).toBe(0)
  })

  test('promotion never sends a new prompt, and a delivered row cannot turn back into a draft', async () => {
    const h = fakeHost({ opened, state, replies: {
      promote_queued_message: () => ({ promoted: false }),
      remove_queued_message: () => ({ removed: false }),
    } })
    const s = createSession(target, 'write', 'delivered', h.api)
    await s.ensureRunning()
    await s.changeQueued(queueRows(s.queue.value)[0]!, 'promote')
    expect(s.queueWarning.value).toContain('no longer pending')
    await s.changeQueued(queueRows(s.queue.value)[0]!, 'edit')
    expect(s.takenBack.value).toEqual([])
    expect(s.draft.text.value).toBe('')
    expect(h.prompts).toEqual([])
    expect(h.count('steer')).toBe(0)
  })

  test('recovered items stay separate; appending one preserves the draft and renumbers pictures', async () => {
    const h = fakeHost({ opened, replies: { abort_and_restore_queue: () => ({
      steering: [{ text: 'first' }, { text: 'second' }],
      followUp: [{ text: 'check [Image #1]', images: [image] }],
    }) } })
    const s = createSession(target, 'write', 'recover', h.api)
    await s.ensureRunning()
    s.draft.text.value = 'mine [Image #1]'
    s.draft.images.value = [{ ...image, data: 'AQ==' }]
    s.draft.files.value = ['notes']
    await s.stopAndRecover()
    expect(s.takenBack.value.map(r => r.text)).toEqual(['first', 'second', 'check [Image #1]'])
    const item = s.takenBack.value[2]!
    s.useRecovered(item, 'edit')
    expect(s.draft.text.value).toBe('mine [Image #1]')
    s.useRecovered(item, 'append')
    expect(s.draft.text.value).toBe('mine [Image #1]\n\ncheck [Image #2]')
    expect(s.draft.files.value).toEqual(['notes'])
    expect(s.draft.images.value.map(img => img.data)).toEqual(['AQ==', 'AA=='])
    expect(h.prompts).toEqual([])
    expect(s.hasControlDrafts.value).toBe(true)
  })

  test('a single withdrawal survives a failed refresh; partial recovery never claims the whole draft', async () => {
    const fail: string[] = []
    const h = fakeHost({ opened, state, fail, replies: {
      remove_queued_message: () => ({ removed: true, images: [image] }),
      abort_and_restore_queue: () => ({ steering: [{ text: 'only this' }], followUp: [], imagesDropped: true, truncated: true }),
    } })
    const s = createSession(target, 'write', 'partial', h.api)
    await s.ensureRunning()
    fail.push('get_state')
    await s.changeQueued(queueRows(s.queue.value)[0]!, 'edit')
    expect(s.draft.text.value).toBe('repeat [Image #1]')
    expect(s.draft.images.value).toEqual([image])
    expect(s.stale.value).toContain('get_state')
    await s.stopAndRecover()
    expect(s.queueWarning.value).toContain('Later messages were lost')
    expect(s.queueWarning.value).toContain('Pictures')
    expect(s.takenBack.value.map(r => r.text)).toEqual(['only this'])
  })

  test('Stop overtaking admission does not authorize clearing an unreturned submission', async () => {
    const sent = Promise.withResolvers<undefined>()
    const admitted = Promise.withResolvers<undefined>()
    const h = fakeHost({ opened, status: 'streaming', replies: {
      follow_up: () => {
        sent.resolve(undefined)
        return admitted.promise
      },
      abort_and_restore_queue: () => ({ steering: [], followUp: [] }),
    } })
    const s = createSession(target, 'write', 'admit', h.api)
    await s.ensureRunning()
    const input = s.followUp('still typing')
    await sent.promise
    await s.stopAndRecover()
    admitted.resolve(undefined)
    await expect(input).rejects.toThrow('Stop interrupted submission')
    expect(s.takenBack.value).toEqual([])
    expect(h.count('follow_up')).toBe(1)
  })

  test('an acknowledgment before queue_update cannot discard a newer identical follow-up on Stop', async () => {
    const h = fakeHost({ opened, status: 'streaming', state, replies: {
      abort_and_restore_queue: () => ({ steering: [], followUp: [
        { text: 'repeat', images: [image] }, { text: 'repeat', images: [{ ...image, data: 'AQ==' }] },
      ] }),
    } })
    const s = createSession(target, 'write', 'early', h.api)
    await s.ensureRunning()
    const pending = s.followUp('repeat', [{ ...image, data: 'Ag==' }])
    await settle()
    expect(s.admitting.value).toBe(true)
    const stopped = s.stopAndRecover()
    await expect(pending).rejects.toThrow('Stop interrupted submission')
    await stopped
    expect(s.takenBack.value.map(r => r.images?.[0]?.data)).toEqual(['AA==', 'AQ=='])
    expect(h.prompts).toMatchObject([{ message: 'repeat', streamingBehavior: 'followUp' }])
  })

  test('an admitted send clears once; a delayed withdrawal after switching tabs remains separate', async () => {
    const removed = Promise.withResolvers<unknown>()
    const h = fakeHost({ opened, status: 'streaming', replies: { remove_queued_message: () => removed.promise } })
    const s = createSession(target, 'write', 'background', h.api)
    await s.ensureRunning()
    const sent = s.followUp('background')
    await settle()
    h.frame({ type: 'queue_update', steering: [], followUp: ['background'] })
    await sent
    const edit = s.changeQueued(queueRows(s.queue.value)[0]!, 'edit')
    await s.setVisible(false)
    removed.resolve({ removed: true, images: [image] })
    await edit
    expect(s.draft.text.value).toBe('')
    expect(s.takenBack.value).toEqual([{ text: 'background', queue: 'followUp', images: [image] }])
    expect(h.count('follow_up')).toBe(1)
  })

  test('ordinary Stop pauses a loop even without visible chips; explicit delivery does not', async () => {
    const h = fakeHost({ opened, state, replies: {
      abort_and_deliver_queue: () => ({ aborted: true }),
      abort_and_restore_queue: () => ({ steering: [], followUp: [] }),
    } })
    const s = createSession(target, 'write', 'loop-stop', h.api)
    await s.ensureRunning()
    await s.startLoop({ prompt: 'work', stop: { kind: 'never' }, compact: false })
    h.frame({ type: 'agent_start' })
    await settle()
    await s.deliverQueue()
    expect(s.loop.value?.paused).toBe(false)
    h.frame({ type: 'queue_update', steering: [], followUp: [] })
    await settle()
    await s.stopAndRecover()
    expect(s.loop.value?.paused).toBe(true)
    expect(h.count('abort_and_restore_queue')).toBe(1)
    expect(h.prompts.map(p => p.message)).toEqual(['work'])
  })

  test('an uncertain mutation refreshes once without repeating it or falling back to plain abort', async () => {
    const h = fakeHost({ opened, state, fail: ['abort_and_restore_queue'] })
    const s = createSession(target, 'write', 'failure', h.api)
    await s.ensureRunning()
    const before = h.count('get_state')
    await expect(s.stopAndRecover()).rejects.toThrow()
    expect(h.count('get_state')).toBe(before + 1)
    expect(h.count('abort_and_restore_queue')).toBe(1)
    expect(h.count('abort')).toBe(0)
    expect(s.queueWarning.value).toContain('Couldn\'t confirm')
    expect(s.takenBack.value).toEqual([])
  })

  test('delivery no-op, older Stop and shell interruption do not fall through to Continue', async () => {
    const h = fakeHost({ opened, status: 'streaming', state, replies: { abort_and_deliver_queue: () => ({ aborted: false }) } })
    const s = createSession(target, 'write', 'deliver', h.api)
    await s.ensureRunning()
    await s.deliverQueue()
    expect(s.queueWarning.value).toContain('Nothing was sent again')
    expect(h.count('resume')).toBe(0)
    expect(h.count('abort')).toBe(0)
    const legacy = fakeHost({ opened: { ompVersion: '19.4.0' } })
    const old = createSession(target, 'write', 'legacy', legacy.api)
    await old.ensureRunning()
    await old.stopAndRecover()
    expect(legacy.count('abort')).toBe(1)
    expect(legacy.count('abort_and_restore_queue')).toBe(0)
    const running = Promise.withResolvers<undefined>()
    const shell = fakeHost({ opened, replies: { bash: () => running.promise } })
    const command = createSession(target, 'write', 'shell', shell.api)
    await command.ensureRunning()
    const call = command.shell('pwd', false)
    await settle()
    await command.stopAndRecover()
    running.resolve(undefined)
    await call
    expect(shell.count('abort_bash')).toBe(1)
    expect(shell.count('abort_and_restore_queue')).toBe(0)
  })
})

describe('command delivery', () => {
  test('!! needs this process’s explicit startup flag, even after reattachment; a refusal keeps the draft', async () => {
    for (const flag of [undefined, false, true]) {
      const h = fakeHost({ opened: { reattached: true, ompVersion: '19.9.1', supportsBashExcludeFromContext: flag } })
      const s = createSession(target, 'write', 'shell', h.api)
      s.draft.text.value = '!!echo local'
      if (flag) {
        await s.shell('echo local', true)
        expect(h.requests.filter(r => r.type === 'bash')).toEqual([{ type: 'bash', command: 'echo local', excludeFromContext: true }])
      }
      else {
        await expect(s.shell('echo local', true)).rejects.toThrow('Nothing was run or sent')
        expect(h.count('bash')).toBe(0)
        expect(h.prompts).toEqual([])
        expect(s.draft.text.value).toBe('!!echo local')
        expect(s.shellRunning.value).toBe(false)
      }
    }
  })

  test('context controls never become prompts through a forwarded destination', async () => {
    const h = fakeHost()
    const s = createSession(target, 'write', 'context-commands', h.api)
    await s.ensureRunning()
    const before = h.requests.length
    for (const command of ['/clear', '/fresh', '/queue: /clear', '/plan ?/Fresh']) {
      await expect(s.prompt(command)).rejects.toThrow()
      await expect(s.scheduleSend(command, 'reset')).rejects.toThrow()
    }
    expect(h.requests.slice(before)).toEqual([])
  })
  test('reload is never forwarded or sent against a stale command list', async () => {
    const h = fakeHost()
    const s = createSession(target, 'write', 'live-commands', h.api)
    await s.ensureRunning()
    await expect(s.scheduleSend('/refresh keep', 'reset')).rejects.toThrow()
    await expect(s.askSide('/reload')).rejects.toThrow()
    h.frame({ type: 'available_commands_update', commands: [{ name: 'reload-plugins', source: 'builtin' }] })
    await settle()
    s.draft.text.value = '/reload keep'
    await expect(s.submitDraft(s.draft.text.value, () => true)).rejects.toThrow('Not sent')
    expect(s.draft.text.value).toBe('/reload keep')
    expect(h.prompts).toEqual([])
    expect(h.count('btw')).toBe(0)
    expect(h.ops).not.toContain('schedule.add')
  })

  test('an acknowledged local builtin needs no later result; a real turn stays pending', async () => {
    const options = { promptReply: { agentInvoked: false } }
    const h = fakeHost(options)
    const s = createSession(target, 'write', 'reload', h.api)
    await s.ensureRunning()
    await s.prompt('/reload keep')
    expect(s.pendingPrompt.value).toBeUndefined()
    options.promptReply.agentInvoked = true
    await s.prompt('/review')
    expect(s.pendingPrompt.value?.text).toBe('/review')
  })

  test('private text never reaches a transport, history, a file or an edit rewind', async () => {
    const u = { type: 'message', id: 'u', parentId: null, timestamp: 't', message: { role: 'user', content: 'original' } }
    const h = fakeHost({ entries: async () => ({ entries: [u], leafId: 'u' }) })
    const s = createSession(target, 'write', 'private', h.api)
    await s.ensureRunning()
    const before = h.requests.length
    const text = '/queue: /plan ? [Image #1] <ATT id="3">/SeCreTs:add synthetic-marker</ATT>'
    for (const send of [
      () => s.prompt(text), () => s.followUp(text), () => s.submitDraft(text, () => true), () => s.scheduleSend(text, 'reset'),
      () => s.askSide(text), () => s.steerAgent('a', text), () => s.messageAgent('a', text),
      () => s.savePaste(text), () => s.editUser('u', text), () => s.startGoal(text),
      () => s.refinePlan(text), () => s.steerFromSide(text),
    ]) {
      await expect(send()).rejects.toThrow('Secrets aren\'t entered here. Use omp\'s protected input in the terminal.')
    }
    expect(h.requests.slice(before)).toEqual([])
    expect(s.pendingPrompt.value).toBeUndefined()
    expect(s.scheduled.value).toEqual([])
  })

  test('Plan switches once per transition; failed restrictions block the task and retry installs them', async () => {
    const h = fakeHost()
    const s = createSession(target, 'yolo', 'plan', h.api)
    await s.ensureRunning()
    const plan = (args: string) => runPlan(args, s, () => true)
    const setScope = h.api.setScope
    h.api.setScope = async () => {
      throw new Error('access denied')
    }
    await plan('off')
    await expect(plan('check the change')).rejects.toThrow('access denied')
    expect(s.planning.value).toBe(false)
    expect(h.prompts).toEqual([])
    h.api.setScope = setScope
    for (const arg of ['on', 'on', 'off by one', 'off', 'off']) await plan(arg)
    expect(h.scopes.map(r => r.planning)).toEqual([true, false])
    expect(h.ops.filter(op => op.startsWith('plan.'))).toEqual(['plan.enter', 'plan.exit'])
    expect(h.prompts.map(p => p.message)).toEqual(['off by one'])
  })

  test('failed release keeps Plan in effect and can be retried', async () => {
    const h = fakeHost({ hello: { plan: { enabled: true } } })
    const s = createSession(target, 'write', 'plan-exit', h.api)
    await s.ensureRunning()
    const setScope = h.api.setScope
    h.api.setScope = async () => {
      throw new Error('access denied')
    }
    await expect(s.setPlanning(false)).rejects.toThrow('access denied')
    expect(s.planning.value).toBe(true)
    expect(h.ops.slice(-2)).toEqual(['plan.exit', 'plan.enter'])
    h.api.setScope = setScope
    await s.setPlanning(false)
    expect(s.planning.value).toBe(false)
    expect(h.prompts).toEqual([])
  })
})

describe('live context', () => {
  test('an old session without a tier flag is not reported as standard', async () => {
    const h = fakeHost()
    const s = createSession(target, 'write', 'old', h.api)
    await s.ensureRunning()
    await s.refreshContext(true)
    expect(s.state.value?.extendedContextEnabled).toBeUndefined()
  })

  test('a late read from the previous model cannot replace the new limit', async () => {
    const info = (id: string, tokens: number) => ({
      sessionId: 's', model: { provider: 'p', id, contextWindow: tokens }, extendedContextEnabled: true,
      contextUsage: { tokens: 100, contextWindow: tokens, percent: 10000 / tokens },
    })
    let current = info('old', 20000)
    const late = Promise.withResolvers<typeof current>()
    let defer = false
    const h = fakeHost({ state: async () => defer ? late.promise : current })
    const s = createSession(target, 'write', 'context', h.api)
    await s.ensureRunning()
    const seen: number[] = []
    watch(s.state, st => seen.push(st!.contextUsage!.contextWindow), { flush: 'sync' })
    defer = true
    const refresh = s.refreshContext(true)
    const change = s.setModel('p', 'new')
    await settle()
    current = info('new', 50000)
    defer = false
    late.resolve(info('old', 80000))
    await Promise.all([refresh, change])
    expect(seen).toEqual([50000])
    expect(s.state.value?.extendedContextEnabled).toBe(true)
    expect(s.state.value?.model?.id).toBe('new')
  })
})

describe('making room in the context', () => {
  const working = async () => {
    const h = fakeHost()
    const s = createSession(target, 'write', 'room', h.api)
    await s.ensureRunning()
    h.frame({ type: 'agent_start' })
    await settle()
    return { h, s, compacts: () => h.requests.filter(r => r.type === 'compact' || String(r.message ?? '').startsWith('/shake')) }
  }

  test('waits for the turn, which omp would cut off, then runs once', async () => {
    const { h, s, compacts } = await working()
    await s.makeRoom({ how: 'summary', keep: 'handoff notes' })
    expect(compacts()).toEqual([])
    expect(s.roomNext.value).toBeDefined()
    h.frame({ type: 'agent_end', messages: [] })
    h.frame({ type: 'session_settled' })
    await settle()
    expect(compacts()).toEqual([{ type: 'compact', customInstructions: 'handoff notes' }])
    expect(s.roomNext.value).toBeUndefined()
  })

  test('taken back, or made by omp itself, it does not run; a drop still does', async () => {
    const { h, s, compacts } = await working()
    await s.makeRoom({ how: 'summary' })
    s.roomNext.value = undefined
    await s.makeRoom({ how: 'summary' })
    h.frame({ type: 'auto_compaction_start', reason: 'threshold' })
    await settle()
    expect(s.roomNext.value).toBeUndefined()
    await s.makeRoom({ how: 'drop', what: 'images' })
    h.frame({ type: 'auto_compaction_end' })
    h.frame({ type: 'agent_end', messages: [] })
    h.frame({ type: 'session_settled' })
    await settle()
    expect(compacts()).toMatchObject([{ message: '/shake images' }])
  })
})

describe('session lifecycle', () => {
  test('a start that fails part-way closes its process, and Restart starts again', async () => {
    const h = fakeHost({ hello: new Error('bridge extension did not load') })
    const s = createSession(target, 'write', 'k1', h.api)
    await s.ensureRunning()
    expect(s.phase.value).toBe('exited')
    expect(s.exit.value).toBe('bridge extension did not load')
    expect(s.handle.value).toBeUndefined()
    expect(h.calls).toEqual(['open', 'close'])

    await s.ensureRunning()
    expect(h.calls).toEqual(['open', 'close', 'open', 'close'])
  })

  test('without the bridge a start fails at once, saying so, and no /ompi prompt reaches omp (plans/W26 §6.2)', async () => {
    const h = fakeHost({ noBridge: true })
    const s = createSession(target, 'write', 'k-nobridge', h.api)
    await s.ensureRunning()
    expect(s.phase.value).toBe('exited')
    expect(s.exit.value).toContain('ompi\'s extension didn\'t load into omp')
    expect(h.requests.filter(r => r.type === 'prompt')).toEqual([])
  })

  test('a message to a stopped session starts it again and goes; one whose start fails leaves nothing behind', async () => {
    const h = fakeHost()
    const s = createSession(target, 'write', 'k-send-stopped', h.api)
    await s.ensureRunning()
    await s.stop()
    await s.prompt('still there?')
    expect(h.calls).toEqual(['open', 'close', 'open'])
    expect(h.prompts.map(p => p.message)).toEqual(['still there?'])

    const f = fakeHost({ hello: new Error('bridge extension did not load') })
    const t = createSession(target, 'write', 'k-send-failed', f.api)
    await t.ensureRunning()
    await expect(t.prompt('hello?')).rejects.toThrow()
    expect(t.pendingPrompt.value).toBeUndefined()
    expect(f.prompts).toEqual([])
  })

  test('a refused first message never opens the transcript; retrying opens it once accepted', async () => {
    const fail: string[] = []
    const h = fakeHost({ fail })
    const s = createSession(target, 'write', 'first', h.api)
    await s.ensureRunning()
    const pages: boolean[] = []
    const stop = watch(s.atStart, start => pages.push(start), { immediate: true, flush: 'sync' })
    fail.push('prompt')
    await expect(s.prompt('hello')).rejects.toThrow('prompt failed')
    expect(pages).toEqual([true])
    fail.pop()
    await s.prompt('hello')
    expect(pages).toEqual([true, false])
    expect(h.prompts.map(p => p.message)).toEqual(['hello'])
    stop()
  })

  test('a sync that fails marks the conversation until one works, and doesn\'t stop the next', async () => {
    const u1 = { type: 'message', id: 'u1', parentId: null, timestamp: 't', message: { role: 'user', content: 'hi' } }
    let down = false
    const h = fakeHost({
      entries: async () => {
        if (down) throw new Error('omp did not answer get_entries within 60 s')
        return { entries: [u1], leafId: 'u1' }
      },
    })
    const s = createSession(target, 'write', 'k-stale', h.api)
    await s.ensureRunning()
    down = true
    h.frame({ type: 'agent_start' })
    h.frame({ type: 'agent_end' })
    while (!s.stale.value) await settle()
    expect(s.stale.value).toContain('get_entries')
    down = false
    const before = h.count('get_entries')
    h.frame({ type: 'agent_start' })
    h.frame({ type: 'agent_end' })
    while (s.stale.value) await settle()
    expect(h.count('get_entries')).toBeGreaterThan(before)
  })

  test('a draft protects only its own session from parking, even without a mounted composer', () => {
    const h = fakeHost()
    const s = createSession(target, 'write', 'draft', h.api)
    const other = createSession(target, 'write', 'other', h.api)
    s.draft.pasteAsk.value = 'a paste waiting for a choice'
    expect(s.drafting.value).toBe(true)
    expect(other.drafting.value).toBe(false)
    s.draft.pasteAsk.value = undefined
    s.draft.files.value = ['notes.txt']
    expect(s.drafting.value).toBe(true)
    s.draft.files.value = []
    expect(s.drafting.value).toBe(false)
  })

  test('reattaching mid-turn shows the turn, keeps the live scope, and steers the next prompt', async () => {
    const h = fakeHost({ opened: { reattached: true, scope: 'yolo' }, status: 'streaming' })
    const s = createSession(target, 'write', 'k2', h.api)
    await s.ensureRunning()
    expect(s.phase.value).toBe('streaming')
    expect(s.scope.value).toBe('yolo')
    await s.prompt('also check the tests')
    expect(h.prompts.at(-1)).toMatchObject({ message: 'also check the tests', streamingBehavior: 'steer' })
  })

  test('a plugin turned on mid-turn loads when the turn ends, and omp is told what failed of it (plans/W24 §3.3)', async () => {
    const h = fakeHost()
    const s = createSession(target, 'write', 'k-plugin', h.api)
    await s.ensureRunning()
    h.frame({ type: 'agent_start' })
    await settle()
    s.loadPlugin('coin')
    await settle()
    expect(h.calls).toEqual(['open'])
    h.frame({ type: 'agent_end' })
    while (h.calls.length < 3) await settle()
    expect(h.calls).toEqual(['open', 'close', 'open'])
    // Another plugin's failure isn't this one's.
    h.frame({ type: 'extension_error', extensionPath: '~/p/node_modules/coin/index.ts', event: 'load', error: 'boom' })
    h.frame({ type: 'extension_error', extensionPath: '~/p/node_modules/other/index.ts', event: 'load', error: 'nope' })
    while (!h.ops.includes('creator.loaded')) await settle()
    const sent = h.requests.map(r => String(r.message ?? '')).filter(m => m.startsWith('/ompi ')).map(m => JSON.parse(Buffer.from(m.slice(6), 'base64url').toString('utf8')) as { op: string, errors?: string[] })
    expect(sent.find(r => r.op === 'creator.loaded')).toMatchObject({ name: 'coin', errors: ['~/p/node_modules/coin/index.ts: boom'] })
    expect(s.notices.value.map(n => n.text)).toContain('A plugin didn\'t load: ~/p/node_modules/coin/index.ts: boom')
  })

  test('choosing Plan before writing keeps the start page until the first message', async () => {
    const mode = { type: 'mode_change', id: 'plan', parentId: null, timestamp: 't', mode: 'plan' }
    const h = fakeHost({ entries: async () => ({ entries: [mode], leafId: mode.id }) })
    const s = createSession(target, 'write', 'plan-start', h.api)
    await s.ensureRunning()
    expect(s.items.value[0]).toMatchObject({ kind: 'event', text: 'Plan mode on' })
    expect(s.atStart.value).toBe(true)
    await s.prompt('Plan the layout')
    expect(s.atStart.value).toBe(false)
  })

  test('a fresh session starts idle with the workspace scope', async () => {
    const h = fakeHost()
    const s = createSession(target, 'always-ask', 'k3', h.api)
    await s.ensureRunning()
    expect(s.phase.value).toBe('idle')
    expect(s.scope.value).toBe('always-ask')
    expect(h.scopes).toEqual([])
  })

  test('a name given before the first message is given again to a restarted process', async () => {
    // omp keeps the name in its process until it writes the file: a new process has none.
    let since = 0
    const named = () => h.requests.slice(since).findLast(r => r.type === 'set_session_name')?.name
    const h = fakeHost({ state: async () => ({ sessionId: 's1', sessionName: named() }) })
    const s = createSession(target, 'write', 'k3b', h.api)
    await s.ensureRunning()
    await s.rename('Before chatting')
    expect(s.state.value?.sessionName).toBe('Before chatting')
    await s.stop()
    since = h.requests.length
    await s.ensureRunning()
    expect(named()).toBe('Before chatting')
    expect(s.state.value?.sessionName).toBe('Before chatting')
  })

  const KiB = 1024
  const MiB = 1024 * KiB
  const msg = (id: string, parentId: string | null, role: string) => ({ type: 'message', id, parentId, timestamp: 't', message: { role, content: [{ type: 'text', text: id }], model: 'm', provider: 'p' } })
  /** A chain e0…e{n-1} of user and assistant messages. */
  const chain = (n: number, from = 0) => Array.from({ length: n }, (_, i) => msg(`e${from + i}`, from + i ? `e${from + i - 1}` : null, (from + i) % 2 ? 'assistant' : 'user'))
  const ids = (s: { entries: { value: { id: string }[] } }) => s.entries.value.map(e => e.id)
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 200 && !ok(); i++) await settle()
  }
  /** Long enough for a walk in progress to read its next pages. */
  const quiet = async () => {
    for (let i = 0; i < 10; i++) await settle()
  }

  /** A resumed session whose file holds `n` entries of `lineBytes` each, and whose omp has one
   *  more (`e{n}`). `get_entries` answers only once `release` is called (unless `open`). */
  function pagedHost(o: Options & { n?: number, open?: boolean } = {}) {
    const n = o.n ?? 50
    const file = chain(n)
    const newer = chain(1, n)
    let release: () => void = () => {}
    const gate = o.open ? Promise.resolve() : new Promise<void>(r => (release = r))
    const h = fakeHost({
      lineBytes: 200 * KiB,
      ...o,
      file,
      entries: o.entries ?? (async (cmd) => {
        await gate
        return cmd.since === `e${n - 1}` ? { entries: newer, leafId: `e${n}` } : { entries: [...file, ...newer], leafId: `e${n}` }
      }),
    })
    return { h, release: () => release() }
  }
  const resumed = { ...target, file: '/store/-p/s.jsonl' }
  const all = (n: number) => chain(n + 1).map(e => e.id)

  test('a resumed session shows its newest page while omp starts, then omp\'s newer entries and the older pages', async () => {
    const { h, release } = pagedHost()
    const s = createSession(resumed, 'write', 'k-page', h.api)
    const started = s.ensureRunning()
    await settle()
    expect(s.phase.value).toBe('starting')
    expect(h.pages).toEqual([{ before: undefined, maxBytes: 512 * KiB }])
    expect(ids(s)).toEqual(['e48', 'e49'])
    release()
    await started
    expect(s.phase.value).toBe('idle')
    expect(h.requests.filter(r => r.type === 'get_entries').map(r => r.since)).toEqual(['e49'])
    expect(s.leafId.value).toBe('e50')
    await until(() => s.entries.value.length === 51)
    // Newest to oldest, 20 lines a page, each prepended once.
    expect(h.pages.map(p => p.before && p.before / (200 * KiB))).toEqual([undefined, 48, 28, 8])
    expect(ids(s)).toEqual(all(50))
    expect(s.items.value).toHaveLength(51)
    expect(s.partial.value).toBeUndefined()
  })

  test('the start steps that don\'t depend on each other overlap', async () => {
    const { h, release } = pagedHost()
    const s = createSession(resumed, 'write', 'k-overlap', h.api)
    const started = s.ensureRunning()
    await settle()
    // All sent while the entries are still on their way.
    expect(h.log).not.toContain('<get_entries')
    for (const type of ['get_entries', 'get_state', 'get_available_commands', 'set_subagent_subscription']) expect(h.log).toContain(`>${type}`)
    expect(h.ops).toEqual(['hello'])
    release()
    await started
    expect(s.phase.value).toBe('idle')
  })

  test('a file omp doesn\'t know the newest entry of is loaded from omp in full', async () => {
    const { h } = pagedHost({
      entries: async (cmd) => {
        if (cmd.since) throw new Error('unknown_since')
        return { entries: chain(51), leafId: 'e50' }
      },
    })
    const s = createSession(resumed, 'write', 'k-unknown', h.api)
    await s.ensureRunning()
    await quiet()
    expect(h.requests.filter(r => r.type === 'get_entries').map(r => r.since)).toEqual(['e49', undefined])
    expect(ids(s)).toEqual(all(50))
    expect(h.pages).toHaveLength(1)
  })

  test('a reload during the walk through older pages stops it and starts over', async () => {
    const { h } = pagedHost({ open: true })
    const s = createSession(resumed, 'write', 'k-again', h.api)
    await s.ensureRunning()
    await s.reloadEntries()
    await until(() => s.entries.value.length === 51)
    await quiet()
    expect(ids(s)).toEqual(all(50))
    // Two first pages; the older ones read once, by the second walk.
    expect(h.pages.map(p => p.before && p.before / (200 * KiB))).toEqual([undefined, undefined, 48, 28, 8])
  })

  test('past 64 MiB the walk stops and says the history is partial', async () => {
    const { h } = pagedHost({ open: true, n: 20, lineBytes: 8 * MiB })
    const s = createSession(resumed, 'write', 'k-cap', h.api)
    await s.ensureRunning()
    await until(() => !!s.partial.value)
    expect(h.pages).toHaveLength(8)
    expect(ids(s)).toEqual([...chain(8, 12), ...chain(1, 20)].map(e => e.id))
    expect(s.partial.value).toEqual({ shown: 9 })
  })

  test('an earlier run\'s agent is read from its own file', async () => {
    const { h } = pagedHost({ open: true, lineBytes: 1000 })
    const s = createSession(resumed, 'write', 'k-agent', h.api)
    await s.ensureRunning()
    const page = await s.agentEntries('Alpha')
    expect(page.entries).toEqual(chain(50))
  })

  test('a prompt sent while starting goes out once the start is done; a failed start rejects it', async () => {
    const { h, release } = pagedHost()
    const s = createSession(resumed, 'write', 'k-early', h.api)
    void s.ensureRunning()
    const sent = s.prompt('hello there')
    await settle()
    expect(h.prompts).toEqual([])
    release()
    await sent
    expect(h.prompts).toMatchObject([{ message: 'hello there' }])

    const failing = pagedHost({ hello: new Error('bridge extension did not load') })
    const f = createSession(resumed, 'write', 'k-early-fail', failing.h.api)
    void f.ensureRunning()
    const refused = f.prompt('hello there')
    failing.release()
    await expect(refused).rejects.toThrow('bridge extension did not load')
    expect(failing.h.prompts).toEqual([])
  })

  test('reattaching to a planning session re-applies the plan clamp when the overlay lost it', async () => {
    const h = fakeHost({ opened: { reattached: true, scope: 'yolo', planning: false }, hello: { plan: { enabled: true, planFilePath: 'local://PLAN.md' } } })
    const s = createSession(target, 'write', 'k4', h.api)
    await s.ensureRunning()
    expect(s.planning.value).toBe(true)
    expect(h.scopes).toEqual([{ scope: 'yolo', planning: true }])
  })

  test('approving a plan is all or nothing: a failed compaction leaves the review open in plan mode', async () => {
    const h = fakeHost({ hello: { plan: { enabled: true, planFilePath: 'local://x-plan.md' } }, fail: ['compact'] })
    const s = createSession({ ...target, file: '/sessions/s1.jsonl' }, 'yolo', 'k4b', h.api)
    await s.ensureRunning()
    h.frame({ type: 'agent_start' })
    h.frame({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'bash', args: { command: 'propose x' } })
    h.frame({ type: 'tool_execution_end', toolCallId: 't1', toolName: 'bash', result: { content: [], details: { toolCommands: [{ tool: 'propose', inner: { planFilePath: 'local://x-plan.md', title: 'X' } }] } } })
    h.frame({ type: 'agent_end' })
    await settle()
    expect(s.pendingPlan.value?.title).toBe('X')
    h.scopes.length = 0

    await expect(s.approvePlan('compact')).rejects.toThrow('compact failed')
    await settle()
    expect(h.ops.slice(-2)).toEqual(['plan.approve', 'plan.enter'])
    expect(h.scopes).toEqual([{ scope: 'yolo', planning: false }, { scope: 'yolo', planning: true }])
    expect(s.planning.value).toBe(true)
    expect(s.pendingPlan.value?.title).toBe('X')
    expect(h.prompts).toEqual([])
  })

  test('frames are handled in order: a slow turn_end sync does not wipe the next turn\'s text', async () => {
    let release: () => void = () => {}
    let calls = 0
    const h = fakeHost({
      entries: async () => {
        if (++calls > 1) await new Promise<void>(r => (release = r))
        return { entries: [], leafId: null }
      },
    })
    const s = createSession(target, 'write', 'k5', h.api)
    await s.ensureRunning()

    h.frame({ type: 'agent_start' })
    h.frame(delta('m1', 'reading the file'))
    h.frame({ type: 'turn_end' })
    h.frame(delta('m2', 'now editing'))
    await settle()
    release()
    await settle()
    expect(s.live.value.messages.map(m => m.parts.map(p => ('text' in p ? p.text : '')).join(''))).toEqual(['now editing'])
  })

  test('frames that arrive together are applied as one update, in order, leaving agents alone', async () => {
    const h = fakeHost()
    const s = createSession(target, 'write', 'k-batch', h.api)
    await s.ensureRunning()
    h.frame({ type: 'agent_start' })
    h.frame({ type: 'subagent_lifecycle', payload: { id: 'A', index: 0, agent: 'task', status: 'started', parentToolCallId: 'c1' } })
    await settle()
    const agents = s.agents.value
    const active = s.activeAgents.value
    expect(active.map(a => a.id)).toEqual(['A'])

    let updates = 0
    const stop = watch(s.live, () => updates++, { flush: 'sync' })
    for (let i = 0; i < 100; i++) h.frame(delta('m1', `${i} `))
    await settle()
    stop()
    expect(updates).toBe(1)
    expect(s.live.value.messages.map(m => m.parts.map(p => ('text' in p ? p.text : '')).join(''))).toEqual([Array.from({ length: 100 }, (_, i) => `${i} `).join('')])
    expect(s.agents.value).toBe(agents)
    expect(s.activeAgents.value).toBe(active)
  })

  test('capabilities: goto and label are native, the rest come from the bridge\'s probe', async () => {
    const h = fakeHost()
    const s = createSession(target, 'write', 'k6', h.api)
    await s.ensureRunning()
    expect(s.caps.value).toEqual({ plan: true, editAssistant: true, context: false, modes: true, browser: false, jobs: false, inventory: false, keyProviders: false, memory: false, git: false, files: false, plugins: false, creator: false, predict: false, recap: false, history: false, agents: false, schedule: false, keywords: false, goal: false, advisor: false, prewalk: false, tiers: false, tools: false, goto: true, label: true })
  })

  test('moving in the tree and labelling use native RPC, not the bridge', async () => {
    const h = fakeHost()
    const s = createSession(target, 'write', 'k7', h.api)
    await s.ensureRunning()
    expect(await s.goto('u1')).toEqual({ cancelled: false, editorText: 'first question' })
    await s.setLabel('a1', 'checkpoint')
    await s.setLabel('a1')
    expect(h.requests.filter(r => r.type === 'navigate_tree' || r.type === 'set_label')).toEqual([
      { type: 'navigate_tree', entryId: 'u1' },
      { type: 'set_label', entryId: 'a1', label: 'checkpoint' },
      { type: 'set_label', entryId: 'a1' },
    ])
    expect(h.ops).toEqual(['hello'])
  })

  test('switching with a summary asks omp to summarise the branch it leaves', async () => {
    const h = fakeHost()
    const s = createSession(target, 'write', 'k7s', h.api)
    await s.ensureRunning()
    await s.goto('a2', { instructions: 'Keep the decisions.' })
    await s.goto('a3', {})
    expect(h.requests.filter(r => r.type === 'navigate_tree')).toEqual([
      { type: 'navigate_tree', entryId: 'a2', summarize: true, customInstructions: 'Keep the decisions.' },
      { type: 'navigate_tree', entryId: 'a3', summarize: true },
    ])
  })

  test('session stats are parsed leniently', async () => {
    const h = fakeHost()
    const s = createSession(target, 'write', 'k7t', h.api)
    await s.ensureRunning()
    const stats = await s.stats()
    expect([stats.cost, stats.toolCalls, stats.tokens]).toEqual([0, 0, {}])
  })

  test('state is fetched once per settled stretch, and overlapping refreshes are merged', async () => {
    let release: () => void = () => {}
    let slow = false
    const h = fakeHost({
      state: async () => {
        if (slow) await new Promise<void>(r => (release = r))
        return { sessionId: 's1' }
      },
    })
    const s = createSession(target, 'write', 'k8', h.api)
    await s.ensureRunning()
    const atStart = h.count('get_state')

    h.frame({ type: 'agent_start' })
    h.frame({ type: 'agent_end', isTerminal: true })
    await settle()
    expect(h.count('get_state')).toBe(atStart)

    slow = true
    h.frame({ type: 'session_settled' })
    h.frame({ type: 'model_changed' })
    h.frame({ type: 'thinking_level_changed' })
    h.frame({ type: 'config_update' })
    await settle()
    expect(h.count('get_state')).toBe(atStart + 1)
    slow = false
    release()
    await settle()
    expect(h.count('get_state')).toBe(atStart + 2)
    expect(s.phase.value).toBe('idle')
  })

  test('a state refresh that fails because the process stopped doesn\'t block the next ones (plans/W24 §6)', async () => {
    const h = fakeHost()
    const s = createSession(target, 'write', 'k8b', h.api)
    await s.ensureRunning()
    // The process stops while the rename is out, so its refresh finds none running.
    const renaming = s.rename('first').catch(() => undefined)
    await s.stop()
    await renaming
    await s.ensureRunning()
    const before = h.count('get_state')
    await s.rename('again')
    expect(h.count('get_state')).toBe(before + 1)
  })

  test('a historical attachment cannot be resent or rewound without fresh consent', async () => {
    const u1 = { type: 'message', id: 'u1', parentId: null, timestamp: 't', message: { role: 'user', content: '@"draft @2.txt"' } }
    const h = fakeHost({ entries: async () => ({ entries: [u1], leafId: 'u1' }) })
    const s = createSession(target, 'write', 'attachment-retry', h.api)
    await s.ensureRunning()
    expect(await s.editUser('u1', '', [], ['draft @2.txt'])).toBe(false)
    expect(h.count('navigate_tree')).toBe(0)
    expect(h.prompts).toEqual([])
  })

  test('editing a message mid-turn waits for the turn to end before moving in the tree', async () => {
    const u1 = { type: 'message', id: 'u1', parentId: null, timestamp: 't', message: { role: 'user', content: 'first question' } }
    const h = fakeHost({ entries: async () => ({ entries: [u1], leafId: 'u1' }) })
    const s = createSession(target, 'write', 'k9', h.api)
    await s.ensureRunning()
    h.frame({ type: 'agent_start' })
    await settle()
    expect(s.streaming.value).toBe(true)

    const edit = s.editUser('u1', 'second try')
    await settle()
    expect(h.count('abort')).toBe(1)
    expect(h.count('navigate_tree')).toBe(0)
    h.frame({ type: 'agent_end', isTerminal: true })
    await edit
    expect(h.requests.map(r => r.type).filter(t => ['abort', 'navigate_tree', 'prompt'].includes(String(t))).slice(-3)).toEqual(['abort', 'navigate_tree', 'prompt'])
  })

  test('a session is titled once after a prompt sent here settles, never just for being opened', async () => {
    const userEntry = { type: 'message', id: 'u1', parentId: null, timestamp: 't', message: { role: 'user', content: [{ type: 'text', text: 'Add caching to the API client' }] } }
    const answer = { type: 'message', id: 'a1', parentId: 'u1', timestamp: 't', message: { role: 'assistant', content: [{ type: 'text', text: 'Done' }], stopReason: 'stop' } }
    const opts: Options = { entries: async () => ({ entries: [userEntry, answer], leafId: 'a1' }) }
    const h = fakeHost(opts)
    const s = createSession({ ...target, file: '/sessions/old.jsonl' }, 'write', 'k-title', h.api)
    await s.ensureRunning()
    h.frame({ type: 'session_settled' })
    await settle()
    expect(h.prompts.map(p => p.message)).toEqual([])

    expect(s.allowSideTurns.value).toBe(false)
    await s.prompt('Add caching to the API client')
    opts.entries = async cmd => cmd.since === 'a1'
      ? { entries: [{ ...userEntry, id: 'u2', parentId: 'a1' }, { ...answer, id: 'a2', parentId: 'u2' }], leafId: 'a2' }
      : { entries: [], leafId: 'a2' }
    for (const f of [{ type: 'agent_start' }, { type: 'turn_end' }, { type: 'agent_end' }, { type: 'session_settled' }]) h.frame(f)
    await settle()
    expect(s.allowSideTurns.value).toBe(true)
    h.frame({ type: 'session_settled' })
    await settle()
    expect(h.prompts.map(p => p.message)).toEqual(['Add caching to the API client', '/rename'])
    // omp's report of the rename is not shown as command output.
    h.frame({ type: 'command_output', text: 'Session renamed to API caching.' })
    h.frame({ type: 'session_info_update', title: 'API caching', sessionId: 's1' })
    await settle()
    expect(s.commandOutput.value).toEqual([])
  })

  test('rename, resume with another model, and a cancelled fork', async () => {
    const h = fakeHost()
    const opened: unknown[] = []
    const open = h.api.open
    h.api.open = async (args) => {
      opened.push(args)
      return open(args)
    }
    const s = createSession({ ...target, file: '/sessions/s.jsonl', model: 'a/new-session-only' }, 'write', 'k-rn', h.api)
    await s.ensureRunning()
    await s.rename('My session')
    expect(h.requests).toContainEqual({ type: 'set_session_name', name: 'My session' })
    expect(opened.at(-1)).toMatchObject({ resume: '/sessions/s.jsonl', model: undefined })

    await s.resumeWith('ollama/gemma4:latest')
    expect(opened.at(-1)).toMatchObject({ resume: '/sessions/s.jsonl', model: 'ollama/gemma4:latest' })
    expect(h.requests).toContainEqual({ type: 'set_model', provider: 'ollama', modelId: 'gemma4:latest' })
    // Once running, the session file records the model: a later restart uses it, not the override.
    await s.stop()
    await s.ensureRunning()
    expect(opened.at(-1)).toMatchObject({ model: undefined })
  })

  test('a fork an extension cancels is an error, not a silent no-op', async () => {
    const h = fakeHost({ fail: ['fork-cancel'] })
    const s = createSession(target, 'write', 'k-fork', h.api)
    await s.ensureRunning()
    await expect(s.fork()).rejects.toThrow('cancelled')
  })

  test('a session omp cannot restore names the missing model', async () => {
    const h = fakeHost()
    const s = createSession({ ...target, file: '/sessions/s.jsonl' }, 'write', 'k-x', h.api)
    await s.ensureRunning()
    s.onStatus({ handle: s.handle.value!, phase: 'exited', needsInput: false, sessionFile: null, exit: 'omp exited (exit status: 1)\n\nError: Could not restore model acme/gone-1\n' })
    expect(s.unrestoredModel.value).toBe('acme/gone-1')
  })

  test('a custom mode sends its instructions and settings, and is given again after a restart', async () => {
    const writing = { id: 'w', name: 'Writing', plan: false, instructions: 'Answer in prose, no code.', model: 'ollama/gemma4:latest', thinking: 'low' }
    const h = fakeHost()
    const s = createSession({ ...target, file: '/sessions/m.jsonl' }, 'write', 'k-mode', h.api)
    await s.ensureRunning()
    expect(h.ops).not.toContain('mode.set')
    await s.setMode(writing)
    expect(h.ops.at(-1)).toBe('mode.set')
    expect(h.requests).toContainEqual({ type: 'set_model', provider: 'ollama', modelId: 'gemma4:latest' })
    expect(h.requests).toContainEqual({ type: 'set_thinking_level', level: 'low' })
    expect(s.currentMode.value.name).toBe('Writing')

    await s.stop()
    const before = h.ops.length
    await s.ensureRunning()
    expect(h.ops.slice(before)).toContain('mode.set')

    // Plan mode is omp's: choosing Plan turns it on, and the Writing instructions go.
    await s.setMode({ id: 'plan', name: 'Plan', plan: true })
    expect(s.planning.value).toBe(true)
    expect(s.currentMode.value.name).toBe('Plan')
  })
})

/** plans/W26 §3.4: each life of a session played once per call it makes and per way that call
 *  can fail, then held to four rules. */
describe('failure sweep (plans/W26 §3.4)', () => {
  // Real time: a call that never answers can't be awaited, only outwaited. The runs go in parallel.
  // Above the 300 ms a plugin load waits for omp's stderr.
  const STEP_MS = 500
  const timed = (p: Promise<unknown>): Promise<'ok' | 'threw' | 'hung'> => Promise.race([
    p.then(() => 'ok' as const, () => 'threw' as const),
    new Promise<'hung'>(r => setTimeout(r, STEP_MS, 'hung')),
  ])
  /** Calls whose failure has a fallback, so they go to the log only (plans/W26 §3.1). */
  const QUIET = new RegExp([
    // Agents then show from the task tool's updates.
    '^request (set_subagent_subscription|get_subagents)$',
    // The file's newest page falls back to omp's full reply.
    '^sessionPage$',
    // The turn a plan proposal stops goes on where the user sees it, with Stop.
    '^request abort$',
  ].join('|'))

  type Session = ReturnType<typeof createSession>
  type Host = ReturnType<typeof fakeHost>
  const turn = async (s: Session, h: Host, frames: unknown[]) => {
    for (const f of [{ type: 'agent_start' }, ...frames, { type: 'turn_end' }, { type: 'agent_end' }, { type: 'session_settled' }]) h.frame(f)
    await settle()
    while (s.streaming.value) await settle()
  }
  const lives: Record<string, { options: Options, file?: string, steps: (s: Session, h: Host) => [string, () => Promise<unknown>][] }> = {
    everyday: {
      options: {},
      steps: (s, h) => [
        ['start', () => s.ensureRunning()],
        ['prompt', async () => {
          await s.prompt('hello')
          await turn(s, h, [delta('m1', 'hi')])
        }],
        ['rename', () => s.rename('named')],
        ['plugin', async () => {
          s.loadPlugin('coin')
          await settle()
          while (s.loadingPlugin.value) await settle()
        }],
        ['stop', () => s.stop()],
        ['restart', () => s.ensureRunning()],
      ],
    },
    plan: {
      options: { hello: { plan: { enabled: true, planFilePath: 'local://x-plan.md' } } },
      file: '/sessions/s1.jsonl',
      steps: (s, h) => [
        ['start', () => s.ensureRunning()],
        ['propose', () => turn(s, h, [
          { type: 'tool_execution_start', toolCallId: 't1', toolName: 'bash', args: { command: 'propose x' } },
          { type: 'tool_execution_end', toolCallId: 't1', toolName: 'bash', result: { content: [], details: { toolCommands: [{ tool: 'propose', inner: { planFilePath: 'local://x-plan.md', title: 'X' } }] } } },
        ])],
        // An approved plan starts its turn.
        ['approve', async () => {
          await s.approvePlan('compact')
          await turn(s, h, [])
        }],
      ],
    },
  }

  async function play(life: string, run: string, fault?: { at: number, how: Fault }) {
    const { options, file, steps } = lives[life]!
    const h = fakeHost({ ...options, fault })
    const s = createSession({ ...target, file }, 'write', run, h.api)
    // What reached the user: an exit and a stale mark can be cleared by a later step.
    let shown = 0
    watch([s.exit, s.stale], ([e, st]) => (e || st) && shown++, { flush: 'sync' })
    h.exited = handle => s.onStatus({ handle, phase: 'exited', needsInput: false, sessionFile: null, exit: 'omp exited (signal: 9)' })
    const outcome: string[] = []
    const broken: string[] = []
    for (const [name, step] of steps(s, h)) {
      outcome.push(`${name} ${await timed(step())}`)
      await settle()
      // 2. Nothing left on: every step ends its own work (the turns the script plays end).
      const running = s.handle.value !== undefined
      const marks = {
        'working': s.streaming.value,
        'starting': s.phase.value === 'starting',
        'loadingPlugin': !!s.loadingPlugin.value,
        'pendingPrompt': !!s.pendingPrompt.value,
        'compacting': s.compacting.value,
        'a plan review outside plan mode': !!s.pendingPlan.value && !s.planning.value,
        'an overlay that disagrees with plan mode': running && h.scopes.length > 0 && h.scopes.at(-1)!.planning !== s.planning.value,
      }
      for (const [mark, on] of Object.entries(marks)) if (on) broken.push(`${mark} left on after ${name}`)
    }
    // 4. Quiet afterwards: once answers still out (a timeout's) are in, no more calls.
    await new Promise(r => setTimeout(r, 100))
    const made = h.trail.length
    await new Promise(r => setTimeout(r, 50))
    if (h.trail.length > made) broken.push(`kept calling: ${h.trail.slice(made).join(', ')}`)
    // 3. Said: a step that threw is a toast; an error notice, an exit and a stale mark are in the
    // conversation. Calls with a fallback only go to the log.
    const said = outcome.filter(o => o.endsWith('threw')).length + s.notices.value.filter(n => n.level === 'error').length + shown
    if (h.faulted && said === 0 && !QUIET.test(h.trail[fault!.at - 1]!)) broken.push('said nothing')
    // 1. Usable or explained: with the fault past, Restart and a prompt work.
    const restart = await timed(s.ensureRunning())
    const again = await timed(s.prompt('again'))
    if (restart !== 'ok' || again !== 'ok' || !h.prompts.some(p => p.message === 'again')) broken.push(`not usable: restart ${restart}, prompt ${again}`)
    return { trail: h.trail.slice(0, made), outcome, broken }
  }

  for (const life of Object.keys(lives)) {
    test(`${life}: after any call fails in any way, the session is usable, has nothing left on, said so, and is quiet`, async () => {
      const base = await play(life, `sweep-${life}`)
      expect(base.broken).toEqual([])
      const ways: Fault[] = ['refuse', 'timeout', 'late', 'end']
      const runs = await Promise.all(base.trail.flatMap((call, i) => ways.map(async (how) => {
        const r = await play(life, `sweep-${life}-${i}-${how}`, { at: i + 1, how })
        return `${i + 1} ${call} ${how} | ${r.outcome.filter(o => !o.endsWith('ok')).join('; ')} | ${r.broken.join('; ')}`
      })))
      expect(runs.filter(r => !r.endsWith('| '))).toEqual([])
    }, 60_000)
  }
})

describe('saved history and explicit interruption recovery', () => {
  const file = '/work/sessions/a.jsonl'
  const source = { ...target, file, sessionId: 's1' }
  const model = { provider: 'local', id: 'original' }
  const history = [
    { type: 'model_change', id: 'm', parentId: null, model: 'local/original' },
    { type: 'message', id: 'u', parentId: 'm', message: { role: 'user', content: 'pick up here' } },
    { type: 'custom', customType: 'session_activation', id: 'tip', parentId: 'u' },
  ]
  const idle = {
    model, sessionId: 's1', sessionFile: file, isStreaming: false, isCompacting: false, isSettled: true, hasPendingAsyncWork: false,
    queuedMessages: { steering: [], followUp: [] }, queuedMessageCount: 0,
  }

  test('a blocked open shows paged history, refuses input and never opens a writer on activation', async () => {
    const h = fakeHost({ file: history, lineBytes: 1024 * 1024 })
    const attempts: boolean[] = []
    h.api.open = async (args) => {
      attempts.push(!!args.openForChat)
      throw new OwnershipError({ reason: 'elsewhere', message: 'Held by another process.' })
    }
    const s = createSession(source, 'write', 'blocked', h.api)
    await s.ensureRunning()
    // Older pages load in the background, a frame each.
    while (!s.items.value.length) await settle()
    expect(s.items.value.map(i => i.entryId)).toContain('u')
    expect(s.handle.value).toBeUndefined()
    await expect(s.prompt('do not send')).rejects.toThrow('Held by another process')
    await s.ensureRunning()
    expect(attempts).toEqual([false])
    expect(h.requests).toEqual([])
    await s.checkAgain()
    expect(attempts).toEqual([false, false])
  })

  test('opening for chat after interrupted tools is separate from recovery', async () => {
    const h = fakeHost({ file: history, entries: async () => ({ entries: [], leafId: 'tip' }), state: async () => idle })
    const open = h.api.open
    h.api.open = async (args) => {
      if (!args.openForChat) throw new OwnershipError({ reason: 'interrupted', message: 'Interrupted tools' })
      return open(args)
    }
    const s = createSession(source, 'write', 'cut-off', h.api)
    await s.ensureRunning()
    await s.checkAgain()
    expect(s.handle.value).toBeUndefined()
    await s.openForChat()
    expect(s.phase.value).toBe('idle')
    expect(s.readOnly.value).toBeUndefined()
    expect(h.count('resume')).toBe(0)
    expect(h.prompts).toEqual([])
  })

  test('history alone does no work; only a confirmed, unchanged, idle turn resumes once', async () => {
    const options: Options = {
      file: [...history],
      entries: async cmd => ({ entries: cmd.since ? [] : history, leafId: 'tip' }),
      state: async () => idle,
      replies: { get_available_models: () => ({ models: [model] }) },
    }
    const h = fakeHost(options)
    const s = createSession(source, 'write', 'interrupted', h.api)
    await s.ensureRunning()
    const review = { ...interruptedTurn(s.tree.value, s.leafId.value)!, file, id: 's1', handle: s.handle.value }
    let owned = false
    let active = true
    const api = { ...h.api, checkOwner: async () => {
      if (!owned) throw new Error('Lease lost')
    } }
    const resume = () => continueInterrupted(s, review, () => active, api)
    await expect(resume()).rejects.toThrow('Lease lost')
    owned = true
    for (const change of [{ isStreaming: true }, { queuedMessageCount: 1 }, { isCompacting: true }, { model: { ...model, provider: 'other' } }, { sessionId: 'copy' }]) {
      options.state = async () => ({ ...idle, ...change })
      await expect(resume()).rejects.toThrow()
    }
    options.state = async () => idle
    options.file!.push({ id: 'new' })
    await expect(resume()).rejects.toThrow('changed')
    options.file!.pop()
    options.entries = async () => ({ entries: [], leafId: 'other' })
    await expect(resume()).rejects.toThrow('changed')
    options.entries = async () => ({ entries: [], leafId: 'tip' })
    options.replies = { get_available_models: () => ({ models: [] }) }
    await expect(resume()).rejects.toThrow('available')
    options.replies = { get_available_models: () => ({ models: [model] }) }
    active = false
    await expect(resume()).rejects.toThrow('changed')
    active = true
    expect(h.count('resume')).toBe(0)
    expect(h.prompts).toEqual([])
    await resume()
    expect(h.count('resume')).toBe(1)
    expect(h.prompts).toEqual([])
    expect(s.controlBusy.value).toBe(false)
  })
})
