import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'
import { z } from 'zod'
import { errorText } from '../background'
import { isAbsolute } from '../paths'
import type { HostApi } from './host'
import type { Loop } from './modes'
import { SlashCommand } from './schema'
import type { SessionCore } from './session-state'
import { canReconnect, noFresh } from './slash'
import { same } from './transcript'

// Unlike the display parser, a destructive confirmation must not default unread work to idle.
const Work = z.object({
  sessionId: z.string(), sessionFile: z.string().optional(),
  model: z.object({ provider: z.string(), id: z.string() }).optional(),
  isStreaming: z.boolean(), isCompacting: z.boolean(), isSettled: z.boolean(),
  hasPendingAsyncWork: z.boolean(), queuedMessageCount: z.number().int().nonnegative(),
})
const BeforeClear = Work.extend({
  queuedMessages: z.object({ steering: z.array(z.string()), followUp: z.array(z.string()), liveSteered: z.number().optional() }),
  messageCount: z.number().int().nonnegative(),
  goal: z.object({ id: z.string(), status: z.string() }).nullish(),
})
const Handoff = z.object({ savedPath: z.string().refine(isAbsolute) }).nullable()
const Commands = z.object({ commands: z.array(SlashCommand) })
const Cleared = z.object({ droppedCount: z.number().int().nonnegative() })
const changed = 'The session changed. Check the current conversation and try again.'
const busy = 'Wait for the response, command, submission or compaction to finish.'

export interface ClearReview {
  work: z.infer<typeof BeforeClear>
  leaf: string | null
  jobs: string[]
  agents: string[]
  loop?: number
}
export type ClearChoice = 'clear' | 'recover' | 'cancel'

interface ContextHost {
  api: Pick<HostApi, 'request'>
  handle: Ref<number | undefined>
  core: Ref<SessionCore>
  leafId: Ref<string | null>
  loop: Ref<Loop | undefined>
  controlBusy: Ref<boolean>
  working: () => boolean
  syncEntries: () => Promise<void>
  afterClear: () => Promise<void>
}

export function createContextActions(host: ContextHost) {
  const { api, handle, core, loop, controlBusy } = host
  const saving = ref(false)
  const handoff = ref<string | null>()
  const pending = ref<'clear' | 'fresh'>()
  const idle = computed(() => {
    const s = core.value
    return s.activity === 'idle' && !s.pendingPrompt && !s.compacting && !s.retry && !s.dialogs.length && !s.pendingPlan
  })
  const reconnectSupported = computed(() => canReconnect(core.value.commands))
  watch(() => core.value.info?.sessionId, () => {
    handoff.value = undefined
  })

  async function saveHandoff() {
    const h = handle.value
    const id = core.value.info?.sessionId
    if (h === undefined || !id || saving.value || controlBusy.value) throw new Error('Wait for this session to be ready.')
    saving.value = true
    try {
      const result = await api.request(h, { type: 'handoff', local: true }, Handoff)
      if (h !== handle.value || id !== core.value.info?.sessionId) throw new Error(changed)
      handoff.value = result?.savedPath ?? null
    }
    finally {
      saving.value = false
    }
  }

  function start(action: 'fresh' | 'clear', current: () => boolean) {
    const h = handle.value
    const id = core.value.info?.sessionId
    if (h === undefined || !id || !current()) throw new Error(changed)
    if (controlBusy.value || !idle.value || host.working() || saving.value) throw new Error(busy)
    pending.value = action
    controlBusy.value = true
    function check(work?: z.infer<typeof Work>) {
      if (!current() || handle.value !== h || core.value.info?.sessionId !== id || (work && work.sessionId !== id)) throw new Error(changed)
      if (!idle.value || host.working() || work?.isStreaming || work?.isCompacting || (work && !work.isSettled && !work.hasPendingAsyncWork && !work.queuedMessageCount)) throw new Error(busy)
    }
    return { h, check }
  }

  async function reconnect(current: () => boolean) {
    if (!reconnectSupported.value) throw new Error(noFresh)
    const { h, check } = start('fresh', current)
    try {
      const model = core.value.info?.model
      const work = await api.request(h, { type: 'get_state' }, Work)
      check(work)
      const { commands } = await api.request(h, { type: 'get_available_commands' }, Commands)
      check()
      const now = core.value.info?.model
      if (model?.provider !== work.model?.provider || model?.id !== work.model?.id || now?.provider !== model?.provider || now?.id !== model?.id) throw new Error(changed)
      if (!reconnectSupported.value || !canReconnect(commands)) throw new Error(noFresh)
      // omp 19.8 emits command_output even before the admission reply; prompt_result can
      // misleadingly report an aborted turn. Only the built-in's own report confirms a reset.
      const from = core.value.commandOutput.length
      const outcome = Promise.withResolvers<string | undefined>()
      const stop = watch([handle, () => core.value.commandOutput], () => {
        if (h !== handle.value) return outcome.resolve(changed)
        const lines = core.value.commandOutput
        for (let i = from; i < lines.length; i++) {
          const text = lines[i]!.text
          if (/^Fresh provider session started\b/.test(text)) return outcome.resolve(undefined)
          if (/^(?:Failed to (?:reset|start a fresh) provider|Cannot reset provider|\/fresh\b)/i.test(text)) return outcome.resolve(text)
        }
      })
      const timer = setTimeout(() => outcome.resolve('omp did not confirm the provider reset. Check the conversation before trying again.'), 10_000)
      try {
        await api.request(h, { type: 'prompt', message: '/fresh' })
        const error = await outcome.promise
        if (error) throw new Error(error)
      }
      finally {
        stop()
        clearTimeout(timer)
      }
    }
    finally {
      pending.value = undefined
      controlBusy.value = false
    }
  }

  async function clear(current: () => boolean, ask: (review: ClearReview, changed: boolean) => Promise<ClearChoice>): Promise<ClearChoice> {
    const { h, check } = start('clear', current)
    async function review(): Promise<ClearReview> {
      check()
      await host.syncEntries()
      check()
      const work = await api.request(h, { type: 'get_state' }, BeforeClear)
      check(work)
      const s = core.value
      if (s.scheduled.length) throw new Error('Scheduled messages are separate from the queue. Wait for them or cancel them in Send later before clearing context.')
      if (work.goal?.status === 'active' || s.goal?.status === 'active') throw new Error('Pause the goal before clearing context so work won’t start again.')
      return {
        work, leaf: host.leafId.value,
        jobs: s.jobs.running.map(j => j.id),
        agents: Object.values(s.agents.byId).filter(a => a.status === 'running' || a.status === 'pending').map(a => a.id),
        loop: loop.value && !loop.value.paused ? loop.value.startedAt : undefined,
      }
    }
    try {
      let before = await review()
      let revised = false
      for (;;) {
        // Even equal chip text can now refer to a different picture.
        const queue = core.value.queue
        const choice = await ask(before, revised)
        if (choice !== 'clear' && choice !== 'recover') return 'cancel'
        const now = await review()
        if (queue !== core.value.queue || !same(now, before)) {
          before = now
          revised = true
          continue
        }
        check()
        if (choice === 'recover') return choice
        await api.request(h, { type: 'clear_context' }, Cleared)
        if (handle.value !== h || core.value.info?.sessionId !== now.work.sessionId) throw new Error(changed)
        if (loop.value && !loop.value.paused) loop.value = { ...loop.value, paused: true }
        try {
          await host.afterClear()
        }
        catch (e) {
          throw new Error(`Context was cleared, but the view may be out of date. Refresh this conversation. ${errorText(e)}`, { cause: e })
        }
        return choice
      }
    }
    finally {
      pending.value = undefined
      controlBusy.value = false
    }
  }

  return { saving, handoff, saveHandoff, pending, idle, reconnectSupported, reconnect, clear }
}
