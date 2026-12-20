<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { kbds } from '~/utils/shortcuts'
import { advisorState, modeLabel } from '~/utils/omp/modes'
import { ENDING_MS } from '~/utils/composer-life'

const props = defineProps<{ session: Session, laterMenu?: DropdownMenuItem[][] }>()
const emit = defineEmits<{ attach: [], form: ['goal' | 'loop'] }>()
const toast = useToast()
const modes = useModes()
const tabs = useTabs()
const ui = useUi()

const model = computed(() => props.session.state.value?.model)
const levels = shallowRef<string[]>([])
watch(
  [() => props.session.handle.value, () => model.value?.provider, () => model.value?.id],
  async ([handle], _, cleanup) => {
    levels.value = []
    if (handle === undefined) return
    let stale = false
    cleanup(() => {
      stale = true
    })
    const supported = await props.session.thinkingLevels().catch(() => [])
    if (!stale) levels.value = supported
  },
  { immediate: true },
)
// The living composer reaches the model's name (plans/W59 §3.3): it shimmers while the model
// works, and takes the run's ending once, in small.
const { settings } = useSettings()
const lively = computed(() => settings.value.composer.living && settings.value.appearance.layout !== 'minimal')
const digitized = computed(() => settings.value.appearance.layout === 'digitization')
const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
const ending = useEnding(props.session)
const endingNow = ref<string>()
let endingTimer: ReturnType<typeof setTimeout> | undefined
watch([ending, () => props.session.streaming.value], ([e, running]) => {
  clearTimeout(endingTimer)
  endingNow.value = undefined
  if (!e || running || !lively.value || reduced.value) return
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
const contextRequest = useState('omp-context-request', () => false)
function openContext() {
  modelsOpen.value = false
  contextRequest.value = true
  openSettings('omp')
}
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
    actions: [{ label: 'Open Settings', onClick: () => openSettings('computer') }],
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
  [{ label: 'New mode…', icon: 'i-lucide-plus', onSelect: () => openSettings('modes') }],
])

// --- the Advisor (plans/W43-modes.md §3.4): this session only, as omp's `/advisor`.

const advisor = computed(() => props.session.modes.value.advisor)
const advisorLook = computed(() => (advisor.value ? advisorState(advisor.value.advisors) : undefined))
const advisorColor = computed(() => advisorLook.value === 'error' ? 'error' : advisorLook.value === 'quota' ? 'warning' : advisor.value ? 'primary' : 'neutral')
const advisorTip = computed(() => {
  if (advisorLook.value === 'error') return 'No model set or the review failed.'
  if (advisorLook.value === 'quota') return 'Usage limit reached.'
  return `${advisor.value?.modelName || 'A second model'} reviews each turn and adds notes.`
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
    actions: [{ label: 'Open Settings', onClick: () => openSettings('models') }],
  })
})

// --- Prewalk (§3.5): plan on this model, hand off at the first edit to omp's `prewalk.into`.

const prewalk = computed(() => props.session.modes.value.prewalk)
const togglePrewalk = () => run('change Prewalk', () => props.session.setPrewalk(prewalk.value ? 'off' : ''))

// Don't take focus back from the time picker or the terminal.
function closeOptions(e: Event) {
  if (document.activeElement?.matches('input, textarea')) e.preventDefault()
}

const options = computed<DropdownMenuItem[][]>(() => {
  const s = props.session
  const disabled = s.handle.value === undefined
  const tools: DropdownMenuItem[] = []
  if (s.caps.value.advisor) tools.push({
    label: 'Advisor', icon: 'i-lucide-eye', description: advisorTip.value, color: advisorColor.value,
    type: 'checkbox', checked: !!advisor.value, disabled, onSelect: toggleAdvisor,
  })
  if (s.caps.value.prewalk) tools.push({
    label: 'Prewalk', icon: 'i-lucide-route',
    description: `Plan here, then hand off to ${prewalk.value?.name || 'the configured model'} at the first edit.`,
    type: 'checkbox', checked: !!prewalk.value, disabled, onSelect: togglePrewalk,
  })
  if (hasComputer.value) tools.push({
    label: 'Computer use', icon: 'i-lucide-mouse-pointer-2', description: 'Let omp see and control your windows in this session.',
    type: 'checkbox', checked: !!s.computer.value, disabled, onSelect: toggleComputer,
  })

  const actions: DropdownMenuItem[] = []
  if (props.laterMenu) actions.push({ label: 'Send later', icon: 'i-lucide-clock', children: props.laterMenu })
  actions.push({ label: 'Terminal', icon: 'i-lucide-square-terminal', kbds: kbds('terminal'), onSelect: () => openView('terminal') })
  const groups = [actions]
  if (tools.length) groups.push(tools)
  const statuses = Object.values(s.statusChips.value)
  if (statuses.length) groups.push([{ type: 'label', label: 'Extensions' }, ...statuses.map(label => ({ type: 'label' as const, label }))])
  return groups
})
</script>

<template>
  <div
    class="row"
    :class="{ 'standard-access': scope.value === 'write' }"
  >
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
        :text="`Mode: ${busyMode?.name ?? mode.name}`"
        :kbds="kbds('plan')"
      >
        <button
          type="button"
          class="pick mode"
          :aria-label="`Mode: ${busyMode?.name ?? mode.name}`"
          :class="busyMode ? (busyMode.warn ? 'text-warning' : 'text-primary') : { 'text-info': mode.plan }"
          :disabled="session.streaming.value"
        >
          <UIcon
            :name="busyMode?.icon ?? mode.icon"
            :class="{ 'mode-icon': !busyMode }"
          />
          <span class="mode-name truncate">{{ busyMode?.name ?? mode.name }}</span>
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
          :class="digitized && endingNow"
          :disabled="session.handle.value === undefined"
        >
          <span
            v-if="model"
            :key="`${model.provider}/${model.id}`"
            class="model-surface"
            aria-hidden="true"
          />
          <UChatShimmer
            v-if="lively && session.streaming.value && !digitized && !reduced"
            :text="model ? model.name || model.id : 'Model'"
            class="truncate"
          />
          <span
            v-else
            class="truncate"
            :class="endingNow && !digitized && `ended-${endingNow}`"
          >{{ model ? model.name || model.id : 'Model' }}</span>
          <span
            v-if="thinking && thinking !== 'off'"
            class="thinking text-muted"
          >· {{ thinking }}</span>
          <span
            v-if="prewalk"
            class="handoff truncate text-primary"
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
        <ModelPicker
          v-slot="{ total }"
          :session="session"
          @close="modelsOpen = false"
        >
          <div class="shrink-0 border-t border-default pt-2">
            <ThinkingSlider
              v-if="levels.length"
              :levels="levels"
              :level="thinking"
              @change="l => run('change thinking', () => session.setThinking(l))"
            />
            <div class="flex items-center justify-between gap-2 px-3.5 pb-2.5 text-xs text-muted">
              <span><span
                v-if="total != null"
                class="num"
              >{{ total }} {{ total === 1 ? 'model' : 'models' }} · </span>This session only</span>
              <USwitch
                :model-value="fast"
                label="Fast"
                size="xs"
                :title="fast && !session.state.value?.fastModeActive ? 'This model has no fast tier' : 'Priority service tier, where the provider offers one'"
                @update:model-value="toggleFast"
              />
            </div>
          </div>
          <div class="shrink-0 border-t border-default px-2 py-1">
            <UButton
              label="Extended context…"
              size="xs"
              variant="ghost"
              color="neutral"
              trailing-icon="i-lucide-arrow-up-right"
              @click="openContext"
            />
            <span class="text-xs text-muted">omp default</span>
          </div>
        </ModelPicker>
      </template>
    </UPopover>

    <UTooltip
      v-if="session.computer.value"
      text="Computer use is on. Turn off access to your windows for this session."
    >
      <button
        type="button"
        class="pick text-primary"
        aria-label="Computer use"
        aria-pressed="true"
        :disabled="session.handle.value === undefined"
        @click="toggleComputer"
      >
        <UIcon name="i-lucide-mouse-pointer-2" />
        <span class="optional-label">Computer</span>
      </button>
    </UTooltip>

    <UDropdownMenu
      :items="options"
      :content="{ align: 'end', side: 'top', sideOffset: 8, onCloseAutoFocus: closeOptions }"
      :ui="{ content: 'w-72 max-w-[calc(100vw-2rem)]', itemDescription: 'whitespace-normal', label: 'whitespace-normal wrap-anywhere' }"
    >
      <UTooltip :text="advisor ? `Composer options · Advisor: ${advisorTip}` : 'Composer options'">
        <button
          type="button"
          class="pick"
          :aria-label="advisor ? `Composer options · Advisor on: ${advisorTip}` : 'Composer options'"
        >
          <UIcon
            v-if="advisor"
            name="i-lucide-eye"
            :class="advisorColor === 'error' ? 'text-error' : advisorColor === 'warning' ? 'text-warning' : 'text-primary'"
          />
          <UIcon name="i-lucide-sliders-horizontal" />
          <span
            v-if="!session.computer.value"
            class="optional-label"
          >Options</span>
        </button>
      </UTooltip>
    </UDropdownMenu>

    <UDropdownMenu
      :items="scopeItems"
      :content="{ align: 'end', side: 'top' }"
    >
      <UTooltip :text="session.planning.value && scope.value === 'yolo' ? 'While planning, commands ask first even on Full access.' : `${scope.label}: ${scope.description}`">
        <button
          type="button"
          class="pick"
          :aria-label="`Access: ${scope.label}`"
          :class="{ 'text-warning': scope.value === 'yolo' }"
        >
          <UIcon :name="scope.icon" />
          <span :class="{ 'default-access': scope.value === 'write' }">{{ scope.label }}</span>
        </button>
      </UTooltip>
    </UDropdownMenu>
  </div>
</template>

<style scoped>
.row { display: flex; align-items: center; gap: 3px; min-width: 0; color: var(--ui-text-toned); font-size: 13px; }
.pick { display: flex; align-items: center; gap: 5px; height: 32px; padding: 0 8px; border-radius: 8px; white-space: nowrap; transition: background-color .15s ease-out, color .15s ease-out; }
.pick.icon { justify-content: center; width: 32px; padding: 0; border-radius: 50%; background: var(--ui-bg-muted); }
.pick.mode { max-width: 24%; }
.mode-icon { display: none; }
.pick.model { position: relative; isolation: isolate; min-width: 0; margin-inline-end: auto; font-weight: 500; }
@media (prefers-reduced-motion: no-preference) {
  :root[data-preset="digitization"] .model-surface {
    position: absolute; inset: 0; z-index: -1; border-radius: inherit;
    background: var(--ui-primary); mask: url('/bayer-edge.svg') left center / 64px 8px repeat-y;
    opacity: 0; animation: switch-model .32s steps(6);
  }
  .model:is(.finished, .failed, .stopped)::before {
    content: ''; position: absolute; inset: 0; z-index: -1; border-radius: inherit;
    opacity: 0; background: var(--ui-primary);
    mask: url('/bayer-edge.svg') left center / 64px 8px repeat-y;
    animation: resolve-work .36s steps(6);
  }
  .model.failed::before { background: var(--ui-error); }
  .model.stopped::before {
    --n: 5;
    width: min(100%, 64px);
    mask: url('/work-scatter.svg') 0 0 / 500% 16px repeat-y;
    animation: mg-step .3s steps(5), scatter-work .3s steps(5);
  }
}
@keyframes switch-model { 30% { opacity: .24; } }
@keyframes resolve-work {
  from { clip-path: inset(0 100% 0 0); }
  55% { opacity: .3; clip-path: inset(0 0 0 0); }
}
@keyframes scatter-work { from { opacity: .4; } }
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
/* Leave non-default permissions spelled out, even in a split view. */
.row > :not(.model) { flex-shrink: 0; }
@container (width < 620px) {
  .optional-label { display: none; }
}
@container (width < 560px) {
  .row { gap: 1px; }
  .pick { padding-inline: 5px; }
  .default-access, .handoff, .chevron { display: none; }
}
@container (width < 460px) {
  .row:not(.standard-access) .mode-icon { display: inline-block; }
  .row:not(.standard-access) .mode-name, .thinking { display: none; }
}
@container (width < 390px) {
  .row { flex-wrap: wrap; justify-content: flex-end; }
  .pick.model { flex: 1 1 72px; max-width: max-content; }
}
.pick:enabled:hover, .pick[data-state="open"] { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
.pick:disabled { opacity: .5; }
.pick:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.pick :deep(svg), .pick > .iconify { width: 15px; height: 15px; flex: none; }
.pick > .chevron { width: 12px; height: 12px; }
.pick.icon :deep(svg), .pick.icon > .iconify { width: 16px; height: 16px; }
</style>
