// Focus mode (plans/W80-focus-mode.md): only the conversation, over the user's layout and without
// changing it. `ui.focus` is the switch; it counts over a conversation, not on Home or Settings.
// The pointer resting at the top edge brings the tabs and header back, at the left the sessions,
// and where the details' strip of icons sits, that.
import { computed, onBeforeUnmount, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import { useTabs } from './useTabs'
import { useUi } from './useUi'

export const focusing = computed(() => useUi().focus.value && useTabs().active.value?.kind === 'session')

/** The details' strip of icons, at the window's right edge. */
export const STRIP = 40
/** The row of tabs, and it with the header under it; the edge, and the sessions with their gap. */
const TABS = 44
const HEAD = 86
const EDGE = 10
const SIDE = 256
const REST_MS = 200
const LEAVE_MS = 300

// Brought by a key, the sessions stay until the pointer has been in them.
let held = false
/** Show or hide the sessions: the sidebar, or in focus the same over the conversation. */
export function toggleSessions(): void {
  const ui = useUi()
  if (!focusing.value) return void (ui.sidebarCollapsed.value = !ui.sidebarCollapsed.value)
  held = ui.peek.value !== 'left'
  ui.peek.value = held ? 'left' : undefined
}

/** Watches the edges, once for the window. */
export function useEdges(): void {
  const ui = useUi()
  const tabs = useTabs()
  let timer: ReturnType<typeof setTimeout> | undefined
  let next = ui.peek.value
  const stop = () => {
    clearTimeout(timer)
    timer = undefined
    next = ui.peek.value
  }
  function aim(to: typeof ui.peek.value): void {
    if (to === ui.peek.value) return stop()
    if (timer && to === next) return
    stop()
    next = to
    timer = setTimeout(() => {
      timer = undefined
      // A menu opened from what is shown reaches out of it.
      if (!to && document.querySelector('[role="menu"], .nav-surface[data-state="open"], .strip-tab-label')) return stop()
      ui.peek.value = to
    }, to ? REST_MS : LEAVE_MS)
  }
  useEventListener(window, 'pointermove', ({ clientX: x, clientY: y, buttons }) => {
    // Dragging a selection or the window past an edge isn't resting there.
    if (!focusing.value || buttons) return stop()
    const at = ui.peek.value
    const inSide = x < (at === 'left' ? SIDE : EDGE) && y >= TABS
    if (held) {
      if (!inSide) return
      held = false
    }
    aim(y < (at === 'top' ? HEAD : TABS) ? 'top' : inSide ? 'left' : x >= innerWidth - STRIP ? 'right' : undefined)
  }, { passive: true })
  useEventListener(document.documentElement, 'pointerleave', () => focusing.value && !held && aim(undefined))
  watch([focusing, tabs.activeId], () => {
    held = false
    ui.peek.value = undefined
    stop()
  })
  onBeforeUnmount(stop)
}
