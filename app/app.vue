<script setup lang="ts">
import { getCurrentWebview } from '@tauri-apps/api/webview'
import type { ContextMenuItem } from '@nuxt/ui'
import type { Session } from '~/composables/useSession'
import type { SideView } from '~/composables/useUi'
import { background } from '~/utils/background'
import { copyItem, menuAt } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'

const tabs = useTabs()
const ws = useWorkspaces()
const ui = useUi()
const newSessionHere = useNewSessionHere()
const { settings } = useSettings()
useNotifier()
useWhatsNew()
useEdges()
const updater = useUpdater()
onMounted(() => void updater.offerAtLaunch())

// A missing or outdated omp is re-checked whenever the window comes back to the front, so
// installing or updating it in a terminal is picked up without a restart.
useEventListener(window, 'focus', () => {
  if (ws.ompError.value || (ws.omp.value && !ws.omp.value.supported)) void ws.recheck()
})

/** Tabs whose pane has been mounted. Restored tabs mount when first shown; parked ones leave. */
const visited = reactive(new Set<string>())
watch(
  () => [tabs.activeId.value, tabs.tabs.value, [...tabs.parked]] as const,
  ([active, list, parked]) => {
    if (active) visited.add(active)
    const open = new Set(list.map(t => t.id))
    for (const id of visited) if (!open.has(id) || parked.includes(id)) visited.delete(id)
  },
  { immediate: true },
)

// App-level shortcuts are all modifier chords, so they must also fire while the composer has focus.
// A failing handler shows a toast instead of an unhandled rejection.
const report = useReport()()
const always = (handler: () => unknown) => ({ handler: () => background(handler, report), usingInput: true })

// The tab chords (plans/W58-shell.md §3.2): ⌘T opens Home, ⌘W closes the tab shown, ⌘1–9 go to
// the first to ninth tab in the row (W58.D4), Ctrl-Tab goes back through tabs by how recently
// they were shown.
const goToTab = (i: number) => always(() => {
  const t = tabs.tabs.value[i]
  if (t) tabs.activate(t.id)
})
// The chords come from the shortcut table (utils/shortcuts), which Settings lists.
defineShortcuts({
  ...chordMap('App', {
    palette: always(() => (ui.paletteOpen.value = !ui.paletteOpen.value)),
    // Go to message (plans/W29 §3.4): the palette on the session's prompts alone.
    goToMessage: always(() => {
      if (!tabs.activeSession.value) return
      ui.paletteMessages.value = true
      ui.paletteOpen.value = true
    }),
    home: always(() => tabs.open({ kind: 'empty' })),
    closeView: always(() => tabs.activeId.value && tabs.close(tabs.activeId.value)),
    reopenView: always(() => tabs.reopenClosed()),
    nextView: always(() => tabs.cycle(1)),
    prevView: always(() => tabs.cycle(-1)),
    sidebar: always(toggleSessions),
    focus: always(() => tabs.activeSession.value && (ui.focus.value = !ui.focus.value)),
    details: always(() => hasDetails.value && (ui.sidePanelOpen.value = !ui.sidePanelOpen.value)),
    // The session's terminal (plans/W41-terminal.md): shown, or the sidebar closed again.
    terminal: always(() => {
      if (!tabs.activeSession.value) return
      if (showRight.value && viewNow.value === 'terminal') ui.sidePanelOpen.value = false
      else openView('terminal')
    }),
    settings: always(() => tabs.open({ kind: 'settings' })),
    newSession: always(newSessionHere),
    newConversation: always(newConversation),
    goToTab: goToTab(0),
  }),
  ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`meta_${i + 2}`, goToTab(i + 1)])),
})

// Under 1000 px only one sidebar can dock, and under 720 px never the left. With both hidden the panel is one
// borderless sheet. The right one opens at any width: its buttons must always do something. A
// session's right strip (plans/W58-shell.md §3.3) shows at every width, the panel folded or not.
const wideForRight = useMediaQuery('(min-width: 1000px)')
const wideForLeft = useMediaQuery('(min-width: 720px)')
// Only a session has details to show: on Settings and the new-session view the right sidebar
// is closed and its toggle is gone, whatever the user's setting, which applies again on return.
const hasDetails = computed(() => tabs.active.value?.kind === 'session')
const showRight = computed(() => hasDetails.value && ui.sidePanelOpen.value)
// Snapshot before any openView request to the newly activated session, even in the same tick.
// In focus mode it starts closed, and what happens to it there isn't kept.
const inspectors = new WeakMap<Session, { open: boolean, wide: boolean }>()
const keepInspector = (s: Session) => inspectors.set(s, { open: ui.sidePanelOpen.value, wide: ui.stageWide.value })
function showInspector(s: Session | undefined): void {
  const saved = s && !ui.focus.value ? inspectors.get(s) ?? { open: ui.pinDetails.value, wide: false } : undefined
  ui.sidePanelOpen.value = saved?.open ?? false
  ui.stageWide.value = saved?.wide ?? false
}
watch(tabs.activeSession, (session, previous) => {
  if (previous && !ui.focus.value) keepInspector(previous)
  showInspector(session)
}, { immediate: true, flush: 'sync' })
watch(ui.focus, (on) => {
  const s = tabs.activeSession.value
  if (on && s) keepInspector(s)
  showInspector(s)
}, { flush: 'sync' })

/** Session views shown, each with its strip and side panel, kept so the panel keeps its state
 *  across switches. */
const sideVisited = reactive(new Set<string>())
/** What sets the width of each session's side panel: its view, or `artifact` while a tab is
 *  shown (plans/W58-shell.md §3.3). */
const sideView = reactive(new Map<string, SideView>())
watch(
  () => [tabs.activeId.value, tabs.activeSession.value, tabs.tabs.value, [...tabs.parked]] as const,
  ([active, session, list, parked]) => {
    if (active && session) sideVisited.add(active)
    const open = new Set(list.map(t => t.id))
    for (const id of sideVisited) if (!open.has(id) || parked.includes(id)) sideVisited.delete(id)
    for (const id of sideView.keys()) if (!open.has(id)) sideView.delete(id)
  },
  { immediate: true },
)

// Each view has its own width (plans/W12-focus.md §3.2), dragged at the sidebar's inner edge and
// remembered across launches: lists start at 272 px, the Git view at 440 (its diffs need room,
// plans/W10-git.md §3.1), the Artifacts view at 360 (two columns of tiles, plans/W19 §3.4). Every
// tab has one width, the stage's, about half the window at first (plans/ARTIFACTS.md §3.4); a
// view keeps its own beside it (W58 §3.3). The chat keeps at least CHAT_MIN. The strip's STRIP px
// come on top, and stay when the panel folds.
const VIEW_MIN: Partial<Record<SideView, number>> = { artifact: 360, terminal: 360 }
// A terminal wants room for 80 columns.
const VIEW_START: Partial<Record<SideView, number>> = { git: 440, artifacts: 360, terminal: 560 }
const LIST_WIDTH = 272
const CHAT_MIN = 400
const viewWidths = useLocalStorage<Partial<Record<SideView, number>>>('ompi:view-widths', {})
const { width: windowWidth } = useWindowSize()
// Known while the panel is folded too, so folding keeps the panel's width and nothing reflows.
const viewNow = computed(() => (hasDetails.value && tabs.activeId.value ? sideView.get(tabs.activeId.value) ?? 'overview' : undefined))
const leftFits = computed(() => !ui.sidebarCollapsed.value && wideForLeft.value)
const panelMax = computed(() => windowWidth.value - (leftFits.value && wideForRight.value ? 248 : 8) - STRIP - CHAT_MIN)
const viewMin = (v: SideView) => VIEW_MIN[v] ?? LIST_WIDTH
/** The sidebar with its tabs over the whole width (plans/W14-artifacts.md §3.6, W20 §3.2): the
 *  panel between the sidebars shrinks to their margin and hides. */
const stageWide = computed(() => showRight.value && ui.stageWide.value && viewNow.value === 'artifact')
// If the split won't fit, float over the unchanged transcript instead of shrinking either pane.
const canDock = computed(() => !viewNow.value || panelMax.value >= viewMin(viewNow.value))
const over = computed(() => hasDetails.value && !stageWide.value && (focusing.value || !canDock.value))
const floating = computed(() => showRight.value && over.value)
/** What is over the conversation at the right: the panel, or in focus only its strip. */
const overRight = computed(() => (floating.value ? 'panel' : over.value && focusing.value && ui.peek.value === 'right' ? 'strip' : undefined))
/** Closed, it stays there while it slides out (.24 s, main.css). */
const closing = refAutoReset<typeof overRight.value>(undefined, 260)
watch(overRight, (now, was) => (closing.value = !now && over.value ? was : undefined))
const showLeft = computed(() => !focusing.value && leftFits.value && (wideForRight.value || !showRight.value || floating.value))
const panelPx = computed(() => {
  const v = viewNow.value
  if (!v) return undefined
  if (stageWide.value) return Math.round(windowWidth.value - (showLeft.value ? 248 : 8) - 8 - STRIP)
  const preferred = viewWidths.value[v] ?? (v === 'artifact' ? windowWidth.value * 0.45 : VIEW_START[v] ?? LIST_WIDTH)
  const max = canDock.value ? panelMax.value : windowWidth.value - STRIP - 8
  return Math.round(Math.min(max, Math.max(viewMin(v), preferred)))
})
const resizing = ref(false)
function resizePanel(e: PointerEvent): void {
  const v = viewNow.value
  if (!v) return
  const grip = e.currentTarget as HTMLElement
  grip.setPointerCapture(e.pointerId)
  resizing.value = true
  const move = (m: PointerEvent) => (viewWidths.value = { ...viewWidths.value, [v]: Math.max(viewMin(v), Math.min(panelMax.value, windowWidth.value - STRIP - m.clientX)) })
  grip.addEventListener('pointermove', move)
  grip.addEventListener('lostpointercapture', () => {
    grip.removeEventListener('pointermove', move)
    resizing.value = false
  }, { once: true })
}

// One field follows the active composer, or the window in Technical.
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

// Right-click menus (utils/menus.ts): the menu of what's under the pointer, read as the click
// lands. Text selected under the pointer gets Copy and "Ask omp about this" instead, except in a
// text field. With nothing, the menu is off and WebKit's own shows. A failed item says so.
const menuItems = shallowRef<ContextMenuItem[][]>([])
const wrapItems = (items: MenuItems): ContextMenuItem[][] =>
  (items.length && !Array.isArray(items[0]) ? [items as ContextMenuItem[]] : items as ContextMenuItem[][]).map(group => group.map(item => ({
    ...item,
    ...(item.onSelect && { onSelect: (e: Event) => background(() => item.onSelect!(e), report) }),
    ...(item.children && { children: wrapItems(item.children as MenuItems) }),
  })))
// The selection as it was when the button went down: WebKit selects the word under a right-click
// before the menu event, which would read as a selection the user made.
let selected: { text: string, range: Range } | undefined
function onPointerDown(e: PointerEvent): void {
  const sel = getSelection()
  const text = sel?.toString().trim()
  selected = (e.button === 2 || e.ctrlKey) && text && sel!.rangeCount ? { text, range: sel!.getRangeAt(0) } : undefined
}
function selectionMenu(target: EventTarget | null): MenuItems | undefined {
  if (!selected || !(target instanceof Element) || target.closest('input, textarea, [contenteditable="true"]')) return undefined
  const { text, range } = selected
  if (!range.intersectsNode(target)) return undefined
  const quote = `${text.split('\n').map(l => `> ${l}`).join('\n')}\n\n`
  return [
    [copyItem('Copy', text)],
    ...(tabs.activeSession.value ? [[{ label: 'Ask omp about this', icon: 'i-lucide-message-square-quote', onSelect: () => (ui.composerInsert.value = { text: quote, append: true, seq: (ui.composerInsert.value?.seq ?? 0) + 1 }) }]] : []),
  ]
}
function onContextMenu(e: MouseEvent): void {
  const target = overlayTarget ?? e.target
  overlayTarget = null
  menuItems.value = wrapItems(selectionMenu(target) ?? menuAt(target) ?? [])
}
// Dialogs and popovers are portaled out of `.shell`, where the menu host listens. A right-click
// on something there that has a menu is handed to the shell at the same point, with what was
// clicked, so their rows get menus as everything else does (W29.D9).
const shell = ref<HTMLElement>()
let overlayTarget: EventTarget | null = null
useEventListener(document, 'contextmenu', (e: MouseEvent) => {
  if (!shell.value || shell.value.contains(e.target as Node) || !(selectionMenu(e.target) ?? menuAt(e.target))) return
  e.preventDefault()
  e.stopPropagation()
  overlayTarget = e.target
  shell.value.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY, button: 2 }))
}, { capture: true })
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
      <UContextMenu
        :items="menuItems"
        :disabled="!menuItems.length"
      >
        <div
          ref="shell"
          class="shell"
          :class="{ 'no-left': !showLeft, 'no-right': !hasDetails || (focusing && !showRight), 'stage-wide': stageWide, resizing, 'focus-mode': focusing, [`peek-${ui.peek.value}`]: focusing && ui.peek.value }"
          :style="panelPx ? { '--right': `${showRight && !floating ? panelPx + STRIP : focusing ? 8 : STRIP}px`, '--right-inner': `${panelPx + STRIP}px` } : undefined"
          @pointerdown.capture="onPointerDown"
          @contextmenu.capture="onContextMenu"
        >
          <AppSidebar
            class="side"
            :inert="!(focusing && ui.peek.value === 'left') && (!showLeft || floating)"
          />

          <main
            ref="panel"
            class="panel"
            :class="{ bare: !showLeft && (!showRight || focusing) }"
            :inert="stageWide || floating"
          >
            <!-- Technical's window field. Clean and Digitization draw inside the composer. -->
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
                <!-- Digitization resolves the tab's fill instead of blurring the conversation. -->
                <Transition
                  name="view"
                  :css="settings.appearance.layout !== 'digitization'"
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
                </Transition>
              </template>
            </div>
          </main>

          <aside
            class="side right"
            :class="{ over, floating, 'closing': !!closing, 'strip-over': (overRight ?? closing) === 'strip' }"
            aria-label="Conversation details"
            :inert="!hasDetails || (focusing && !overRight && !closing)"
          >
            <button
              v-if="floating"
              type="button"
              class="details-backdrop"
              aria-label="Return to conversation"
              tabindex="-1"
              @click="ui.sidePanelOpen.value = false"
            />
            <!-- Dragging the sidebar's inner edge sets the width of the view it shows. -->
            <div
              v-if="panelPx && showRight && !stageWide && !floating"
              class="stage-grip"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize the panel"
              @pointerdown.prevent="resizePanel"
            />
            <template
              v-for="t in tabs.tabs.value"
              :key="t.id"
            >
              <ContextPanel
                v-if="sideVisited.has(t.id) && tabs.sessionOf(t.id)"
                v-show="t.id === tabs.activeId.value"
                :tab="t"
                :session="tabs.sessionOf(t.id)!"
                :floating="floating && t.id === tabs.activeId.value"
                @reveal="revealEntry"
                @view="sideView.set(t.id, $event)"
              />
            </template>
          </aside>

          <!-- The top row (plans/W58-shell.md §3.2), across the whole window from the window's
             buttons (plans/W62 §3.1); its empty part drags the window. -->
          <TopTabs class="top-tabs-cell" />
          <UTooltip
            v-if="focusing"
            text="Leave focus mode"
            :kbds="kbds('focus')"
          >
            <UButton
              icon="i-lucide-minimize"
              size="xs"
              color="neutral"
              variant="ghost"
              class="focus-exit"
              aria-label="Leave focus mode"
              @click="ui.focus.value = false"
            />
          </UTooltip>
        </div>
      </UContextMenu>
      <UsageDialog />
      <SearchPalette />
      <LookCard />
    </UDashboardGroup>
  </UApp>
</template>
