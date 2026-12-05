<script setup lang="ts">
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { background } from '~/utils/background'

const tabs = useTabs()
const ws = useWorkspaces()
const ui = useUi()
const { groups } = useActions()
useSettings()
useNotifier()

// A missing or outdated omp is re-checked whenever the window comes back to the front, so
// installing or updating it in a terminal is picked up without a restart.
useEventListener(window, 'focus', () => {
  if (ws.ompError.value || (ws.omp.value && !ws.omp.value.supported)) void ws.recheck()
})

/** Tabs whose pane has been mounted. Restored tabs mount lazily, when first shown. */
const visited = reactive(new Set<string>())
watch(
  () => [tabs.activeId.value, tabs.tabs.value] as const,
  ([active, list]) => {
    if (active) visited.add(active)
    const open = new Set(list.map(t => t.id))
    for (const id of visited) if (!open.has(id)) visited.delete(id)
  },
  { immediate: true },
)

// App-level shortcuts are all modifier chords, so they must also fire while the composer has focus.
// A failing handler shows a toast instead of an unhandled rejection.
const toast = useToast()
const report = (message: string) => toast.add({ title: 'That didn\'t work', description: message, color: 'error' })
const always = (handler: () => unknown) => ({ handler: () => background(handler, report), usingInput: true })

defineShortcuts({
  'meta_k': always(() => (ui.paletteOpen.value = !ui.paletteOpen.value)),
  'meta_t': always(() => tabs.open({ kind: 'empty' })),
  'meta_w': always(() => tabs.activeId.value && tabs.close(tabs.activeId.value)),
  'meta_shift_t': always(() => tabs.reopenClosed()),
  'ctrl_tab': always(() => tabs.cycle(1)),
  'ctrl_shift_tab': always(() => tabs.cycle(-1)),
  'meta_b': always(() => (ui.sidebarCollapsed.value = !ui.sidebarCollapsed.value)),
  'meta_\\': always(() => (ui.sidePanelOpen.value = !ui.sidePanelOpen.value)),
  'meta_,': always(() => tabs.open({ kind: 'settings' })),
  'meta_n': always(() => {
    const w = ws.workspaces.value[0]
    if (w) return newSessionIn(w)
    ui.paletteOpen.value = true
  }),
  ...Object.fromEntries(
    Array.from({ length: 9 }, (_, i) => [
      `meta_${i + 1}`,
      always(() => {
        const t = i === 8 ? tabs.tabs.value.at(-1) : tabs.tabs.value[i]
        if (t) tabs.activate(t.id)
      }),
    ]),
  ),
})

// Folders dropped anywhere outside a session composer become workspaces.
// Session tabs register their own drop zone and claim drops over the composer first.
let unlisten: (() => void) | undefined
onMounted(async () => {
  unlisten = await getCurrentWebview().onDragDropEvent(e => useDropRouter().dispatch(e.payload))
})
onBeforeUnmount(() => unlisten?.())
</script>

<template>
  <UApp
    :toaster="{ position: 'top-right' }"
    :tooltip="{ delayDuration: 200 }"
  >
    <UDashboardGroup
      unit="rem"
      storage="local"
      storage-key="ompi"
    >
      <AppSidebar />
      <div class="m-4 flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg bg-default ring ring-default transition-colors duration-200 ease-out lg:ml-0">
        <TabStrip />
        <div class="relative min-h-0 flex-1">
          <!-- One pane per tab, mounted on first visit and hidden (not unmounted) when inactive,
               so switching tabs keeps scroll and drafts. Closing a tab unmounts its pane. -->
          <template
            v-for="t in tabs.tabs.value"
            :key="`${t.kind}:${t.id}`"
          >
            <div
              v-if="visited.has(t.id)"
              v-show="t.id === tabs.activeId.value"
              class="absolute inset-0 flex"
            >
              <component
                :is="TAB_KINDS[t.kind].component"
                :tab="t"
              />
            </div>
          </template>
        </div>
      </div>
      <UDashboardSearch
        v-model:open="ui.paletteOpen.value"
        :groups="groups"
        :color-mode="true"
        placeholder="Search actions, sessions, commands…"
        shortcut=""
      />
    </UDashboardGroup>
  </UApp>
</template>
