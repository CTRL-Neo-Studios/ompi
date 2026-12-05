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

// Without a tab strip (UI-OVERHAUL D1) the tab chords act on views: ⌘T opens the new-session
// view, ⌘W closes the current view, ⌘1–9 and Ctrl-Tab go back through recent views.
// ⌘1 is the view before this one, ⌘2 the one before that, and so on.
const recentView = (i: number) => always(() => {
  const t = tabs.recent.value[i + 1]
  if (t) tabs.activate(t.id)
})
// The chords come from the shortcut table (utils/shortcuts), which Settings lists.
defineShortcuts({
  ...chordMap('App', {
    palette: always(() => (ui.paletteOpen.value = !ui.paletteOpen.value)),
    newView: always(() => tabs.open({ kind: 'empty' })),
    closeView: always(() => tabs.activeId.value && tabs.close(tabs.activeId.value)),
    reopenView: always(() => tabs.reopenClosed()),
    nextView: always(() => tabs.cycle(1)),
    prevView: always(() => tabs.cycle(-1)),
    sidebar: always(() => (ui.sidebarCollapsed.value = !ui.sidebarCollapsed.value)),
    details: always(() => hasDetails.value && (ui.sidePanelOpen.value = !ui.sidePanelOpen.value)),
    settings: always(() => tabs.open({ kind: 'settings' })),
    newSession: always(() => {
      const w = ws.byPath(tabs.activeSession.value?.target.cwd ?? '') ?? ws.workspaces.value[0]
      if (w) return newSessionIn(w)
      tabs.open({ kind: 'empty' })
    }),
    recentView: recentView(0),
  }),
  ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`meta_${i + 2}`, recentView(i + 1)])),
})

// Sidebars: as the user set them, but a window under 1000 px shows only one of them (the right
// one while it is open) and under 720 px never the left. With both hidden the panel is one
// borderless sheet. The right one opens at any width: its buttons must always do something.
const wideForRight = useMediaQuery('(min-width: 1000px)')
const wideForLeft = useMediaQuery('(min-width: 720px)')
// Only a session has details to show: on Settings and the new-session view the right sidebar
// is closed and its toggle is gone, whatever the user's setting, which applies again on return.
const hasDetails = computed(() => tabs.active.value?.kind === 'session')
const showRight = computed(() => hasDetails.value && ui.sidePanelOpen.value)
// Under 1000 px there is room for one sidebar: the right one, while it is open.
const showLeft = computed(() => !ui.sidebarCollapsed.value && wideForLeft.value && (wideForRight.value || !showRight.value))

/** Session views whose side panel has been shown, so it keeps its state across switches. */
const sideVisited = reactive(new Set<string>())
watch(
  () => [tabs.activeId.value, showRight.value, tabs.tabs.value] as const,
  ([active, show, list]) => {
    if (active && show && tabs.sessionOf(active)) sideVisited.add(active)
    const open = new Set(list.map(t => t.id))
    for (const id of sideVisited) if (!open.has(id)) sideVisited.delete(id)
  },
  { immediate: true },
)

function reveal(entryId: string) {
  void nextTick(() => document.getElementById(`entry-${entryId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
}

// The field draws under the panel's content while the Default preset is on.
const panel = useTemplateRef<HTMLElement>('panel')
const fieldCanvas = useTemplateRef<HTMLCanvasElement>('field')
let stopField: (() => void) | undefined
onMounted(() => {
  if (panel.value && fieldCanvas.value) stopField = useField().mount(fieldCanvas.value, panel.value)
})
onBeforeUnmount(() => stopField?.())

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
      <div
        class="shell"
        :class="{ 'no-left': !showLeft, 'no-right': !showRight }"
      >
        <AppSidebar
          class="side"
          :inert="!showLeft"
        />

        <main
          ref="panel"
          class="panel"
          :class="{ bare: !showLeft && !showRight }"
        >
          <!-- The field (UI-OVERHAUL §5): under the panel's content, Default preset only. -->
          <canvas
            ref="field"
            class="field-under"
            aria-hidden="true"
          />
          <SessionHeader
            :show-left="showLeft"
            :show-right="showRight"
            :has-details="hasDetails"
          />
          <div class="relative z-[1] min-h-0 flex-1">
            <!-- One pane per recent view, mounted on first visit and hidden (not unmounted) when
                 inactive, so switching keeps scroll and drafts. Dropping a view unmounts it. -->
            <template
              v-for="t in tabs.tabs.value"
              :key="`${t.kind}:${t.id}`"
            >
              <!-- Views cross-fade: the one leaving blurs out under the one coming in. -->
              <Transition name="view">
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
              </Transition>
            </template>
          </div>
        </main>

        <aside
          class="side right"
          :inert="!showRight"
        >
          <template
            v-for="t in tabs.tabs.value"
            :key="t.id"
          >
            <ContextPanel
              v-if="sideVisited.has(t.id) && tabs.sessionOf(t.id)"
              v-show="t.id === tabs.activeId.value"
              :session="tabs.sessionOf(t.id)!"
              @reveal="reveal"
            />
          </template>
        </aside>
      </div>
      <UsageDialog />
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
