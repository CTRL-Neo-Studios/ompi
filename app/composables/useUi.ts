// App-wide UI state shared by the shell, the palette and the active view.
import { useLocalStorage } from '@vueuse/core'
import { ref } from 'vue'
import type { Ref } from 'vue'

/** What the right sidebar shows (`ContextPanel`), one at a time (plans/W12-focus.md §3.2).
 *  `artifact` is one artifact on the stage. */
export type SideView = 'overview' | 'artifacts' | 'tree' | 'browser' | 'loaded' | 'memory' | 'git' | 'artifact'
/** An artifact open on the stage (plans/ARTIFACTS.md §3.4): its name in `local/artifacts/` and
 *  its file on disk. */
export interface StagedArtifact { name: string, path: string }
/** Settings' sections (`SettingsTab`). */
export type SettingsSection = 'appearance' | 'notifications' | 'modes' | 'projects' | 'accounts' | 'models' | 'memory' | 'mcp' | 'omp' | 'shortcuts' | 'about'

export interface UiState {
  paletteOpen: Ref<boolean>
  /** The Usage dialog (UI-OVERHAUL §7), from the sidebar's foot or the header's readout. */
  usageOpen: Ref<boolean>
  /** The right sidebar (⌘\), as the user last set it; closed until they open it. Only session
   *  views have one, and narrow windows hide it regardless. */
  sidePanelOpen: Ref<boolean>
  /** The left sidebar (⌘B) is hidden, as the user last set it. */
  sidebarCollapsed: Ref<boolean>
  /** Set to show a view in the right sidebar; the active session's panel follows it. `arg` is
   *  the tree entry to pick out, or the artifact to open; `lines`, the lines of the file Git
   *  shows to pick out (a review's finding). */
  viewRequest: Ref<{ view: SideView, arg?: string, lines?: [number, number], seq: number } | undefined>
  /** Set by the palette; the active session opens its model picker when this changes. */
  modelPickerRequest: Ref<number>
  /** The section Settings shows; set it before opening Settings to land on one. */
  settingsSection: Ref<SettingsSection>
  /** Text to place in the active composer (e.g. a slash command with a hint to fill in), in
   *  place of its draft, or after it with `append` (a quote to ask about). */
  composerInsert: Ref<{ text: string, append?: boolean, seq: number } | undefined>
  /** Set to scroll the active session's transcript to an entry (`revealEntry`). */
  revealRequest: Ref<{ entryId: string, seq: number } | undefined>
  /** The artifact on the stage takes the whole width, the conversation hidden behind it
   *  (plans/W14-artifacts.md §3.6). */
  stageWide: Ref<boolean>
}

let ui: UiState | undefined
export function useUi(): UiState {
  ui ??= {
    paletteOpen: ref(false),
    usageOpen: ref(false),
    sidePanelOpen: useLocalStorage('ompi:right-sidebar', false),
    sidebarCollapsed: useLocalStorage('ompi:left-sidebar-hidden', false),
    viewRequest: ref(),
    modelPickerRequest: ref(0),
    composerInsert: ref(),
    revealRequest: ref(),
    stageWide: ref(false),
    settingsSection: ref('appearance'),
  }
  return ui
}

/** The last view request a panel acted on, so one that mounts later doesn't replay it. */
export const viewHandled = { seq: 0 }

/** Open the right sidebar on a view: `tree` with an entry picks out that turn, `artifact` takes
 *  an artifact's name in `local/artifacts/` and opens it on the stage. */
export function openView(view: SideView, arg?: string, lines?: [number, number]): void {
  const u = useUi()
  u.sidePanelOpen.value = true
  u.viewRequest.value = { view, arg, lines, seq: (u.viewRequest.value?.seq ?? 0) + 1 }
}

/** Scroll the active session's transcript to an entry. The transcript mounts only its newest
 *  blocks, so it handles this itself: it mounts the block first, then scrolls. */
export function revealEntry(entryId: string): void {
  const u = useUi()
  u.revealRequest.value = { entryId, seq: (u.revealRequest.value?.seq ?? 0) + 1 }
}
