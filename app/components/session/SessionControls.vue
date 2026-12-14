<script setup lang="ts">
// The composer's row (UI-OVERHAUL §7, Island): attach, mode, model (a searchable popover with
// the thinking slider and fast mode inside, as in omp), extension status, and on the right the
// access level, always visible. Full access shows in the warning colour.
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { kbds } from '~/utils/shortcuts'
import { advisorState, modeLabel } from '~/utils/omp/modes'
import { ENDING_MS } from '~/utils/composer-life'

const props = defineProps<{ session: Session }>()
const { getKbdKey } = useKbd()
const emit = defineEmits<{ attach: [], form: ['goal' | 'loop'] }>()
const toast = useToast()
const modes = useModes()
const tabs = useTabs()
const ui = useUi()

const levels = ref<string[]>([])
watch(
  () => [props.session.handle.value, props.session.state.value?.model?.id],
  async ([h]) => {
    if (h === undefined) return
    levels.value = await props.session.thinkingLevels().catch(() => [])
  },
  { immediate: true },
)

const model = computed(() => props.session.state.value?.model)
// The living composer reaches the model's name (plans/W59 §3.3): it shimmers while the model
// works, and takes the run's ending once, in small.
const { settings } = useSettings()
const lively = computed(() => settings.value.composer.living && settings.value.appearance.layout !== 'minimal')
const ending = useEnding(props.session)
const endingNow = ref<string>()
let endingTimer: ReturnType<typeof setTimeout> | undefined
watch(ending, (e) => {
  if (!e || !lively.value) return
  clearTimeout(endingTimer)
  endingNow.value = e.kind
  endingTimer = setTimeout(() => (endingNow.value = undefined), ENDING_MS[e.kind])
})
onBeforeUnmount(() => clearTimeout(endingTimer))
const thinking = computed(() => props.session.state.value?.thinkingLevel)
const scope = computed(() => SCOPES.find(s => s.value === props.session.scope.value) ?? SCOPES.find(s => s.value === 'write')!)
const fast = computed(() => !!props.session.state.value?.fastModeEnabled)

async function run(what: string, fn: () => Promise<void>) {
  try {
    await fn()
  }
  catch (e) {
    toast.add({ title: `Couldn't ${what}`, description: errorText(e), color: 'error' })
  }
}

// --- model popover

const modelsOpen = ref(false)
const { search, loading, picker, groups, provider, providers, all } = useModelList(props.session, modelsOpen)
// ⌘M and the palette's "Change model…" open it on the session in front.
watch(() => ui.modelPickerRequest.value, () => {
  if (tabs.activeSession.value === props.session && props.session.handle.value !== undefined) modelsOpen.value = true
})

async function toggleFast() {
  await run('change fast mode', async () => {
    const active = await props.session.setFastMode(!fast.value)
    if (fast.value && !active) toast.add({ title: 'Fast mode is on, but this model has no fast tier', color: 'neutral', icon: 'i-lucide-zap' })
  })
}

// --- access and mode

const scopeItems = computed(() => [
  SCOPES.map(s => ({
    label: s.label,
    description: s.description,
    icon: s.icon,
    type: 'checkbox' as const,
    checked: s.value === props.session.scope.value,
    color: s.value === 'yolo' ? 'warning' as const : undefined,
    onSelect: () => void run('change access', () => props.session.setScope(s.value)),
  })),
  // omp's /forget-approvals: every grant Ask and remember recorded, in every project (W11.3).
  ...(props.session.scope.value === 'always-ask-cached'
    ? [[{ label: 'Forget remembered approvals', description: 'Files and folders allowed with Remember…, in every project', icon: 'i-lucide-eraser', onSelect: () => void run('forget approvals', () => props.session.prompt('/forget-approvals')) }]]
    : []),
])

// --- computer use (plans/W36-computer-use.md §3.1): this session only, as omp's `/computer`.

const hasComputer = computed(() => props.session.commands.value.some(c => c.name === 'computer'))
async function toggleComputer() {
  const on = !props.session.computer.value
  await run('switch computer use', () => props.session.setComputer(on))
  if (!on) return
  // On with a permission missing: say which, and where it is granted.
  const p = await host.computerPermissions().catch(() => undefined)
  const missing = p?.platform === 'macos' ? [p.screen ? '' : 'Screen Recording', p.accessibility ? '' : 'Accessibility'].filter(Boolean) : []
  if (!missing.length) return
  toast.add({
    title: `ompi doesn't have ${missing.join(' or ')}`,
    description: 'omp can\'t fully see or work your windows until macOS allows ompi.',
    color: 'warning',
    icon: 'i-lucide-mouse-pointer-2',
    actions: [{ label: 'Open Settings', onClick: () => {
      ui.settingsSection.value = 'computer'
      tabs.open({ kind: 'settings' })
    } }],
  })
}

const mode = computed(() => props.session.currentMode.value)
// omp's mode on top of the chosen one: Prewalk, a goal, a loop (plans/W43-modes.md §3.1).
const busyMode = computed(() => modeLabel({ prewalk: !!props.session.modes.value.prewalk, goal: props.session.goal.value, loop: props.session.loop.value }))
const modeItems = computed(() => [
  modes.all.value.map(m => ({
    label: m.name,
    icon: m.icon,
    description: m.plan ? 'Plans first; edits wait for your approval' : m.creator ? 'Makes plugins for your harness; you turn them on' : m.instructions ? m.instructions.split('\n')[0]!.slice(0, 60) : m.id === 'build' ? 'Works directly' : undefined,
    type: 'checkbox' as const,
    checked: m.id === mode.value.id,
    disabled: (m.plan && !props.session.caps.value.plan) || (!!m.instructions && !props.session.caps.value.modes) || (!!m.creator && !props.session.caps.value.creator),
    onSelect: () => void run('switch mode', () => props.session.setMode(m)),
  })),
  // omp refuses a goal while planning, and one goal at a time; a loop and a goal don't mix.
  [
    { label: 'Goal…', icon: 'i-lucide-target', description: props.session.planning.value ? 'Not while planning' : 'Works towards an objective until it is done', disabled: props.session.planning.value || !!props.session.goal.value || !!props.session.loop.value, onSelect: () => emit('form', 'goal') },
    { label: 'Loop…', icon: 'i-lucide-repeat', description: 'Sends a prompt again after each turn', disabled: !!props.session.goal.value || !!props.session.loop.value, onSelect: () => emit('form', 'loop') },
  ],
  [{ label: 'New mode…', icon: 'i-lucide-plus', onSelect: () => tabs.open({ kind: 'settings' }) }],
])

// --- the Advisor (plans/W43-modes.md §3.4): this session only, as omp's `/advisor`.

const advisor = computed(() => props.session.modes.value.advisor)
const advisorLook = computed(() => (advisor.value ? advisorState(advisor.value.advisors) : undefined))
const advisorTip = computed(() => {
  const a = advisor.value
  if (!a) return 'The Advisor is off. Click to have a second model review each turn in this session.'
  const why = advisorLook.value === 'error' ? ' It has a problem: no model, or it failed.' : advisorLook.value === 'quota' ? ' Its usage limit is reached.' : ''
  return `The Advisor is on${a.modelName ? ` (${a.modelName})` : ''}: it reviews each turn and adds notes.${why} Click to turn it off.`
})
async function toggleAdvisor() {
  const on = !advisor.value
  await run('switch the Advisor', () => props.session.setAdvisor(on))
}
// On without a model for its role: say so, and where one is set.
watch(advisorLook, (look) => {
  if (look !== 'error' || !advisor.value?.advisors.some(a => a.status === 'no_model')) return
  toast.add({
    title: 'The Advisor has no model',
    description: 'Pick one for the advisor role in Settings › Models.',
    color: 'warning',
    icon: 'i-lucide-eye',
    actions: [{ label: 'Open Settings', onClick: () => {
      ui.settingsSection.value = 'models'
      tabs.open({ kind: 'settings' })
    } }],
  })
})

// --- Prewalk (§3.5): plan on this model, hand off at the first edit to omp's `prewalk.into`.

const prewalk = computed(() => props.session.modes.value.prewalk)
const togglePrewalk = () => run('change Prewalk', () => props.session.setPrewalk(prewalk.value ? 'off' : ''))
</script>

<template>
  <div class="row">
    <UTooltip text="Attach files (or drop them here)">
      <button
        type="button"
        class="pick icon"
        aria-label="Attach files"
        @click="emit('attach')"
      >
        <UIcon name="i-lucide-paperclip" />
      </button>
    </UTooltip>

    <UDropdownMenu
      :items="modeItems"
      :disabled="session.streaming.value"
      :content="{ align: 'start', side: 'top' }"
    >
      <UTooltip
        text="Mode"
        :kbds="kbds('plan')"
      >
        <button
          type="button"
          class="pick"
          :class="busyMode ? (busyMode.warn ? 'text-warning' : 'text-primary') : { 'text-info': mode.plan }"
          :disabled="session.streaming.value"
        >
          <UIcon
            v-if="busyMode"
            :name="busyMode.icon"
          />
          <span>{{ busyMode?.name ?? mode.name }}</span>
          <UIcon
            name="i-lucide-chevron-down"
            class="chevron"
          />
        </button>
      </UTooltip>
    </UDropdownMenu>

    <UPopover
      v-model:open="modelsOpen"
      :content="{ align: 'start', side: 'top', sideOffset: 8 }"
      :disabled="session.handle.value === undefined"
    >
      <UTooltip
        :text="model ? `${model.name || model.id}${thinking && thinking !== 'off' ? ` · thinking ${thinking}` : ''}` : 'Model and thinking'"
        :kbds="kbds('model')"
      >
        <button
          type="button"
          class="pick model"
          :disabled="session.handle.value === undefined"
        >
          <UChatShimmer
            v-if="lively && session.streaming.value"
            :text="model ? model.name || model.id : 'Model'"
            class="truncate"
          />
          <span
            v-else
            class="truncate"
            :class="endingNow && `ended-${endingNow}`"
          >{{ model ? model.name || model.id : 'Model' }}</span>
          <span
            v-if="thinking && thinking !== 'off'"
            class="thinking text-muted"
          >· {{ thinking }}</span>
          <span
            v-if="prewalk"
            class="truncate text-primary"
            title="Prewalk: hands off to this model at the first edit"
          >→ {{ prewalk.name }}</span>
          <UIcon
            v-if="fast"
            name="i-lucide-zap"
            class="text-primary"
          />
          <UIcon
            name="i-lucide-chevron-down"
            class="chevron"
          />
        </button>
      </UTooltip>
      <template #content>
        <div class="flex w-[min(500px,calc(100vw-2rem))] flex-col">
          <div class="flex h-80 min-h-0">
            <ModelProviders
              v-model:provider="provider"
              :providers="providers"
              :total="all.length || (picker?.total ?? 0)"
            />
            <UCommandPalette
              v-model:search-term="search"
              :groups="groups"
              :loading="loading"
              :virtualize="{ estimateSize: 52 }"
              :placeholder="provider ? `Search ${provider} models` : 'Search models'"
              :fuse="{ resultLimit: 400, fuseOptions: { keys: ['label', 'suffix'] } }"
              class="h-full min-w-0 flex-1"
              @update:open="modelsOpen = $event"
            />
          </div>
          <div class="border-t border-default pt-2">
            <ThinkingSlider
              v-if="levels.length"
              :levels="levels"
              :level="thinking"
              @change="l => run('change thinking', () => session.setThinking(l))"
            />
            <div class="flex items-center justify-between gap-2 px-3.5 pb-2.5 text-xs text-muted">
              <span v-if="provider"><span class="num">{{ providers.find(p => p.id === provider)?.count ?? 0 }}</span> from {{ provider }}. Applies to this session.</span>
              <span v-else><span class="num">{{ picker?.total ?? 0 }}</span> models, ranked by omp. Applies to this session.</span>
              <USwitch
                :model-value="fast"
                label="Fast"
                size="xs"
                :title="fast && !session.state.value?.fastModeActive ? 'This model has no fast tier' : 'Priority service tier, where the provider offers one'"
                @update:model-value="toggleFast"
              />
            </div>
            <div
              v-if="session.caps.value.prewalk"
              class="flex items-center justify-between gap-2 border-t border-default px-3.5 py-2 text-xs text-muted"
            >
              <span>{{ prewalk ? `Plans here, then hands off to ${prewalk.name} at the first edit.` : 'Plan here, then hand off to a cheaper model at the first edit.' }}</span>
              <USwitch
                :model-value="!!prewalk"
                label="Prewalk"
                size="xs"
                title="omp's Prewalk: the model it hands off to is the smol role's unless Settings say otherwise"
                @update:model-value="togglePrewalk"
              />
            </div>
          </div>
        </div>
      </template>
    </UPopover>

    <span class="flex-1" />
    <UBadge
      v-for="(t, k) in session.statusChips.value"
      :key="k"
      :label="t"
      size="sm"
      variant="subtle"
      color="neutral"
      :title="t"
      class="chip max-w-40 truncate"
    />

    <UTooltip
      v-if="hasComputer"
      :text="session.computer.value ? 'Computer use is on: omp can see and work your windows. Click to turn it off for this session.' : 'Computer use is off. Click to let omp see and work your windows in this session.'"
    >
      <button
        type="button"
        class="pick"
        :class="{ 'text-primary': session.computer.value }"
        :aria-pressed="!!session.computer.value"
        aria-label="Computer use"
        :disabled="session.handle.value === undefined"
        @click="toggleComputer"
      >
        <UIcon name="i-lucide-mouse-pointer-2" />
        <span v-if="session.computer.value">Computer</span>
      </button>
    </UTooltip>

    <!-- The Advisor (plans/W43-modes.md §3.4): its look says how it is; its notes are in the conversation. -->
    <UTooltip
      v-if="session.caps.value.advisor"
      :text="advisorTip"
    >
      <button
        type="button"
        class="pick"
        :class="advisorLook === 'error' ? 'text-error' : advisorLook === 'quota' ? 'text-warning' : advisor ? 'text-primary' : ''"
        :aria-pressed="!!advisor"
        aria-label="Advisor"
        :disabled="session.handle.value === undefined"
        @click="toggleAdvisor"
      >
        <UIcon :name="advisor ? 'i-lucide-eye' : 'i-lucide-eye-off'" />
        <span v-if="advisor">Advisor</span>
      </button>
    </UTooltip>

    <!-- The session's terminal (plans/W41-terminal.md); what runs in it shows on the live line. -->
    <UTooltip :text="`Terminal in this session's folder (${kbds('terminal').map(getKbdKey).join('')})`">
      <button
        type="button"
        class="pick"
        aria-label="Terminal"
        @click="openView('terminal')"
      >
        <UIcon name="i-lucide-square-terminal" />
      </button>
    </UTooltip>

    <UDropdownMenu
      :items="scopeItems"
      :content="{ align: 'end', side: 'top' }"
    >
      <UTooltip :text="session.planning.value && session.scope.value === 'yolo' ? 'While planning, commands ask first even on Full access.' : `What omp may do without asking: ${scope.description.toLowerCase()}`">
        <button
          type="button"
          class="pick"
          :class="{ 'text-warning': session.scope.value === 'yolo' }"
        >
          <UIcon :name="scope.icon" />
          <span>{{ scope.label }}</span>
        </button>
      </UTooltip>
    </UDropdownMenu>
  </div>
</template>

<style scoped>
.row { display: flex; align-items: center; gap: 3px; min-width: 0; color: var(--ui-text-toned); font-size: 13px; }
.pick { display: flex; align-items: center; gap: 5px; height: 32px; padding: 0 8px; border-radius: 8px; white-space: nowrap; transition: background-color .15s ease-out, color .15s ease-out; }
.pick.icon { justify-content: center; width: 32px; padding: 0; border-radius: 50%; background: var(--ui-bg-muted); }
.pick.model { font-weight: 500; }
.thinking { font-weight: 400; }
.chevron { opacity: .65; }
/* A run's ending, once, in small (plans/W59 §3.3): a lift, the error colour, a dip. */
.ended-finished { animation: ended-lift .6s var(--ease-out); }
.ended-failed { animation: ended-fail 1.5s ease-out; }
.ended-stopped { animation: ended-dip 1s ease-out; }
@keyframes ended-lift { 40% { color: var(--ui-text-highlighted); transform: translateY(-2px); } }
@keyframes ended-fail { 15%, 50% { color: var(--ui-error); } }
@keyframes ended-dip { 10% { opacity: .3; } }
.ended-finished, .ended-failed, .ended-stopped { display: inline-block; }
@media (prefers-reduced-motion: reduce) { .ended-finished, .ended-stopped { animation: none; } }
/* When the row is short of room, extension chips give way first, then the model name; the mode,
   access and send controls keep their size (UI-POLISH F4). */
.row > * { flex-shrink: 0; }
.row > .chip { flex-shrink: 1000; min-width: 28px; }
.row > .model { flex-shrink: 1; min-width: 72px; }
.row > .flex-1 { flex-shrink: 1; }
@container (width < 560px) {
  .row { gap: 1px; }
  .pick { padding-inline: 5px; }
  .thinking { display: none; }
}
@container (width < 460px) {
  .row { flex-wrap: wrap; }
  .row > .model { flex: 1 1 72px; max-width: max-content; }
  .row > .flex-1 { flex: none; margin-inline-start: auto; }
}
.pick:enabled:hover, .pick[data-state="open"] { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
.pick:disabled { opacity: .5; }
.pick:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.pick :deep(svg), .pick > .iconify { width: 15px; height: 15px; flex: none; }
.pick > .chevron { width: 12px; height: 12px; }
.pick.icon :deep(svg), .pick.icon > .iconify { width: 16px; height: 16px; }
</style>
