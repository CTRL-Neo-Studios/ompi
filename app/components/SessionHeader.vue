<script setup lang="ts">
// The panel's header (UI-OVERHAUL §7): sidebar toggles, `project / Title`, and the session's
// tokens and cost. The project crumb switches projects; the title renames on click, and its
// chevron lists the project's other sessions. The transcript scrolls under it (`ProgressiveBlur`).
import type { CommandPaletteItem, DropdownMenuItem } from '@nuxt/ui'
import LabelModal from '~/components/LabelModal.vue'
import { background } from '~/utils/background'
import { distinctSessions, shortAgo } from '~/utils/sessions'

const props = defineProps<{ showLeft: boolean, showRight: boolean, hasDetails: boolean }>()
const tabs = useTabs()
const ws = useWorkspaces()
const ui = useUi()
const toast = useToast()
const overlay = useOverlay()
const report = (message: string) => toast.add({ title: 'That didn\'t work', description: message, color: 'error' })

const view = computed(() => tabs.active.value)
const session = computed(() => tabs.activeSession.value)
const project = computed(() => (session.value ? ws.byPath(session.value.target.cwd) : undefined))
const title = computed(() => (view.value ? useTabTitle(view.value.id) : ''))
const file = computed(() => session.value?.sessionFile.value ?? (view.value?.kind === 'session' ? view.value.target.file : undefined))
const meta = computed(() => (file.value ? ws.sessionByFile(file.value) : undefined))

const projectItems = computed<DropdownMenuItem[][]>(() => [
  ws.workspaces.value.map(w => ({
    label: w.name,
    icon: 'i-lucide-folder',
    type: 'checkbox' as const,
    checked: w.id === project.value?.id,
    // Switching goes to the project's latest session, or starts one if it has none.
    onSelect: () => {
      const latest = w.sessions[0]
      background(() => (latest ? tabs.openSession({ cwd: latest.cwd, workspaceId: w.id, file: latest.file, extraDirs: w.prefs.extraDirs }) : newSessionIn(w)), report)
    },
  })),
  [{ label: 'Open a folder…', icon: 'i-lucide-folder-plus', onSelect: () => background(() => addWorkspaceFolder().then(w => w && newSessionIn(w)), report) }],
])

const sessionsOpen = ref(false)
const sessionItems = computed<CommandPaletteItem[]>(() => {
  const w = project.value
  if (!w) return []
  return distinctSessions(w.sessions).map(({ meta: s, label, copies }) => ({
    label: label ?? 'Untitled',
    suffix: shortAgo(s.lastActivityMs),
    active: s.file === file.value || copies.some(c => c.file === file.value),
    onSelect: () => {
      sessionsOpen.value = false
      tabs.openSession({ cwd: s.cwd, workspaceId: w.id, file: s.file, extraDirs: w.prefs.extraDirs })
    },
  }))
})

async function rename() {
  const m = meta.value
  if (!m) return
  const name = await overlay.create(LabelModal, { destroyOnClose: true }).open({ title: 'Rename session', initial: m.title ?? '' })
  if (!name || name === m.title) return
  try {
    await tabs.renameSession(m, name)
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t rename the session', description: String(e), color: 'error' })
  }
}

// Tokens in context and the session's cost so far, refreshed whenever a turn ends.
const cost = ref<number>()
watch(
  () => [session.value, session.value?.streaming.value, session.value?.items.value.length] as const,
  async ([s, streaming]) => {
    if (!s) return (cost.value = undefined)
    if (streaming || s.handle.value === undefined) return
    try {
      const stats = await s.stats()
      if (s === session.value) cost.value = stats.cost
    }
    catch {
      cost.value = undefined
    }
  },
  { immediate: true },
)
const tokens = computed(() => session.value?.state.value?.contextUsage?.tokens)
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
const readout = computed(() => {
  const parts = []
  if (tokens.value !== undefined) parts.push(compact.format(tokens.value).toLowerCase())
  if (cost.value) parts.push(`$${cost.value.toFixed(2)}`)
  return parts.join(' · ')
})
</script>

<template>
  <header
    data-tauri-drag-region
    class="absolute inset-x-0 top-0 z-20 flex h-(--ui-header-height) items-center gap-1.5 px-2.5 text-sm transition-[padding] duration-200 ease-out"
    :class="{ 'pl-[68px]': !props.showLeft }"
  >
    <!-- The transcript scrolls under the header and dissolves into a blur that grows upward. -->
    <ProgressiveBlur
      edge="top"
      class="-z-10"
      :style="{ bottom: '-28px' }"
    />
    <UTooltip
      :text="props.showLeft ? 'Hide sessions' : 'Show sessions'"
      :kbds="kbds('sidebar')"
    >
      <UButton
        icon="i-lucide-panel-left"
        color="neutral"
        variant="ghost"
        size="sm"
        class="text-muted"
        aria-label="Toggle the sessions sidebar"
        @click="ui.sidebarCollapsed.value = !ui.sidebarCollapsed.value"
      />
    </UTooltip>

    <template v-if="session">
      <UDropdownMenu
        :items="projectItems"
        :content="{ align: 'start' }"
      >
        <button
          type="button"
          class="-ms-1 rounded-md px-1.5 py-0.5 text-muted hover:bg-elevated hover:text-highlighted"
          :title="session.target.cwd"
        >
          {{ project?.name ?? session.target.cwd.split('/').at(-1) }}
        </button>
      </UDropdownMenu>
      <span
        class="text-muted"
        aria-hidden="true"
      >/</span>

      <div
        class="title-group"
        :class="{ open: sessionsOpen }"
      >
        <button
          type="button"
          class="name"
          :class="{ 'text-muted': !meta?.title && !session.state.value?.sessionName }"
          :title="session.openAgent.value ? 'Back to the session' : meta ? 'Rename' : undefined"
          :disabled="!meta && !session.openAgent.value"
          @click="session.openAgent.value ? (session.openAgent.value = undefined) : rename()"
        >
          {{ title }}
        </button>
        <UPopover
          v-model:open="sessionsOpen"
          :content="{ align: 'start', sideOffset: 6 }"
        >
          <button
            type="button"
            class="more"
            :aria-label="`Other sessions in ${project?.name ?? 'this project'}`"
          >
            <UIcon
              name="i-lucide-chevron-down"
              class="size-3.5"
            />
          </button>
          <template #content>
            <UCommandPalette
              :groups="[{ id: 'sessions', items: sessionItems }]"
              :placeholder="`Search sessions in ${project?.name ?? 'this project'}`"
              :close="false"
              class="max-h-72 w-80"
            />
          </template>
        </UPopover>
      </div>
      <!-- An agent's own conversation is open: one level under the session. -->
      <template v-if="session.openAgent.value">
        <span
          class="text-muted"
          aria-hidden="true"
        >/</span>
        <span class="sub">
          <b>{{ session.openAgent.value }}</b>
          <UTooltip text="Back to the session">
            <button
              type="button"
              aria-label="Back to the session"
              @click="session.openAgent.value = undefined"
            >
              <UIcon
                name="i-lucide-x"
                class="size-3.5"
              />
            </button>
          </UTooltip>
        </span>
      </template>
      <UBadge
        v-if="session.planning.value"
        label="Plan"
        icon="i-lucide-map"
        size="sm"
        variant="subtle"
        color="info"
      />
    </template>
    <span
      v-else
      class="font-medium text-highlighted"
    >{{ title }}</span>

    <div
      class="ms-auto"
      data-tauri-drag-region
    />
    <span
      v-if="session?.compacting.value"
      class="flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[13px] whitespace-nowrap text-info"
      role="status"
    >
      <UIcon
        name="i-lucide-shrink"
        class="size-3.5"
      />Compacting…
    </span>
    <UTooltip
      v-if="session && readout"
      text="Tokens in context · cost so far. Opens Usage."
    >
      <button
        type="button"
        class="num rounded-md px-1.5 py-0.5 text-[13px] whitespace-nowrap text-dimmed hover:bg-elevated hover:text-highlighted"
        @click="ui.usageOpen.value = true"
      >
        {{ readout }}
      </button>
    </UTooltip>
    <UTooltip
      v-if="props.hasDetails"
      :text="props.showRight ? 'Hide details' : 'Show details'"
      :kbds="kbds('details')"
    >
      <UButton
        icon="i-lucide-panel-right"
        color="neutral"
        variant="ghost"
        size="sm"
        class="text-muted"
        aria-label="Toggle the details sidebar"
        @click="ui.sidePanelOpen.value = !ui.sidePanelOpen.value"
      />
    </UTooltip>
  </header>
</template>

<style scoped>
/* Plain text at rest; on hover it becomes [Title | ⌄]. */
.title-group {
  display: flex;
  align-items: stretch;
  min-width: 0;
  margin-left: -2px;
  border-radius: 7px;
  box-shadow: 0 0 0 1px transparent;
  transition: box-shadow .15s ease-out;
}
.title-group .name {
  padding: 2px 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
  color: var(--ui-text-highlighted);
  border-radius: 7px 0 0 7px;
}
.title-group .more {
  display: grid;
  place-items: center;
  padding: 2px 5px;
  border-left: 1px solid transparent;
  border-radius: 0 7px 7px 0;
  color: var(--ui-text-muted);
  opacity: 0;
  transition: opacity .15s ease-out;
}
.title-group:is(:hover, :focus-within, .open) { box-shadow: 0 0 0 1px var(--ui-border); }
.title-group:is(:hover, :focus-within, .open) .more { opacity: 1; border-left-color: var(--ui-border); }
.title-group .name:enabled:hover, .title-group .more:hover, .title-group.open .more { background: var(--ui-bg-elevated); }
.sub { display: flex; align-items: center; gap: 4px; min-width: 0; animation: sub-in .16s var(--ease-out); }
.sub b { overflow: hidden; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; color: var(--ui-text-highlighted); }
.sub button { display: grid; place-items: center; padding: 3px; border-radius: 5px; color: var(--ui-text-muted); }
.sub button:hover { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
@keyframes sub-in { from { opacity: 0; transform: translateX(-3px); } }
@media (prefers-reduced-motion: reduce) { .sub { animation: none; } }
</style>
