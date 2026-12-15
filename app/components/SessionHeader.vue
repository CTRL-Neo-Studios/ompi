<script setup lang="ts">
// The panel's header (UI-OVERHAUL §7): sidebar toggles, `project / Title`, the branch (W57), and
// the session's tokens and cost. The project crumb lists the projects to switch to, with a
// search; the title renames on click (before the first message too, QoL1 item 2), and its
// chevron lists the project's other sessions. The transcript scrolls under it (`ProgressiveBlur`).
import type { CommandPaletteItem } from '@nuxt/ui'
import LabelModal from '~/components/LabelModal.vue'
import { background, errorText } from '~/utils/background'
import { baseName, tilde } from '~/utils/paths'
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { conversationOf, conversations, shortAgo } from '~/utils/sessions'

const props = defineProps<{ showLeft: boolean, showRight: boolean, hasDetails: boolean }>()
const tabs = useTabs()
const ws = useWorkspaces()
const ui = useUi()
const toast = useToast()
const overlay = useOverlay()
const report = useReport()()

const view = computed(() => tabs.active.value)
const session = computed(() => tabs.activeSession.value)
// Tool calls hidden in this session, over Settings (plans/W44 §3.11).
const { settings } = useSettings()
const toolsHidden = computed(() => session.value?.toolsHidden.value ?? settings.value.transcript.tools === 'hidden')
const project = computed(() => (session.value ? ws.byId(session.value.target.workspaceId) : undefined))
const create = useNewProject()
const title = computed(() => (view.value ? useTabTitle(view.value.id) : ''))
const file = computed(() => session.value?.sessionFile.value ?? (view.value?.kind === 'session' ? view.value.target.file : undefined))
const meta = computed(() => (file.value ? ws.sessionByFile(file.value) : undefined))

const projectsOpen = ref(false)
/** A conversation without a project: its crumb says so and opens what that means (W23 §3.3). */
const noProject = computed(() => !!session.value && ws.isNoProject(session.value.target.cwd))
const noteOpen = ref(false)
const projectGroups = computed(() => [
  {
    id: 'projects',
    items: ws.workspaces.value.map(w => ({
      label: w.name,
      suffix: tilde(w.path, ws.home.value),
      icon: 'i-lucide-layers',
      active: w.id === project.value?.id,
      // Switching goes to the project's latest session, or starts one if it has none.
      onSelect: () => {
        projectsOpen.value = false
        const latest = w.sessions[0]
        background(() => (latest ? tabs.openSession({ cwd: latest.cwd, workspaceId: w.id, file: latest.file }) : newSessionIn(w)), report)
      },
    })),
  },
  {
    id: 'add',
    ignoreFilter: true,
    items: [{
      label: 'New project…',
      icon: 'i-lucide-folder-plus',
      onSelect: () => {
        projectsOpen.value = false
        background(() => create(), report)
      },
    }, {
      label: 'No project',
      icon: 'i-lucide-message-square-dashed',
      onSelect: () => {
        projectsOpen.value = false
        background(newConversation, report)
      },
    }],
  },
])

const sessionsOpen = ref(false)
const sessionItems = computed<CommandPaletteItem[]>(() => {
  const w = project.value
  if (!w) return []
  return conversations(w.sessions).map(({ meta: s, label, copies, versions }) => ({
    label: label ?? 'Untitled',
    suffix: shortAgo(s.lastActivityMs),
    active: [s, ...copies, ...versions].some(c => c.file === file.value),
    onSelect: () => {
      sessionsOpen.value = false
      tabs.openSession({ cwd: s.cwd, workspaceId: w.id, file: s.file })
    },
  }))
})

// A running session renames through its own process, before its first message too (omp keeps
// the name until it writes the file); a stopped one needs its file.
const canRename = computed(() => !!meta.value || session.value?.handle.value !== undefined)
async function rename() {
  const s = session.value
  const current = s?.state.value?.sessionName ?? meta.value?.title ?? ''
  const name = await overlay.create(LabelModal, { destroyOnClose: true }).open({ title: 'Rename session', initial: current })
  if (!s || !name || name === current) return
  try {
    if (s.handle.value !== undefined) await s.rename(name)
    else if (meta.value) await tabs.renameSession(meta.value, name)
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t rename the session', description: errorText(e), color: 'error' })
  }
}

// The crumbs' right-click menus.
function projectMenu(): MenuItems {
  const w = project.value
  const path = w?.path ?? session.value?.target.cwd
  if (!path) return []
  return [
    ...(w ? [{ label: 'Open in new session', icon: 'i-lucide-plus', onSelect: () => newSessionIn(w) }, { label: 'Project settings…', icon: 'i-lucide-folders', onSelect: () => folders(w) }] : []),
    revealItem(path),
    copyItem('Copy path', path),
  ]
}
function titleMenu(): MenuItems {
  const versions = file.value && project.value ? conversationOf(project.value.sessions, file.value)?.versions.length : 0
  const meta = file.value ? ws.sessions.value.find(m => m.file === file.value) : undefined
  return [
    ...(canRename.value ? [{ label: 'Rename…', icon: 'i-lucide-pencil', onSelect: rename }] : []),
    copyItem('Copy title', title.value),
    ...(versions ? [{ label: 'Show versions', icon: 'i-lucide-list-tree', onSelect: () => openView('outline') }] : []),
    // Pin, export, share, copy (plans/W50-sessions.md §3.2).
    ...(meta ? tools.items(meta, conversationOf(ws.sessions.value, meta.file)) : []),
  ]
}
const tools = useSessionTools()
const folders = useProjectFolders()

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
    class="absolute inset-x-0 top-0 z-20 flex h-(--ui-header-height) items-center gap-1.5 px-2.5 text-sm"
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
      <UTooltip
        v-if="ui.backToSearch.value"
        text="Back to search results"
      >
        <UButton
          icon="i-lucide-arrow-left"
          aria-label="Back to search results"
          color="neutral"
          variant="ghost"
          size="sm"
          @click="ui.backToSearch.value()"
        >
          <span class="hidden md:inline">Results</span>
        </UButton>
      </UTooltip>
      <UPopover
        v-if="noProject"
        v-model:open="noteOpen"
        :content="{ align: 'start', sideOffset: 6 }"
      >
        <button
          type="button"
          class="-ms-1 rounded-md px-1.5 py-0.5 text-muted hover:bg-elevated hover:text-highlighted"
          :class="{ 'bg-elevated text-highlighted': noteOpen }"
          :title="session.target.cwd"
        >
          No project
        </button>
        <template #content>
          <NoProjectNote
            :session="session"
            class="w-96 p-3"
            @done="noteOpen = false"
          />
        </template>
      </UPopover>
      <UPopover
        v-else-if="!session.atStart.value"
        v-model:open="projectsOpen"
        :content="{ align: 'start', sideOffset: 6 }"
      >
        <button
          v-menu="projectMenu"
          type="button"
          class="-ms-1 rounded-md px-1.5 py-0.5 whitespace-nowrap text-muted hover:bg-elevated hover:text-highlighted"
          :class="{ 'bg-elevated text-highlighted': projectsOpen }"
          :title="session.target.cwd"
        >
          {{ project?.name ?? baseName(session.target.cwd) }}
        </button>
        <template #content>
          <UCommandPalette
            :groups="projectGroups"
            placeholder="Search projects"
            :close="false"
            class="max-h-72 w-96"
          />
        </template>
      </UPopover>
      <span
        v-if="noProject || !session.atStart.value"
        class="text-muted"
        aria-hidden="true"
      >/</span>

      <div
        v-menu="titleMenu"
        class="title-group"
        :class="{ open: sessionsOpen }"
      >
        <button
          type="button"
          class="name"
          :class="{ 'text-muted': !meta?.title && !session.state.value?.sessionName }"
          :title="session.openAgent.value ? 'Back to the session' : canRename ? 'Rename' : undefined"
          :disabled="!canRename && !session.openAgent.value"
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
    <HeaderBranch
      v-if="session && !session.atStart.value"
      :key="view?.id"
      :session="session"
    />
    <UTooltip
      v-if="session"
      :text="toolsHidden ? 'Tool calls hidden in this session: only what omp writes shows. Click to show them.' : 'Hide tool calls in this session: only what omp writes'"
    >
      <UButton
        :icon="toolsHidden ? 'i-lucide-wrench' : 'i-lucide-text'"
        color="neutral"
        variant="ghost"
        size="sm"
        class="text-muted"
        :aria-pressed="toolsHidden"
        aria-label="Hide tool calls"
        @click="session.toolsHidden.value = !toolsHidden"
      />
    </UTooltip>
    <UTooltip
      v-if="session && readout"
      text="Tokens in context · cost so far. Opens the session's details."
    >
      <button
        type="button"
        class="num rounded-md px-1.5 py-0.5 text-[13px] whitespace-nowrap text-dimmed hover:bg-elevated hover:text-highlighted"
        @click="openView('overview')"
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
        :aria-expanded="props.showRight"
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
