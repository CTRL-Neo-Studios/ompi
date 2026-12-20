import { describe, expect, test } from 'bun:test'
import { ref, shallowRef } from 'vue'
import type { z } from 'zod'
import type { HostApi } from './host'
import type { Loop } from './modes'
import { SessionState } from './schema'
import { initialCore, reduce } from './session-state'
import { createContextActions } from './context-actions'

const current = () => true
function session() {
  const work = {
    sessionId: 's', sessionFile: '/tmp/s.jsonl', model: { provider: 'local', id: 'm' },
    isStreaming: false, isCompacting: false, isSettled: true, messageCount: 3,
    hasPendingAsyncWork: false, queuedMessageCount: 0,
    queuedMessages: { steering: [] as string[], followUp: [] as string[] },
  }
  const commands = [{ name: 'fresh', source: 'builtin' }]
  const core = shallowRef(initialCore())
  core.value = { ...core.value, activity: 'idle', info: SessionState.parse(work), commands }
  const handle = ref(7)
  const leafId = ref<string | null>('leaf')
  const loop = ref<Loop>()
  const controlBusy = ref(false)
  const calls: Record<string, unknown>[] = []
  const answers: Record<string, () => unknown> = {
    get_state: () => work,
    handoff: () => null,
    get_available_commands: () => ({ commands }),
    clear_context: () => ({ droppedCount: work.messageCount }),
  }
  const request = (async (_h: number, cmd: Record<string, unknown>, schema?: z.ZodType) => {
    calls.push(cmd)
    const answer = answers[String(cmd.type)]
    if (!answer) throw new Error(`Unexpected ${String(cmd.type)}`)
    const data = await answer()
    return schema ? schema.parse(data) : data
  }) as HostApi['request']
  const flags = { working: false, refreshed: false, leaf: 'leaf' }
  const context = createContextActions({
    api: { request }, core, handle, leafId, controlBusy, loop,
    working: () => flags.working,
    async syncEntries() { leafId.value = flags.leaf },
    async afterClear() {
      flags.refreshed = true
      leafId.value = 'boundary'
    },
  })
  function output(text: string) {
    core.value = reduce(core.value, { type: 'frame', frame: { type: 'command_output', text } }).state
  }
  return { context, core, work, flags, loop, leafId, handle, controlBusy, calls, answers, output }
}

describe('session context', () => {
  test('local handoff distinguishes no task from a saved mid-turn brief, without a prompt', async () => {
    const s = session()
    await s.context.saveHandoff()
    expect(s.context.handoff.value).toBeNull()
    s.core.value = { ...s.core.value, activity: 'streaming' }
    s.answers.handoff = () => ({ savedPath: '/tmp/s/local/0.log' })
    await s.context.saveHandoff()
    expect(s.context.handoff.value).toBe('/tmp/s/local/0.log')
    expect(s.calls).toEqual([{ type: 'handoff', local: true }, { type: 'handoff', local: true }])
    expect(s.core.value.activity).toBe('streaming')
  })

  test('a stale or replaced provider builtin is never sent or substituted with a clear', async () => {
    for (const commands of [[], [{ name: 'fresh', source: 'extension' }]]) {
      const s = session()
      s.answers.get_available_commands = () => ({ commands })
      await expect(s.context.reconnect(current)).rejects.toThrow('Reconnect unavailable')
      expect(s.calls.map(c => c.type)).toEqual(['get_state', 'get_available_commands'])
      expect(s.controlBusy.value).toBe(false)
    }
  })

  test('a provider switch during the command check cancels reconnect', async () => {
    const s = session()
    s.answers.get_available_commands = () => {
      s.core.value = { ...s.core.value, info: SessionState.parse({ ...s.work, model: { provider: 'other', id: 'm' } }) }
      return { commands: s.core.value.commands }
    }
    await expect(s.context.reconnect(current)).rejects.toThrow('session changed')
    expect(s.calls.some(c => c.type === 'prompt')).toBe(false)
  })

  test('reconnect waits for new provider output, even if it comes before the admission reply', async () => {
    const s = session()
    s.answers.prompt = () => {
      s.output('Fresh provider session started (0 provider states pruned).')
      return { agentInvoked: true }
    }
    await s.context.reconnect(current)
    expect(s.calls.at(-1)).toEqual({ type: 'prompt', message: '/fresh' })
    const admitted = Promise.withResolvers<undefined>()
    s.answers.prompt = () => admitted.resolve(undefined)
    const result = s.context.reconnect(current)
    await admitted.promise
    s.output('Unrelated report')
    s.output('Failed to reset provider stream state')
    await expect(result).rejects.toThrow('Failed to reset provider')
    expect(s.calls.some(c => c.type === 'clear_context')).toBe(false)
  })

  test('idle and current are checked again after confirmation; a conflict never clears a new target', async () => {
    for (const race of ['working', 'streaming', 'compaction', 'scheduled', 'handle', 'tab']) {
      const s = session()
      let active = true
      await expect(s.context.clear(() => active, async () => {
        if (race === 'working') s.flags.working = true
        if (race === 'streaming') s.work.isStreaming = true
        if (race === 'compaction') s.work.isCompacting = true
        if (race === 'scheduled') s.core.value = { ...s.core.value, scheduled: [{ id: 1, text: 'later', dueAt: 10 }] }
        if (race === 'handle') s.handle.value++
        if (race === 'tab') active = false
        return 'clear'
      })).rejects.toThrow()
      expect(s.calls.every(c => c.type === 'get_state')).toBe(true)
      expect(s.controlBusy.value).toBe(false)
      expect(s.flags.refreshed).toBe(false)
    }
  })

  test('changed waiting input, branch and background jobs each require a new decision', async () => {
    const s = session()
    s.work.queuedMessageCount = 1
    s.work.queuedMessages.followUp = ['one']
    const decisions: string[] = []
    const result = await s.context.clear(current, async (review, revised) => {
      decisions.push(`${revised}:${review.leaf}:${review.work.queuedMessages.followUp[0]}:${review.jobs.join()}`)
      switch (decisions.length) {
        case 1:
          s.work.queuedMessages.followUp = ['two']
          break
        case 2:
          s.flags.leaf = 'other'
          break
        case 3:
          s.core.value = { ...s.core.value, jobs: { running: [{ id: 'job', type: 'bash', status: 'running', startTime: 1, label: 'running' }], recent: [] } }
          break
        default: return 'recover'
      }
      return 'clear'
    })
    expect(result).toBe('recover')
    expect(decisions).toEqual(['false:leaf:one:', 'true:leaf:two:', 'true:other:two:', 'true:other:two:job'])
    expect(s.calls.every(c => c.type === 'get_state')).toBe(true)
  })

  test('a replacement with identical chip text cannot inherit the earlier confirmation', async () => {
    const s = session()
    s.work.queuedMessageCount = 1
    s.work.queuedMessages.steering = ['photo']
    s.core.value = { ...s.core.value, queue: s.work.queuedMessages }
    const answer = await s.context.clear(current, async (_, revised) => {
      if (revised) return 'cancel'
      s.core.value = { ...s.core.value, queue: { steering: ['photo'], followUp: [] } }
      return 'clear'
    })
    expect(answer).toBe('cancel')
    expect(s.calls.some(c => c.type === 'clear_context')).toBe(false)
  })

  test('cancel and session_busy keep the view and loop intact; only a confirmed reset pauses and reconciles', async () => {
    const s = session()
    s.loop.value = { startedAt: 1, paused: false, rounds: 2, spec: { prompt: 'again', stop: { kind: 'never' }, compact: false } }
    expect(await s.context.clear(current, async () => 'cancel')).toBe('cancel')
    expect(s.calls.some(c => c.type === 'clear_context')).toBe(false)
    s.answers.clear_context = () => {
      throw new Error('session_busy')
    }
    await expect(s.context.clear(current, async () => 'clear')).rejects.toThrow('session_busy')
    expect(s.leafId.value).toBe('leaf')
    expect(s.loop.value.paused).toBe(false)
    expect(s.flags.refreshed).toBe(false)
    s.answers.clear_context = () => ({ droppedCount: 3 })
    s.work.hasPendingAsyncWork = true
    await s.context.clear(current, async ({ work }) => work.hasPendingAsyncWork ? 'clear' : 'cancel')
    expect(s.loop.value.paused).toBe(true)
    expect(s.flags.refreshed).toBe(true)
    expect(s.leafId.value).toBe('boundary')
    expect(s.calls.filter(c => c.type !== 'get_state')).toEqual([{ type: 'clear_context' }, { type: 'clear_context' }])
  })
})
