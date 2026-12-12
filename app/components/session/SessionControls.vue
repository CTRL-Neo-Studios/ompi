<script setup lang="ts">
// The composer's row (UI-OVERHAUL §7, Island): attach, mode, model (a searchable popover with
// the thinking slider and fast mode inside, as in omp), extension status, and on the right the
// access level, always visible. Full access shows in the warning colour.
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { kbds } from '~/utils/shortcuts'

const props = defineProps<{ session: Session }>()
const { getKbdKey } = useKbd()
const emit = defineEmits<{ attach: [] }>()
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
  [{ label: 'New mode…', icon: 'i-lucide-plus', onSelect: () => tabs.open({ kind: 'settings' }) }],
])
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
          :class="{ 'text-info': mode.plan }"
          :disabled="session.streaming.value"
        >
          <span>{{ mode.name }}</span>
          <UIcon name="i-lucide-chevron-down" />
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
          <span class="truncate">{{ model ? model.name || model.id : 'Model' }}</span>
          <span
            v-if="thinking && thinking !== 'off'"
            class="text-dimmed"
          >· {{ thinking }}</span>
          <UIcon
            v-if="fast"
            name="i-lucide-zap"
            class="text-primary"
          />
          <UIcon name="i-lucide-chevron-down" />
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
.row { display: flex; align-items: center; gap: 2px; min-width: 0; color: var(--ui-text-muted); font-size: 13px; }
.pick { display: flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 6px; white-space: nowrap; transition: background-color .15s ease-out, color .15s ease-out; }
.pick.icon { padding: 3px 6px; }
/* When the row is short of room, extension chips give way first, then the model name; the mode,
   access and send controls keep their size (UI-POLISH F4). */
.row > * { flex-shrink: 0; }
.row > .chip { flex-shrink: 1000; min-width: 28px; }
.row > .model { flex-shrink: 1; min-width: 72px; }
.row > .flex-1 { flex-shrink: 1; min-width: 4px; }
.pick:enabled:hover, .pick[data-state="open"] { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
.pick:disabled { opacity: .5; }
.pick:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.pick :deep(svg), .pick > .iconify { width: 12px; height: 12px; flex: none; }
.pick.icon :deep(svg), .pick.icon > .iconify { width: 15px; height: 15px; }
</style>
