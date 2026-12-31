<script setup lang="ts">
import type { Tab } from '~/composables/useTabs'
import type { Session } from '~/composables/useSession'
import type { RewindPlan } from '~/utils/omp/transcript'
import { rewindPlan } from '~/utils/omp/transcript'
import { runPlan } from '~/utils/omp/slash'
import { clockText, doingOf } from '~/utils/omp/agents'
import { jobMs, jobTitle } from '~/utils/omp/jobs'
import { todoSummary } from '~/utils/omp/todos'
import { liveParts } from '~/utils/omp/live-line'
import { goalLine, loopLine } from '~/utils/omp/modes'
import { isRunning } from '~/utils/omp/servers'
import type { LiveKind } from '~/utils/omp/live-line'
import { computerAtWork, toolTexts, windowApps } from '~/utils/omp/computer'
import { openUrl } from '@tauri-apps/plugin-opener'
import { background, errorText } from '~/utils/background'
import { copyItem, vMenu } from '~/utils/menus'
import { baseName } from '~/utils/paths'
import { sinceLabel } from '~/utils/whats-new'
import { UPopover } from '#components'
import { Bare } from '~/utils/bare'

const props = defineProps<{ tab: Tab, session: Session }>()
const tabs = useTabs()
const terminals = useTerminals()
const ws = useWorkspaces()
const ui = useUi()
const toast = useToast()

const resolved = props.session
const gitFailures = computed(() => [...resolved.gitFailures].filter(([key]) => key !== resolved.gitVisible.value))
const session = toRef(props, 'session')
provideSession(resolved)
const resumePicker = ref(false)
/** omp exits at start when no provider gives it a model (`sdk.ts`): "No default model selected",
 *  or none matching `enabledModels`. The way out is signing in, so the alert offers Accounts. */
const noModel = computed(() => /^No default model selected|^No model available matching/m.test(session.value.exit.value ?? ''))
/** It couldn't start for want of a usable omp (`omp::discover`, `open_session`). Once there is one
 *  the session shown starts by itself. */
const lacksOmp = computed(() => session.value.phase.value === 'exited' && /^omp (not found|\S+ is too old)/.test(session.value.exit.value ?? ''))
const { need: needsOmp } = useOmpSetup()
watch(() => lacksOmp.value && !needsOmp.value && !ws.loading.value && tabs.activeId.value === props.tab.id, (ready) => {
  if (ready) background(() => session.value.ensureRunning(), report)
})

// Background tabs stay mounted (hidden), so each shortcut checks this is the active tab.
const report = useReport()()
const ifActive = (handler: () => unknown) => ({ usingInput: true, handler: () => tabs.activeId.value === props.tab.id && background(handler, report) })
defineShortcuts(chordMap('Session', {
  model: ifActive(() => ui.modelPickerRequest.value++),
  plan: ifActive(() => onTuiCommand('plan', '', () => tabs.activeSession.value === session.value)),
  find: ifActive(() => transcript.value?.find()),
  prevPrompt: ifActive(() => transcript.value?.prompt(-1)),
  nextPrompt: ifActive(() => transcript.value?.prompt(1)),
}))

const slot = useTemplateRef<{ primary: () => boolean, dismiss: () => boolean }>('slot')
const requests = { primary: () => slot.value?.primary() ?? false, dismiss: () => slot.value?.dismiss() ?? false }
const blocked = computed(() => !!session.value.readOnly.value || !!rewinding.value || session.value.dialogs.value.length > 0 || !!session.value.pendingPlan.value)
const move = useMoveSession()
const collab = useOpenCollab()
const clearContext = useClearContext()
async function onTuiCommand(name: string, args: string, current: () => boolean) {
  const s = session.value
  const w = ws.byId(s.target.workspaceId)
  switch (name) {
    case 'clear':
      return clearContext(s, current)
    case 'fresh':
      return s.context.reconnect(current)
    case 'join':
      return collab(args)
    case 'collab':
      if (args === 'stop') return toast.add({ title: 'Stop sharing in the omp terminal that hosts the room.' })
      return collab('', true)
    case 'leave':
      return toast.add({ title: 'Leave in the browser, or stop sharing in the host terminal.' })
    case 'plan': {
      if (!s.caps.value.plan) throw new Error('Plan mode isn’t available with this omp version.')
      const available = () => current() && session.value === s && s.phase.value === 'idle' && !s.shellRunning.value && !s.pendingPrompt.value && !blocked.value
      if (!available()) throw new Error('Wait for the session to be idle before changing Plan mode.')
      return runPlan(args, s, available)
    }
    case 'new':
      if (!w) throw new Error('This workspace is no longer available.')
      await newSessionIn(w)
      return
    case 'fork':
      return s.fork()
    // omp prints its memory commands' Markdown; ompi shows memory in its own view (plans/W9).
    case 'memory':
      openView('memory')
      return
    // omp's `/git` is a terminal app; ompi has the Git view (plans/W10).
    case 'git':
      openView('git')
      return
    case 'wt':
    case 'worktree':
      return move.toWorktree(s)
    case 'move':
    case 'cd':
      return move.toFolder(s)
    case 'tree':
    case 'branch':
    case 'rewind':
      openView('outline')
      return
    case 'extensions':
    case 'status':
      openView('loaded')
      return
    // omp's Agent Hub: ompi's Agents view (plans/W39-agent-hub.md).
    case 'hub':
    case 'subagents':
      openView('agents')
      return
    case 'queue':
      if (!args) throw new Error('Add a message after /queue.')
      await s.followUp(args)
      return
    case 'resume':
      ui.paletteOpen.value = true
      return
    case 'settings':
    case 'hotkeys':
      openSettings(name === 'hotkeys' ? 'shortcuts' : 'appearance')
      return
    // omp's sign-in runs in its terminal; ompi's is Settings › Accounts.
    case 'login':
    case 'logout':
      openSettings('accounts')
      return
    // omp's `/plugins` and `/marketplace` answer in text; ompi has Settings › Plugins (plans/W21, W22).
    case 'plugins':
    case 'plugin':
    case 'marketplace':
      usePluginChanges().part.value = name === 'marketplace' ? 'find' : 'installed'
      openSettings('plugins')
      return
    case 'quit':
    case 'exit':
    case 'q':
      return tabs.close(props.tab.id)
    default:
      throw new Error(`/${name} only works in the omp terminal UI.`)
  }
}

// "Scroll to bottom" sits just above the island. (Nuxt UI's own button is placed at 86% of the
// transcript's height, which lands behind the composer; UI-POLISH B4.)
const island = useTemplateRef<HTMLElement>('island')
const dock = useTemplateRef<HTMLElement>('dock')
const scroller = shallowRef<HTMLElement | null>(null)
const transcript = useTemplateRef<{ toNewest: () => Promise<void>, away: boolean, newsAbove: boolean, toNews: () => void, find: () => Promise<void>, prompt: (dir: 1 | -1) => void }>('transcript')
const pageAway = ref(false)
onMounted(() => (scroller.value = island.value?.closest<HTMLElement>('.overflow-y-auto') ?? null))
useEventListener(scroller, 'scroll', () => {
  const el = scroller.value
  if (el && !transcript.value) pageAway.value = el.scrollHeight - el.scrollTop - el.clientHeight > 100
}, { passive: true })
// The transcript knows its window; another view (the empty session's) scrolls as a page does.
const scrollToEnd = () => transcript.value ? void transcript.value.toNewest() : scroller.value?.scrollTo({ top: scroller.value.scrollHeight, behavior: 'smooth' })

// Agents at work (the task tool's): a line above the composer says so wherever the transcript is scrolled.
const crew = computed(() => {
  const active = session.value.activeAgents.value
  const lead = active.find(a => a.status === 'running') ?? active[0]
  if (!lead) return undefined
  const calls = new Set(active.map(a => a.callId))
  const doing = doingOf(lead)
  return { running: active.length, total: session.value.agents.value.filter(a => calls.has(a.callId)).length, lead, doing: doing.charAt(0).toLowerCase() + doing.slice(1) }
})
function showCrew() {
  const s = session.value
  if (!s.activeAgents.value.some(a => a.id === s.agentPick.value)) s.agentPick.value = crew.value?.lead.id
  openView('agents')
}

// Where omp compacts, in percent of the window, for the live line's context part. The point comes
// from the bridge's context breakdown (as Overview's), read after a turn once context is past half
// the window. ponytail: a bridge call per turn past half; a compaction point in `get_state`
// would replace it.
const usage = computed(() => session.value.state.value?.contextUsage)
const usedPercent = computed(() => (usage.value?.contextWindow ? Math.round((usage.value.tokens / usage.value.contextWindow) * 100) : undefined))
const compactAt = ref<number>()
watch([
  () => (usedPercent.value ?? 0) >= 50,
  () => usage.value?.contextWindow,
  () => session.value.phase.value === 'idle',
  () => session.value.handle.value,
  () => session.value.state.value?.model?.id,
  () => session.value.state.value?.model?.provider,
], async ([past, limit, idle, handle, id, provider], previous, cleanup) => {
  const s = session.value
  if (!past || limit !== previous[1] || handle !== previous[3] || id !== previous[4] || provider !== previous[5]) compactAt.value = undefined
  if (!past || !idle || !s.caps.value.context) return
  let stale = false
  cleanup(() => {
    stale = true
  })
  const b = await s.contextBreakdown().catch(() => undefined)
  if (stale || b?.contextWindow !== limit) return
  const keep = b && !b.unavailable ? b.autoCompactBufferTokens : 0
  compactAt.value = b && keep && keep < b.contextWindow ? Math.round(((b.contextWindow - keep) / b.contextWindow) * 100) : undefined
}, { immediate: true })

// Cached tabs keep running jobs, but only a visible countdown needs a clock.
const visibility = useDocumentVisibility()
const visible = computed(() => tabs.activeId.value === props.tab.id && visibility.value === 'visible')
const liveNow = ref(Date.now())
watch(() => {
  if (!visible.value || resolved.openAgent.value) return 0
  if (resolved.jobs.value.running.length) return 1000
  return resolved.loop.value?.spec.stop.kind === 'time' ? 15_000 : 0
}, (interval, _, cleanup) => {
  if (!interval) return
  const tick = () => (liveNow.value = Date.now())
  tick()
  const timer = setInterval(tick, interval)
  cleanup(() => clearInterval(timer))
}, { immediate: true })

// Background jobs while any runs: how many, how many ended, and the one in front with how long
// it has run. A command's label is the command itself, so its last printed line says more; a job
// the model named keeps its name in front of that line.
const work = computed(() => {
  const { running, recent } = session.value.jobs.value
  const lead = running[0]
  if (!lead) return undefined
  const line = session.value.jobLines.value[lead.id] || lead.caption
  const doing = lead.intent ? [lead.intent, line].filter(Boolean).join(' · ') : line || jobTitle(lead)
  return { running: running.length, done: recent.length, doing, title: lead.label, time: clockText(jobMs(lead, liveNow.value) ?? 0) }
})
/** The turn whose changes went stale: the user sent a message, and the branch's entries still end
 *  with the turn before until they catch up. */
const staleTurn = ref<string>()
watch(() => session.value.pendingPrompt.value, p => p && (staleTurn.value = session.value.turnChanges.value.from))
const turnChanged = computed(() => {
  if (!session.value.streaming.value) return []
  const t = session.value.turnChanges.value
  return t.from !== undefined && t.from === staleTurn.value ? [] : t.files
})
/** Messages waiting to be sent later: how many, and the next one's time (plans/W42 §3.8). */
const scheduledNext = computed(() => {
  const list = session.value.scheduled.value
  if (!list.length) return undefined
  const next = new Date(Math.min(...list.map(p => p.dueAt)))
  const today = next.toDateString() === new Date().toDateString()
  return { count: list.length, next: next.toLocaleString([], { weekday: today ? undefined : 'short', hour: 'numeric', minute: '2-digit' }) }
})
const compacting = resolved.compacting
/** An open agent replaces the live line except for compaction, which must still be stoppable. */
const live = computed(() => (session.value.openAgent.value
  ? liveParts({ compacting: compacting.value, changed: 0 })
  : liveParts({
      // omp sending input to the desktop now, and the app it acts in (plans/W36 §3.3).
      computer: computerAtWork(session.value.live.value.tools.values(), windowApps(toolTexts(session.value.live.value.tools.values()))),
      git: session.value.gitWork.value,
      agents: crew.value && { running: crew.value.running, total: crew.value.total },
      todo: todoSummary(session.value.todos.value),
      jobs: session.value.jobs.value.running.length,
      services: session.value.services.value.filter(isRunning).length,
      terminal: terminals.live(session.value),
      scheduled: scheduledNext.value,
      goal: session.value.goal.value && goalLine(session.value.goal.value),
      loop: session.value.loop.value && loopLine(session.value.loop.value, liveNow.value),
      changed: turnChanged.value.length,
      compacting: compacting.value,
      context: usedPercent.value === undefined ? undefined : { percent: usedPercent.value, compactAt: compactAt.value },
      room: !!session.value.roomNext.value,
    })))
const strip = computed(() => live.value.length > 0)
/** What the first part is about, after its count: the agent or job in front, the task in hand,
 *  the files changed. */
const lead = computed(() => {
  switch (live.value[0]?.kind) {
    case 'agents': return crew.value && { text: `${crew.value.lead.id}: ${crew.value.doing}`, parallel: crew.value.running > 1 }
    case 'todo': return { text: todoSummary(session.value.todos.value).current }
    case 'jobs': return work.value && { text: work.value.doing, title: work.value.title, time: work.value.time, parallel: work.value.running > 1 }
    case 'changes': return { text: turnChanged.value.map(f => baseName(f.path)).join(', ') }
    default: return undefined
  }
})
const PART: Record<LiveKind, { icon: string, title: string }> = {
  computer: { icon: 'i-lucide-mouse-pointer-2', title: 'omp is sending input to your desktop' },
  terminal: { icon: 'i-lucide-square-terminal', title: 'Show the terminal' },
  goal: { icon: 'i-lucide-target', title: 'Show the goal' },
  loop: { icon: 'i-lucide-repeat', title: 'Show the loop' },
  scheduled: { icon: 'i-lucide-clock', title: 'Show what goes later' },
  git: { icon: 'i-lucide-git-branch', title: 'Show Git' },
  agents: { icon: '', title: 'Show the agents' },
  todo: { icon: 'i-lucide-list-checks', title: 'Show the to-do list' },
  jobs: { icon: '', title: 'Show the jobs' },
  services: { icon: 'i-lucide-server', title: 'Show the services' },
  changes: { icon: 'i-lucide-file-diff', title: 'Show the changed files' },
  context: { icon: 'i-lucide-gauge', title: 'Make room in the context' },
  room: { icon: 'i-lucide-shrink', title: 'Show the context' },
}
const roomOpen = ref(false)
// Gone parts close their popover, so the next one doesn't open by itself.
watch([() => session.value.scheduled.value.length, () => !!session.value.goal.value || !!session.value.loop.value, () => live.value.some(p => p.kind === 'context') && !compacting.value], ([later, mode, context]) => {
  if (!context) roomOpen.value = false
  if (!later) session.value.scheduledOpen.value = false
  if (!mode) session.value.modeOpen.value = false
})
/** The parts whose details open in place, over the line (plans/W77 §4). */
const popup = (kind: LiveKind) => kind === 'scheduled' ? session.value.scheduledOpen : kind === 'goal' || kind === 'loop' ? session.value.modeOpen : kind === 'context' && !compacting.value ? roomOpen : undefined
function openPart(kind: LiveKind) {
  if (kind === 'computer') return
  if (kind === 'agents') return showCrew()
  if (popup(kind)) return // a popover of its own
  if (kind === 'git' || kind === 'terminal') return openView(kind)
  // The changed files are in the Git view, folded until asked for; this part asks for them.
  openView(kind === 'changes' ? 'git' : 'overview')
  // The panel may mount now; each session has one, so the section is the one that is shown.
  // ponytail: finds the section in the page until W12.1 opens views by name.
  void nextTick(() => requestAnimationFrame(() => {
    const el = [...document.querySelectorAll<HTMLElement>(`#side-${kind === 'room' ? 'context' : kind}`)].find(el => el.offsetParent)
    el?.querySelector<HTMLElement>('.fold[aria-expanded="false"]')?.click()
    el?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }))
}

/** Something of this turn has streamed in: the one live-dependent input outside the live turn,
 *  and only a boolean, so a streamed frame doesn't re-render the transcript. */
const hasLive = computed(() => session.value.live.value.messages.length > 0)
const empty = computed(() => !session.value.items.value.length && !session.value.pendingPrompt.value && !hasLive.value)

/** This tab is the one shown: the transcript stays mounted while hidden and notes its place. */
const active = computed(() => tabs.activeId.value === props.tab.id)
const atStart = computed(() => !resolved.readOnly.value && resolved.atStart.value)
// Measure only on the first send. The same editor, canvas and request slot stay mounted.
watch(atStart, async (start) => {
  const el = island.value
  if (start || !active.value || !el || !matchMedia('(min-height: 600px) and (prefers-reduced-motion: no-preference)').matches) return
  const before = el.getBoundingClientRect().bottom
  await nextTick()
  const dy = before - el.getBoundingClientRect().bottom
  if (dy >= 0 || !el.isConnected) return
  const slide = el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.22, 1, .36, 1)' })
  slide.onfinish = () => useField().pulse()
})

// Rewind (UI-OVERHAUL §7): the turns that would go are dimmed under a "Rewind point" marker,
// and nothing changes until the user confirms. omp keeps them in the tree; files stay as they are.
const rewinding = ref<{ index: number, plan: RewindPlan }>()
// Reserve the live line, queue and actual draft first. An oversized stack scrolls with history.
const oversized = ref(false)
watchEffect((cleanup) => {
  const panel = scroller.value
  const group = dock.value
  const request = island.value?.querySelector<HTMLElement>('.slot')
  if (!panel || !group || !request || !active.value || !blocked.value) return
  const resize = new ResizeObserver(() => {
    if (!group.offsetHeight) return
    const room = panel.clientHeight - Number.parseFloat(getComputedStyle(panel).scrollPaddingTop)
      - (group.offsetHeight - request.offsetHeight)
    group.style.setProperty('--request-room', `${room}px`)
    oversized.value = room < request.offsetHeight
  })
  resize.observe(panel)
  resize.observe(group)
  cleanup(() => resize.disconnect())
})
function askRewind(i: number) {
  // The button is hidden while a reply streams (MessageItem's CSS); a keyboard path must not slip by.
  if (session.value.streaming.value) return
  const plan = rewindPlan(session.value.tree.value, session.value.items.value, i)
  if (plan) rewinding.value = { index: i, plan }
}
/** The first item that would go. */
const cutFrom = computed(() => (rewinding.value ? rewinding.value.index + (rewinding.value.plan.draft ? 0 : 1) : Infinity))
// The branch moving under a pending rewind (a new turn, a switch) makes the preview wrong.
watch(() => [session.value.leafId.value, session.value.streaming.value], () => (rewinding.value = undefined))
async function confirmRewind() {
  const r = rewinding.value
  if (!r) return
  rewinding.value = undefined
  try {
    const text = await session.value.rewind(r.plan.target)
    if (r.plan.draft && text) ui.composerInsert.value = { text, seq: (ui.composerInsert.value?.seq ?? 0) + 1 }
  }
  catch (e) {
    report(errorText(e))
  }
}
const rewindText = computed(() => {
  const p = rewinding.value?.plan
  if (!p) return ''
  const n = p.draft ? p.drops - 1 : p.drops
  const what = p.draft
    ? `This message${n ? ` and the ${n === 1 ? 'one' : `${n}`} after it` : ''} leave this branch, and its text goes back into the composer.`
    : `The ${n === 1 ? 'message' : `${n} messages`} below leave this branch.`
  return `${what} They stay in the tree. Files aren't changed back.`
})

watch(
  () => session.value.notices.value.at(-1),
  n => n && toast.add({
    title: n.text,
    color: n.level === 'error' ? 'error' : n.level === 'warning' ? 'warning' : 'neutral',
    ...(n.url
      ? {
          description: n.url,
          duration: 0,
          actions: [{ label: 'Open in browser', icon: 'i-lucide-external-link', color: 'neutral' as const, variant: 'outline' as const, onClick: () => background(() => openUrl(n.url!), m => toast.add({ title: 'Couldn\'t open the page', description: m, color: 'error' })) }],
        }
      : {}),
  }),
)
watch(
  () => session.value.commandOutput.value.at(-1),
  () => {
    if (active.value && !transcript.value) scrollToEnd()
  },
  { flush: 'post' },
)
</script>

<template>
  <UDashboardPanel
    :id="`chat-${tab.id}`"
    class="relative min-h-0"
    :ui="{ root: 'min-h-0', body: 'p-0 sm:p-0 overscroll-none overflow-x-hidden [overflow-anchor:none] scroll-pt-[calc(var(--ui-header-height)+1rem)]' }"
  >
    <template #body>
      <UContainer
        class="flex flex-1 flex-col gap-4 sm:gap-6"
        :class="{ 'max-w-4xl': !atStart }"
      >
        <OmpSetup
          v-if="lacksOmp && needsOmp"
          class="mt-[calc(var(--ui-header-height)+0.5rem)]"
        />
        <UAlert
          v-else-if="!session.readOnly.value && session.phase.value === 'exited' && session.exit.value"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          :title="noModel ? 'omp has no model to use yet' : 'omp stopped'"
          class="mt-(--ui-header-height)"
          :actions="noModel
            ? [{ label: 'Sign in to a provider', icon: 'i-lucide-log-in', onClick: () => openSettings('accounts') }, { label: 'Start again', icon: 'i-lucide-rotate-ccw', color: 'neutral', variant: 'ghost', onClick: () => session.ensureRunning() }]
            : session.unrestoredModel.value
              ? [{ label: 'Choose a model', icon: 'i-lucide-cpu', onClick: () => { resumePicker = true } }]
              : [{ label: 'Restart', icon: 'i-lucide-rotate-ccw', onClick: () => session.ensureRunning() }]"
        >
          <template #description>
            <p v-if="noModel">
              Sign in to a provider or add an API key in Settings › Accounts, then start again.
            </p>
            <template v-else>
              <p
                v-if="session.unrestoredModel.value"
                class="mb-2"
              >
                omp can't use this session's model, {{ session.unrestoredModel.value }}, any more. Choose another to continue; the conversation is kept.
              </p>
              <pre class="max-h-40 overflow-auto text-xs whitespace-pre-wrap">{{ session.exit.value }}</pre>
            </template>
          </template>
        </UAlert>
        <UModal
          v-if="resumePicker"
          v-model:open="resumePicker"
          title="Choose a model"
          :ui="{ content: 'max-w-[510px]' }"
        >
          <template #content>
            <ModelPicker
              :session="session"
              :on-pick="model => session.resumeWith(model)"
              @close="resumePicker = false"
            />
          </template>
        </UModal>

        <!-- Only the newest part of a very large session is loaded (useSession `walkBack`). -->
        <p
          v-if="session.partial.value && !empty && session.phase.value !== 'starting'"
          class="pt-(--ui-header-height) text-center text-xs text-dimmed"
        >
          {{ session.partial.value.error ? `The older part of this session couldn't be loaded (${session.partial.value.error}).` : 'This session is too large to load in full.' }}
          Showing the latest <span class="num">{{ session.partial.value.shown.toLocaleString() }}</span> entries; omp still has all of it.
          <UButton
            v-if="session.partial.value.error"
            label="Try again"
            size="xs"
            variant="link"
            class="p-0 align-baseline"
            @click="background(() => session.refresh(), report)"
          />
        </p>
        <!-- A resumed session shows its newest entries from the file while omp starts. -->
        <SessionLoading
          v-if="!atStart && session.phase.value === 'starting' && empty"
          class="view-in"
          :stage="session.startStage.value"
          :resumed="!!session.sessionFile.value"
        />
        <AgentThread
          v-else-if="session.openAgent.value"
          :id="session.openAgent.value"
          :key="session.openAgent.value"
          :session="session"
          class="view-in"
        />
        <Transcript
          v-else-if="!atStart"
          ref="transcript"
          :session="session"
          :live="hasLive"
          :cut-from="cutFrom"
          :active="active"
          class="view-in"
          :class="session.partial.value ? 'pb-4 sm:pb-6' : 'pt-[calc(var(--ui-header-height)+1.75rem)] pb-4 sm:pb-6'"
          @rewind="askRewind"
        />
        <!-- omp's recap after a pause (plans/W35 §3.3): Reference, gone with the next message. -->
        <p
          v-if="session.side.value.recap && !session.streaming.value"
          v-menu="() => [copyItem('Copy recap', session.side.value.recap!)]"
          class="recap"
        >
          <UIcon
            name="i-lucide-history"
            class="mt-0.5 size-4 shrink-0"
          />
          <span>{{ session.side.value.recap }}</span>
        </p>

        <div
          v-for="c in session.commandOutput.value.slice(-3)"
          :key="c.id"
          class="rounded-lg border border-default bg-elevated/50 p-3"
        >
          <pre class="overflow-x-auto font-mono text-xs whitespace-pre text-default">{{ c.text }}</pre>
        </div>
        <div class="flex flex-col gap-2 first:mt-[calc(var(--ui-header-height)+1rem)] empty:hidden">
          <GitConflictNotice
            :session="session"
            :active="active"
          />
        </div>
        <UAlert
          v-for="[key, message] in gitFailures"
          :key="key"
          color="error"
          variant="subtle"
          :description="message"
          :actions="[{ label: 'Return to tab', onClick: () => openView('pull', key) }]"
          close
          @update:open="session.gitFailures.delete(key)"
        />
        <UAlert
          v-if="session.retry.value"
          color="warning"
          variant="subtle"
          icon="i-lucide-refresh-cw"
          :description="session.retry.value"
        />
        <UAlert
          v-if="session.loadingPlugin.value"
          color="info"
          variant="subtle"
          icon="i-lucide-plug-zap"
          :description="`Loading ${session.loadingPlugin.value}: this session starts again…`"
        />
        <UAlert
          v-if="session.stale.value"
          color="warning"
          variant="subtle"
          icon="i-lucide-refresh-cw-off"
          title="This conversation may be out of date"
          :description="session.stale.value"
          :actions="[{ label: 'Try again', icon: 'i-lucide-rotate-ccw', color: 'neutral', variant: 'outline', onClick: () => background(() => session.refresh(), m => toast.add({ title: 'Still couldn\'t bring it up to date', description: m, color: 'error' })) }]"
        />
        <div
          v-for="(lines, k) in session.widgets.value"
          :key="k"
          class="rounded-md bg-elevated/50 px-3 py-2 font-mono text-xs text-muted"
        >
          <div
            v-for="(l, i) in lines"
            :key="i"
          >
            {{ l }}
          </div>
        </div>

        <div
          ref="dock"
          class="z-10 pb-4"
          :class="atStart ? 'draft-page' : blocked && oversized ? 'relative' : 'sticky bottom-0'"
        >
          <SessionHorizon
            v-if="atStart && !session.drafting.value && !session.submitting.value && !blocked && !strip"
            :tab="tab"
          />
          <NewSessionContext
            v-if="atStart"
            :session="session"
          />
          <!-- The transcript fades into a blur that grows toward the composer. -->
          <ProgressiveBlur
            v-else
            edge="bottom"
            :layers="6"
            :step="2"
            :tint="0.3"
            class="-z-10"
            :class="{ 'live-backdrop': strip }"
            :style="{ top: '-36px' }"
          />
          <!-- The live line: what is in progress, each part opening its detail. -->
          <div
            v-if="strip"
            class="crew"
          >
            <template
              v-for="(p, i) in live"
              :key="p.kind"
            >
              <span
                v-if="i"
                class="sep"
                aria-hidden="true"
              >·</span>
              <component
                :is="popup(p.kind) ? UPopover : Bare"
                :open="popup(p.kind)?.value"
                :content="{ side: 'top', align: 'start' }"
                @update:open="(on: boolean) => popup(p.kind) && (popup(p.kind)!.value = on)"
              >
                <button
                  type="button"
                  class="part"
                  :class="{ lead: !i, parallel: !i && lead?.parallel }"
                  :title="!i && lead?.title ? lead.title : PART[p.kind].title"
                  @click="openPart(p.kind)"
                >
                  <template v-if="!i">
                    <AgentGlyph
                      v-if="p.kind === 'agents' || p.kind === 'jobs'"
                      status="running"
                    />
                    <UIcon
                      v-else
                      :name="p.kind === 'context' && compacting ? 'i-lucide-shrink' : PART[p.kind].icon"
                      class="size-4 shrink-0"
                      :class="{ compress: p.kind === 'context' && compacting }"
                    />
                    <b :role="p.kind === 'context' && compacting ? 'status' : undefined">{{ p.text }}</b>
                    <span
                      v-if="lead?.text"
                      class="detail"
                    >{{ lead.text }}</span>
                  </template>
                  <template v-else>
                    {{ p.text }}
                  </template>
                </button>
                <template #content>
                  <ScheduledMessages
                    v-if="p.kind === 'scheduled'"
                    :session="session"
                  />
                  <MakeRoom
                    v-else-if="p.kind === 'context'"
                    :session="session"
                    from-line
                    @close="roomOpen = false"
                  />
                  <ModeDetails
                    v-else
                    :session="session"
                  />
                </template>
              </component>
              <UButton
                v-if="p.kind === 'context' && compacting"
                label="Stop"
                aria-label="Stop compacting"
                size="xs"
                color="neutral"
                variant="outline"
                class="shrink-0"
                @click="background(() => session.abort(), m => toast.add({ title: 'Couldn’t stop compacting', description: m, color: 'error' }))"
              />
              <UButton
                v-if="p.kind === 'room'"
                icon="i-lucide-x"
                aria-label="Don’t make room after this turn"
                size="xs"
                color="neutral"
                variant="ghost"
                class="shrink-0"
                @click="session.roomNext.value = undefined"
              />
              <!-- Stop: omp's interrupt releases held keys and buttons and the controls (W36.D4). -->
              <UButton
                v-if="p.kind === 'computer'"
                label="Stop"
                size="xs"
                color="neutral"
                variant="outline"
                class="shrink-0"
                @click="background(() => session.stopAndRecover(), m => toast.add({ title: 'Couldn’t stop', description: m, color: 'error' }))"
              />
            </template>
            <small v-if="lead?.time"><span class="num">{{ lead.time }}</span></small>
          </div>
          <div
            ref="island"
            class="island"
          >
            <div
              class="pointer-events-none absolute inset-x-0 flex justify-center gap-2 *:pointer-events-auto"
              :class="strip ? '-top-[68px]' : '-top-10'"
            >
              <Transition name="to-end">
                <UButton
                  v-if="transcript?.newsAbove && newsOf(session)"
                  icon="i-lucide-arrow-up"
                  color="neutral"
                  variant="outline"
                  size="sm"
                  class="rounded-full"
                  :label="sinceLabel(newsOf(session)!.since)"
                  @click="transcript.toNews()"
                />
              </Transition>
              <Transition name="to-end">
                <UButton
                  v-show="transcript?.away ?? pageAway"
                  icon="i-lucide-arrow-down"
                  color="neutral"
                  variant="outline"
                  size="sm"
                  class="to-end rounded-full"
                  aria-label="Scroll to bottom"
                  @click="scrollToEnd"
                />
              </Transition>
            </div>
            <!-- omp's page, live, over the conversation while a turn works in it (W34). -->
            <BrowserPip
              :session="session"
              :active="visible"
            />
            <SessionRecovery :session="session" />
            <RequestSlot
              ref="slot"
              :active="active"
              :session="session"
              :rewind="rewinding ? { text: rewindText } : undefined"
              @rewind-confirm="confirmRewind"
              @rewind-cancel="rewinding = undefined"
            />
            <Composer
              v-show="!session.readOnly.value"
              :session="session"
              :blocked="blocked"
              :requests="requests"
              :run-command="onTuiCommand"
            />
          </div>
          <NewSessionStart
            v-if="atStart"
            :session="session"
          />
        </div>
      </UContainer>
    </template>
  </UDashboardPanel>
</template>

<style scoped>
.draft-page { position: relative; display: flex; flex-direction: column; margin-top: auto; padding-top: calc(var(--ui-header-height) + 1rem); }
/* Keep the first keystroke anchored. Alerts and widgets above the draft take priority. */
.draft-page .horizon { position: absolute; bottom: calc(100% - var(--ui-header-height) + 1.5rem); align-self: center; max-width: 100%; }
/* The alerts container is always mounted, even when the draft has the page to itself. */
:not(:empty) + .draft-page .horizon { visibility: hidden; }
@media (max-height: 600px) {
  .draft-page .horizon { visibility: hidden; }
}
.start-extra { order: -1; margin-bottom: 1.5rem; }
.draft-page:has(.tall) .start-extra { display: none; }
@media (max-height: 540px) {
  .draft-page { padding-top: var(--ui-header-height); }
  .start-extra { display: none; }
}
@media (min-height: 600px) and (prefers-reduced-motion: no-preference) {
  .draft-page { margin-block: auto; padding-block: var(--ui-header-height); }
  /* Menus open above the editor. Reserve half its height plus the top row and header. */
  .draft-page :deep(.composer > .bottom-full) { max-height: clamp(6rem, 50dvh - 50% - 5rem, 20rem); overflow-y: auto; }
  /* Outside the centering calculation: late history and the first keystroke never move the editor. */
  .start-extra { position: absolute; inset: calc(100% - 1rem) 0 auto; margin: 0; }
}
/* The conversation is wider than what is written in: these keep the start page's width. */
.crew, .island { width: 100%; max-width: 44rem; margin-inline: auto; }
/* The live line begins 36px into the blur, regardless of the editor's height. */
.live-backdrop { background: linear-gradient(transparent, var(--blur-tint) 36px); }
.to-end-enter-active, .to-end-leave-active { transition: opacity .15s ease-out, translate .15s ease-out; }
.to-end-enter-from, .to-end-leave-to { opacity: 0; translate: 0 4px; }
.crew { display: flex; align-items: center; gap: 8px; padding: 4px 8px 7px; overflow-x: auto; scrollbar-width: none; font-size: 12.5px; color: var(--ui-text-muted); animation: crew-in .18s var(--ease-out); }
.crew .part { display: flex; flex: none; align-items: center; gap: 8px; min-width: 0; text-align: left; white-space: nowrap; transition: color .15s ease-out; }
.crew .part.lead { flex: 0 1 auto; min-width: auto; }
:root[data-preset="digitization"] .crew .compress {
  background: var(--ui-primary);
  mask: repeating-linear-gradient(transparent 0 2px, #000 2px 4px) center / 12px 12px no-repeat;
  @media (prefers-reduced-motion: no-preference) { animation: compress 1.2s steps(5) infinite; }
}
@keyframes compress {
  0%, 100% { transform: scaleY(1); }
  65%, 80% { transform: scaleY(.45); }
}
.crew .part:not(.lead):hover { color: var(--ui-text-highlighted); }
.crew b { flex: none; font-weight: 500; color: var(--ui-text-highlighted); }
.crew .detail { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.crew .sep { flex: none; color: var(--ui-text-dimmed); }
.crew small { flex: none; margin-left: auto; font-size: 12px; color: var(--ui-text-dimmed); }
.crew .part:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; border-radius: 4px; }
@keyframes crew-in { from { opacity: 0; transform: translateY(3px); } }
@media (prefers-reduced-motion: reduce) { .crew { animation: none; } }
.recap { display: flex; gap: 8px; margin-top: -8px; font-size: 13px; font-style: italic; color: var(--ui-text-muted); }
</style>
