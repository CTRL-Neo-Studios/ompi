// App-wide UI state shared by the shell, the palette and the active tab.
import { ref } from 'vue'
import type { Ref } from 'vue'

export interface UiState {
  paletteOpen: Ref<boolean>
  sidePanelOpen: Ref<boolean>
  sidebarCollapsed: Ref<boolean>
  /** Set by the palette; the active session tab opens its model picker when this changes. */
  modelPickerRequest: Ref<number>
  /** Text to place in the active composer (e.g. a slash command with a hint to fill in). */
  composerInsert: Ref<{ text: string, seq: number } | undefined>
}

let ui: UiState | undefined
export function useUi(): UiState {
  ui ??= {
    paletteOpen: ref(false),
    sidePanelOpen: ref(true),
    sidebarCollapsed: ref(false),
    modelPickerRequest: ref(0),
    composerInsert: ref(),
  }
  return ui
}
