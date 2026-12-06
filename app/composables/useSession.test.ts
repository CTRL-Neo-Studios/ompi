// bun test app/composables
// The session lifecycle against an in-memory host. The bridge's `/ompi` prompts are answered
// with notify frames, as the real bridge extension does.
import { describe, expect, test } from 'bun:test'
import { watch } from 'vue'
import type { z } from 'zod'
import type { HostApi, Opened } from '~/utils/omp/host'
import type { Phase } from '~/utils/omp/types'
import { createSession } from './useSession'

interface Options {
  opened?: Partial<Opened>
  status?: Phase
  hello?: { plan?: { enabled: boolean, planFilePath?: string } } | Error
  entries?: () => Promise<unknown>
  state?: () => Promise<unknown>
  /** What a tail read of the session file returns. */
  tail?: unknown
  /** Command types that fail. */
  fail?: string[]
}

function fakeHost(o: Options = {}) {
  let deliver: ((raw: unknown) => void) | undefined
  let notifySeq = 0
  const calls: string[] = []
  const prompts: Record<string, unknown>[] = []
  const scopes: { scope: string, planning: boolean }[] = []
  const requests: Record<string, unknown>[] = []
  /** `>type` when a request is sent, `<type` when it is answered. */
  const log: string[] = []
  const tails: (number | undefined)[] = []
  const ops: string[] = []

  const answer: Record<string, (cmd: Record<string, unknown>) => unknown> = {
    get_entries: () => (o.entries ? o.entries() : { entries: [], leafId: null }),
    get_state: () => (o.state ? o.state() : { sessionId: 's1' }),
    navigate_tree: cmd => ({ cancelled: false, ...(cmd.entryId === 'u1' ? { editorText: 'first question' } : {}) }),
    set_label: () => undefined,
    set_session_name: () => undefined,
    set_model: () => undefined,
    fork: () => ({ cancelled: o.fail?.includes('fork-cancel') ?? false }),
    get_available_commands: () => ({ commands: [] }),
    prompt(cmd) {
      const message = String(cmd.message)
      if (!message.startsWith('/ompi ')) {
        prompts.push(cmd)
        return undefined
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
    async sessionTail(_file, maxEntries) {
      tails.push(maxEntries)
      return o.tail ?? { entries: [], leafId: null, total: 0 }
    },
    async setScope(_key, scope, planning) {
      scopes.push({ scope, planning })
    },
    send: async () => undefined,
    request: (async (_h: number, command: Record<string, unknown>, schema?: z.ZodType) => {
      requests.push(command)
      log.push(`>${String(command.type)}`)
      if (o.fail?.includes(String(command.type))) throw new Error(`${String(command.type)} failed`)
      const data = await (answer[String(command.type)]?.(command) ?? {})
      log.push(`<${String(command.type)}`)
      return schema ? schema.parse(data) : data
    }) as HostApi['request'],
  }
  const count = (type: string) => requests.filter(r => r.type === type).length
  return { api, calls, prompts, scopes, requests, ops, log, tails, count, frame: (raw: unknown) => deliver!(raw) }
}

const target = { cwd: '/work/project', workspaceId: 'ws' }
const settle = () => new Promise(r => setTimeout(r, 5))
const delta = (messageId: string, text: string) => ({
  type: 'message_update', messageId, assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: text },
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

  test('reattaching mid-turn shows the turn, keeps the live scope, and steers the next prompt', async () => {
    const h = fakeHost({ opened: { reattached: true, scope: 'yolo' }, status: 'streaming' })
    const s = createSession(target, 'write', 'k2', h.api)
    await s.ensureRunning()
    expect(s.phase.value).toBe('streaming')
    expect(s.scope.value).toBe('yolo')
    await s.prompt('also check the tests')
    expect(h.prompts.at(-1)).toMatchObject({ message: 'also check the tests', streamingBehavior: 'steer' })
  })

  test('a fresh session starts idle with the workspace scope', async () => {
    const h = fakeHost()
    const s = createSession(target, 'always-ask', 'k3', h.api)
    await s.ensureRunning()
    expect(s.phase.value).toBe('idle')
    expect(s.scope.value).toBe('always-ask')
    expect(h.scopes).toEqual([])
  })

  /** A host whose `get_entries` answers only once `release` is called. */
  function slowEntries(o: Options = {}) {
    let release: () => void = () => {}
    const gate = new Promise<void>(r => (release = r))
    const msg = (id: string, parentId: string | null, role: string) => ({ type: 'message', id, parentId, timestamp: 't', message: { role, content: [{ type: 'text', text: id }], model: 'm', provider: 'p' } })
    const all = [msg('u1', null, 'user'), msg('a1', 'u1', 'assistant'), msg('u2', 'a1', 'user'), msg('a2', 'u2', 'assistant')]
    const h = fakeHost({
      ...o,
      tail: { entries: all.slice(2), leafId: 'a2', total: null },
      entries: async () => {
        await gate
        return { entries: all, leafId: 'a2' }
      },
    })
    return { h, release: () => release() }
  }
  const resumed = { ...target, file: '/store/-p/s.jsonl' }

  test('a resumed session shows its newest entries from the file while omp starts', async () => {
    const { h, release } = slowEntries()
    const s = createSession(resumed, 'write', 'k-tail', h.api)
    const started = s.ensureRunning()
    await settle()
    expect(h.tails).toEqual([400])
    expect(s.phase.value).toBe('starting')
    expect(s.items.value.map(i => i.entryId)).toEqual(['u2', 'a2'])
    expect(s.partial.value).toBeUndefined()
    release()
    await started
    expect(s.phase.value).toBe('idle')
    expect(s.items.value.map(i => i.entryId)).toEqual(['u1', 'a1', 'u2', 'a2'])
  })

  test('the start steps that don\'t depend on each other overlap', async () => {
    const { h, release } = slowEntries()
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

  test('a prompt sent while starting goes out once the start is done; a failed start rejects it', async () => {
    const { h, release } = slowEntries()
    const s = createSession(resumed, 'write', 'k-early', h.api)
    void s.ensureRunning()
    const sent = s.prompt('hello there')
    await settle()
    expect(h.prompts).toEqual([])
    release()
    await sent
    expect(h.prompts).toMatchObject([{ message: 'hello there' }])

    const failing = slowEntries({ hello: new Error('bridge extension did not load') })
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
    expect(s.caps.value).toEqual({ plan: true, editAssistant: true, context: false, modes: true, browser: false, goto: true, label: true })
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
    const h = fakeHost({ entries: async () => ({ entries: [userEntry], leafId: 'u1' }) })
    const s = createSession({ ...target, file: '/sessions/old.jsonl' }, 'write', 'k-title', h.api)
    await s.ensureRunning()
    h.frame({ type: 'session_settled' })
    await settle()
    expect(h.prompts.map(p => p.message)).toEqual([])

    await s.prompt('Add caching to the API client')
    for (const f of [{ type: 'agent_start' }, { type: 'turn_end' }, { type: 'agent_end' }, { type: 'session_settled' }]) h.frame(f)
    await settle()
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

  test('a history too large for omp to send loads its newest part from the file', async () => {
    const entry = (id: string, parentId: string | null) => ({ type: 'message', id, parentId, timestamp: 't', message: { role: 'user', content: id } })
    const h = fakeHost({
      // The whole history is refused; asking for what follows the file's last entry works.
      entries: async () => {
        if (!h.requests.at(-1)?.since) throw new Error('RPC response exceeded the transport limit')
        return { entries: [entry('u4', 'u3')], leafId: 'u4' }
      },
      tail: { entries: [entry('u2', 'u1'), entry('u3', 'u2')], leafId: 'u3', total: 3 },
    })
    const s = createSession({ ...target, file: '/store/-p/big.jsonl' }, 'write', 'k-big', h.api)
    await s.ensureRunning()
    expect(s.phase.value).not.toBe('exited')
    expect(s.entries.value.map(e => e.id)).toEqual(['u2', 'u3', 'u4'])
    expect(s.leafId.value).toBe('u4')
    expect(s.partial.value).toEqual({ shown: 2, total: 3 })
    expect(h.requests.filter(r => r.type === 'get_entries').map(r => r.since)).toEqual([undefined, 'u3'])
  })
})
