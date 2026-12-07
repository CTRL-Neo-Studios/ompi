// App-wide UI state shared by the shell, the palette and the active view.
import { useLocalStorage } from '@vueuse/core'
import { ref } from 'vue'
import type { Ref } from 'vue'

/** The right sidebar's sections (`ContextPanel`). */
export type SideTab = 'overview' | 'artifacts' | 'tree' | 'browser' | 'loaded'
/** An artifact open on the stage (plans/ARTIFACTS.md §3.4): its name in `local/artifacts/` and
 *  its file on disk. */
export interface StagedArtifact { name: string, path: string }
/** Settings' sections (`SettingsTab`). */
export type SettingsSection = 'appearance' | 'notifications' | 'modes' | 'projects' | 'accounts' | 'models' | 'mcp' | 'omp' | 'shortcuts' | 'about'

export interface UiState {
  paletteOpen: Ref<boolean>
  /** The Usage dialog (UI-OVERHAUL §7), from the sidebar's foot or the header's readout. */
  usageOpen: Ref<boolean>
  /** The right sidebar (⌘\), as the user last set it; closed until they open it. Only session
   *  views have one, and narrow windows hide it regardless. */
  sidePanelOpen: Ref<boolean>
  /** The left sidebar (⌘B) is hidden, as the user last set it. */
  sidebarCollapsed: Ref<boolean>
  /** Set to show a section of the right sidebar; the active session's panel follows it. With
   *  `artifact`, that artifact opens on the stage. */
  sideTabRequest: Ref<{ tab: SideTab, entryId?: string, artifact?: string, seq: number } | undefined>
  /** Set by the palette; the active session opens its model picker when this changes. */
  modelPickerRequest: Ref<number>
  /** The section Settings shows; set it before opening Settings to land on one. */
  settingsSection: Ref<SettingsSection>
  /** Text to place in the active composer (e.g. a slash command with a hint to fill in), in
   *  place of its draft, or after it with `append` (a quote to ask about). */
  composerInsert: Ref<{ text: string, append?: boolean, seq: number } | undefined>
  /** Set to scroll the active session's transcript to an entry (`revealEntry`). */
  revealRequest: Ref<{ entryId: string, seq: number } | undefined>
}

let ui: UiState | undefined
export function useUi(): UiState {
  ui ??= {
    paletteOpen: ref(false),
    usageOpen: ref(false),
    sidePanelOpen: useLocalStorage('ompi:right-sidebar', false),
    sidebarCollapsed: useLocalStorage('ompi:left-sidebar-hidden', false),
    sideTabRequest: ref(),
    modelPickerRequest: ref(0),
    composerInsert: ref(),
    revealRequest: ref(),
    settingsSection: ref('appearance'),
  }
  return ui
}

/** The last side-tab request a panel acted on, so one that mounts later doesn't replay it. */
export const sideTabHandled = { seq: 0 }

/** Open the right sidebar on one of its sections; with `entryId`, pick out that tree row. */
export function showSideTab(tab: SideTab, entryId?: string): void {
  const u = useUi()
  u.sidePanelOpen.value = true
  u.sideTabRequest.value = { tab, entryId, seq: (u.sideTabRequest.value?.seq ?? 0) + 1 }
}

/** Open an artifact of the active session on the stage, by its name in `local/artifacts/`. */
export function showArtifact(name: string): void {
  const u = useUi()
  u.sidePanelOpen.value = true
  u.sideTabRequest.value = { tab: 'artifacts', artifact: name, seq: (u.sideTabRequest.value?.seq ?? 0) + 1 }
}

/** Scroll the active session's transcript to an entry. The transcript mounts only its newest
 *  blocks, so it handles this itself: it mounts the block first, then scrolls. */
export function revealEntry(entryId: string): void {
  const u = useUi()
  u.revealRequest.value = { entryId, seq: (u.revealRequest.value?.seq ?? 0) + 1 }
}
