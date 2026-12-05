<script setup lang="ts">
// Follows the Nuxt UI Chat template sidebar: action menu, then chats grouped under labels
// (here: workspaces), each with a hover "…" menu.
import type { DropdownMenuItem, NavigationMenuItem } from '@nuxt/ui'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import type { Workspace } from '~/composables/useWorkspaces'
import type { SessionMeta } from '~/utils/omp/types'
import LabelModal from '~/components/LabelModal.vue'
import { background } from '~/utils/background'
import { nestSessions } from '~/utils/sessions'
import type { SessionNode } from '~/utils/sessions'

const tabs = useTabs()
const ws = useWorkspaces()
const ui = useUi()
const drop = useDropRouter()
const toast = useToast()
const report = (message: string) => toast.add({ title: 'That didn\'t work', description: message, color: 'error' })

const SHOWN_PER_WORKSPACE = 8
const recheckAction = computed(() => [{ label: 'Check again', color: 'neutral' as const, variant: 'outline' as const, size: 'xs' as const, loading: ws.loading.value, onClick: () => void ws.recheck() }])
const expanded = ref<Record<string, boolean>>({})

/** Session files currently open in a tab, keyed to their tab. */
const openFiles = computed(() => {
  const out = new Map<string, string>()
  for (const t of tabs.tabs.value) {
    if (t.kind !== 'session') continue
    const f = tabs.sessionOf(t.id)?.sessionFile.value ?? t.target.file
    if (f) out.set(f, t.id)
  }
  return out
})

function open(s: SessionMeta, w: Workspace, newTab = false) {
  tabs.openSession({ cwd: s.cwd, workspaceId: w.id, file: s.file, extraDirs: w.prefs.extraDirs }, { inActiveIfEmpty: !newTab })
}

type SessionItem = NavigationMenuItem & { meta?: SessionMeta, ws?: Workspace, more?: Workspace }

/** Forks sit under the session they came from, indented by depth. */
const INDENT = ['', 'ps-5', 'ps-8', 'ps-11']

const items = computed<SessionItem[]>(() =>
  ws.workspaces.value.flatMap((w) => {
    const roots = nestSessions(w.sessions)
    const shown = expanded.value[w.id] ? roots : roots.slice(0, SHOWN_PER_WORKSPACE)
    const row = (s: SessionMeta, depth: number): SessionItem => {
      const tabId = openFiles.value.get(s.file)
      const st = tabs.liveStatus(s.file) ?? (tabId ? tabs.statusOf(tabId) : undefined)
      return {
        label: s.title ?? 'Untitled',
        slot: 'session' as const,
        meta: s,
        ws: w,
        active: !!tabId && tabId === tabs.activeId.value,
        icon: st?.streaming ? 'i-lucide-loader-circle' : depth ? 'i-lucide-git-fork' : undefined,
        ui: { linkLeadingIcon: st?.streaming ? 'animate-spin text-primary' : 'text-dimmed' },
        class: [s.title ? '' : 'text-muted', st?.needsInput ? 'font-semibold' : '', INDENT[Math.min(depth, INDENT.length - 1)]].join(' '),
        onSelect: () => open(s, w),
      }
    }
    const flatten = (n: SessionNode, depth: number): SessionItem[] => [row(n.meta, depth), ...n.children.flatMap(c => flatten(c, depth + 1))]
    const out: SessionItem[] = [
      { label: w.name, type: 'label', slot: 'workspace' as const, ws: w },
      ...shown.flatMap(n => flatten(n, 0)),
    ]
    if (roots.length > SHOWN_PER_WORKSPACE)
      out.push({
        label: expanded.value[w.id] ? 'Show fewer' : `Show ${roots.length - SHOWN_PER_WORKSPACE} more`,
        class: 'text-dimmed',
        onSelect: () => (expanded.value[w.id] = !expanded.value[w.id]),
      })
    return out
  }),
)

const overlay = useOverlay()
async function rename(s: SessionMeta) {
  const name = await overlay.create(LabelModal, { destroyOnClose: true }).open({ title: 'Rename session', initial: s.title ?? '' })
  if (!name || name === s.title) return
  try {
    await tabs.renameSession(s, name)
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t rename the session', description: String(e), color: 'error' })
  }
}

const confirmDelete = ref<SessionMeta>()
async function doDelete() {
  const s = confirmDelete.value
  confirmDelete.value = undefined
  if (!s) return
  const tabId = openFiles.value.get(s.file)
  try {
    if (tabId) await tabs.close(tabId)
    await ws.deleteSession(s.file)
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t delete the session', description: String(e), color: 'error' })
  }
}

function sessionActions(s: SessionMeta, w: Workspace): DropdownMenuItem[][] {
  return [
    [
      { label: 'Open in new tab', icon: 'i-lucide-square-plus', onSelect: () => open(s, w, true) },
      { label: 'Rename', icon: 'i-lucide-pencil', onSelect: () => void rename(s) },
      { label: 'Reveal in Finder', icon: 'i-lucide-folder-search', onSelect: () => background(() => revealItemInDir(s.file), report) },
    ],
    [{ label: 'Delete', icon: 'i-lucide-trash', color: 'error', onSelect: () => (confirmDelete.value = s) }],
  ]
}

function workspaceActions(w: Workspace): DropdownMenuItem[][] {
  return [
    [
      { label: 'New session', icon: 'i-lucide-circle-plus', onSelect: () => background(() => newSessionIn(w), report) },
      { label: 'Reveal in Finder', icon: 'i-lucide-folder-search', onSelect: () => background(() => revealItemInDir(w.path), report) },
    ],
    ...(w.added ? [[{ label: 'Remove from sidebar', icon: 'i-lucide-folder-minus', onSelect: () => background(() => ws.removeFolder(w.path), report) }]] : []),
  ]
}

function newSession() {
  const w = ws.byPath(tabs.activeSession.value?.target.cwd ?? '') ?? ws.workspaces.value[0]
  background(() => (w ? newSessionIn(w) : addWorkspaceFolder().then(x => x && newSessionIn(x))), report)
}

const root = useTemplateRef<HTMLElement>('root')
let unregister: (() => void) | undefined
onMounted(() => {
  unregister = drop.register({
    el: () => root.value,
    priority: 1,
    async onDrop(paths) {
      for (const p of paths) await ws.addFolder(p)
      toast.add({ title: paths.length === 1 ? 'Workspace added' : `${paths.length} workspaces added`, icon: 'i-lucide-folder-plus' })
    },
  })
})
onBeforeUnmount(() => unregister?.())
</script>

<template>
  <UDashboardSidebar
    id="default"
    v-model:collapsed="ui.sidebarCollapsed.value"
    :min-size="12"
    collapsible
    resizable
    :menu="{ inset: true }"
    class="border-r-0 py-4 dark:[--ui-bg-elevated:var(--ui-color-neutral-900)]"
    :ui="{ header: 'pt-6' }"
  >
    <template #header="{ collapsed }">
      <div
        v-if="!collapsed"
        data-tauri-drag-region
        class="flex flex-1 items-end gap-0.5 ps-16"
      >
        <span class="text-xl font-bold text-highlighted">ompi</span>
      </div>
      <UDashboardSidebarCollapse class="ms-auto" />
    </template>

    <template #default="{ collapsed }">
      <div
        ref="root"
        class="flex flex-col gap-4"
        :class="{ 'rounded-md ring-2 ring-primary': drop.hovered.value?.priority === 1 }"
      >
        <UNavigationMenu
          :items="[
            { label: 'New session', icon: 'i-lucide-circle-plus', kbds: ['meta', 'n'], onSelect: newSession },
            { label: 'Search', icon: 'i-lucide-search', kbds: ['meta', 'k'], onSelect: () => (ui.paletteOpen.value = true) },
            { label: 'Add workspace', icon: 'i-lucide-folder-plus', onSelect: () => background(() => addWorkspaceFolder(), report) },
          ]"
          :collapsed="collapsed"
          orientation="vertical"
        >
          <template #item-trailing="{ item }">
            <div
              v-if="item.kbds?.length"
              class="flex items-center gap-px opacity-0 transition-opacity group-hover:opacity-100"
            >
              <UKbd
                v-for="kbd in item.kbds"
                :key="kbd"
                :value="kbd"
                size="sm"
                variant="soft"
                class="bg-accented/50"
              />
            </div>
          </template>
        </UNavigationMenu>

        <template v-if="!collapsed">
          <UAlert
            v-if="ws.ompError.value"
            color="error"
            variant="subtle"
            icon="i-lucide-circle-alert"
            title="omp isn't available"
            :description="ws.ompError.value"
            :actions="recheckAction"
          />
          <UAlert
            v-else-if="ws.omp.value && !ws.omp.value.supported"
            color="warning"
            variant="subtle"
            icon="i-lucide-triangle-alert"
            :title="`omp ${ws.omp.value.version} is too old`"
            :description="`ompi needs omp ${ws.omp.value.minVersion} or later. Run \`omp update\`.`"
            :actions="recheckAction"
          />
          <div
            v-if="ws.loading.value && !ws.sessions.value.length"
            class="flex flex-col gap-2 px-2.5"
          >
            <USkeleton
              v-for="i in 6"
              :key="i"
              class="h-6 w-full"
            />
          </div>
          <p
            v-else-if="!items.length"
            class="px-2.5 text-sm text-muted"
          >
            No workspaces yet. Add a folder, or drop one here.
          </p>

          <UNavigationMenu
            :items="items"
            orientation="vertical"
            :ui="{
              link: 'overflow-hidden pr-7.5',
              linkTrailing: 'translate-x-full group-hover:translate-x-0 group-has-data-[state=open]:translate-x-0 transition-transform ms-0 absolute inset-e-px',
            }"
          >
            <template #workspace-label="{ item }">
              <span
                class="flex items-center gap-1"
                :title="(item as SessionItem).ws?.path"
              >
                <span class="truncate">{{ (item as SessionItem).label }}</span>
                <UDropdownMenu
                  :items="workspaceActions((item as SessionItem).ws!)"
                  :content="{ align: 'start' }"
                >
                  <UButton
                    icon="i-lucide-ellipsis"
                    color="neutral"
                    variant="link"
                    size="xs"
                    aria-label="Workspace actions"
                  />
                </UDropdownMenu>
              </span>
            </template>
            <template #session-trailing="{ item }">
              <UDropdownMenu
                :items="sessionActions((item as SessionItem).meta!, (item as SessionItem).ws!)"
                :content="{ align: 'end' }"
              >
                <UButton
                  as="div"
                  icon="i-lucide-ellipsis"
                  color="neutral"
                  variant="link"
                  size="sm"
                  class="rounded-[5px] hover:bg-accented/50 focus-visible:bg-accented/50 data-[state=open]:bg-accented/50"
                  aria-label="Session actions"
                  tabindex="-1"
                  @click.stop.prevent
                />
              </UDropdownMenu>
            </template>
          </UNavigationMenu>
        </template>
      </div>
    </template>

    <template #footer="{ collapsed }">
      <UButton
        :label="collapsed ? undefined : 'Settings'"
        icon="i-lucide-settings"
        color="neutral"
        variant="ghost"
        block
        :square="collapsed"
        class="justify-start"
        @click="tabs.open({ kind: 'settings' })"
      />
    </template>
  </UDashboardSidebar>

  <UModal
    :open="!!confirmDelete"
    title="Delete session"
    description="The session file and its artifacts are removed from omp's session store. This can't be undone."
    :ui="{ footer: 'flex-row-reverse justify-start' }"
    :close="false"
    @update:open="v => !v && (confirmDelete = undefined)"
  >
    <template #footer>
      <UButton
        color="error"
        label="Delete"
        @click="doDelete"
      />
      <UButton
        color="neutral"
        variant="ghost"
        label="Cancel"
        @click="confirmDelete = undefined"
      />
    </template>
  </UModal>
</template>
