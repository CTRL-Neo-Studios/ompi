// bun test app/composables
// The session lifecycle against an in-memory host. The bridge's `/ompi` prompts are answered
// with notify frames, as the real bridge extension does.
import { describe, expect, test } from 'bun:test'
import type { z } from 'zod'
import type { HostApi, Opened } from '~/utils/omp/host'
import type { Phase } from '~/utils/omp/types'
import { createSession } from './useSession'

interface Options {
  opened?: Partial<Opened>
  status?: Phase
  hello?: { plan?: { enabled: boolean, planFilePath?: string } } | Error
  entries?: () => Promise<unknown>
}

function fakeHost(o: Options = {}) {
  let deliver: ((raw: unknown) => void) | undefined
  let notifySeq = 0
  const calls: string[] = []
  const prompts: Record<string, unknown>[] = []
  const scopes: { scope: string, planning: boolean }[] = []

  const answer: Record<string, (cmd: Record<string, unknown>) => unknown> = {
    get_entries: () => (o.entries ? o.entries() : { entries: [], leafId: null }),
    get_state: () => ({ sessionId: 's1' }),
    get_available_commands: () => ({ commands: [] }),
    prompt(cmd) {
      const message = String(cmd.message)
      if (!message.startsWith('/ompi ')) {
        prompts.push(cmd)
        return undefined
      }
      const req = JSON.parse(Buffer.from(message.slice(6), 'base64url').toString('utf8')) as { req: string, op: string }
      if (req.op === 'hello' && o.hello instanceof Error) throw o.hello
      const reply = req.op === 'hello'
        ? { ok: true, capabilities: { plan: true, goto: true, editAssistant: true, label: true, context: true }, plan: { enabled: false }, ...(o.hello as object) }
        : { ok: true, plan: { enabled: false } }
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
    async setScope(_key, scope, planning) {
      scopes.push({ scope, planning })
    },
    send: async () => undefined,
    request: (async (_h: number, command: Record<string, unknown>, schema?: z.ZodType) => {
      const data = await (answer[String(command.type)]?.(command) ?? {})
      return schema ? schema.parse(data) : data
    }) as HostApi['request'],
  }
  return { api, calls, prompts, scopes, frame: (raw: unknown) => deliver!(raw) }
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

  test('reattaching to a planning session re-applies the plan clamp when the overlay lost it', async () => {
    const h = fakeHost({ opened: { reattached: true, scope: 'yolo', planning: false }, hello: { plan: { enabled: true, planFilePath: 'local://PLAN.md' } } })
    const s = createSession(target, 'write', 'k4', h.api)
    await s.ensureRunning()
    expect(s.planning.value).toBe(true)
    expect(h.scopes).toEqual([{ scope: 'yolo', planning: true }])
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
})
