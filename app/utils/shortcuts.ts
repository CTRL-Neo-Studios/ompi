// Every keyboard shortcut in one table (UI-POLISH D4). App and session chords are bound from it
// (`chordMap`), and Settings › Shortcuts, the palette and tooltips read their keys from it, so a
// listed shortcut is always the one that works. Composer keys are handled by the composer's own
// key handler (Composer.vue); they are listed here so Settings can show them.

export type ShortcutGroup = 'App' | 'Session' | 'Sidebar' | 'Artifact' | 'Composer'

export interface Shortcut {
  /** `defineShortcuts` form: modifiers and key joined with `_`, e.g. `meta_shift_t`. */
  chord: string
  label: string
  group: ShortcutGroup
  /** Keys to show instead of the chord's, for a family of chords such as ⌘1–9. */
  show?: string[]
}

export const SHORTCUTS = {
  palette: { chord: 'meta_k', label: 'Search and commands', group: 'App' },
  newSession: { chord: 'meta_n', label: 'New session in this project', group: 'App' },
  newConversation: { chord: 'meta_shift_n', label: 'New conversation without a project', group: 'App' },
  home: { chord: 'meta_t', label: 'Home: all projects', group: 'App' },
  closeView: { chord: 'meta_w', label: 'Close this tab', group: 'App' },
  reopenView: { chord: 'meta_shift_t', label: 'Reopen the closed tab', group: 'App' },
  goToTab: { chord: 'meta_1', label: 'Go to the first to ninth tab', group: 'App', show: ['meta', '1–9'] },
  nextView: { chord: 'ctrl_tab', label: 'The tab shown before', group: 'App' },
  prevView: { chord: 'ctrl_shift_tab', label: 'The tab shown longest ago', group: 'App' },
  sidebar: { chord: 'meta_b', label: 'Show or hide sessions', group: 'App' },
  details: { chord: 'meta_\\', label: 'Show or hide details', group: 'App' },
  focus: { chord: 'meta_shift_b', label: 'Focus mode: only the conversation', group: 'App' },
  terminal: { chord: 'ctrl_`', label: 'Show or hide the terminal', group: 'App' },
  settings: { chord: 'meta_,', label: 'Settings', group: 'App' },
  goToMessage: { chord: 'meta_g', label: 'Go to a message in this session', group: 'App' },
  model: { chord: 'meta_m', label: 'Change model', group: 'Session' },
  plan: { chord: 'meta_shift_p', label: 'Plan mode', group: 'Session' },
  find: { chord: 'meta_f', label: 'Find in the conversation', group: 'Session' },
  prevPrompt: { chord: 'meta_alt_arrowup', label: 'Previous prompt you sent', group: 'Session' },
  nextPrompt: { chord: 'meta_alt_arrowdown', label: 'Next prompt you sent', group: 'Session' },
  // ⌥ with a bracket can't be bound: `defineShortcuts` matches ⌥ chords by key code, and a
  // bracket's code isn't its key.
  sideNext: { chord: 'meta_alt_arrowright', label: 'Next sidebar tab', group: 'Sidebar' },
  sidePrev: { chord: 'meta_alt_arrowleft', label: 'Previous sidebar tab', group: 'Sidebar' },
  sideClose: { chord: 'meta_alt_w', label: 'Close the sidebar tab shown', group: 'Sidebar' },
  stageWide: { chord: 'meta_shift_f', label: 'The sidebar over the whole width, or beside the conversation', group: 'Sidebar' },
  stagePrev: { chord: 'meta_[', label: 'Previous version of the open artifact', group: 'Artifact' },
  stageNext: { chord: 'meta_]', label: 'Next version of the open artifact', group: 'Artifact' },
  stageSource: { chord: 'meta_shift_u', label: 'Preview or source of the open artifact', group: 'Artifact' },
  stageChange: { chord: 'meta_shift_e', label: 'Ask omp to change the open artifact', group: 'Artifact' },
  stageComments: { chord: 'meta_shift_c', label: 'Show or hide the open document\'s comments', group: 'Artifact' },
  stagePrint: { chord: 'meta_p', label: 'Print the open document', group: 'Artifact' },
  send: { chord: 'enter', label: 'Send, or queue a follow-up during a turn', group: 'Composer' },
  newline: { chord: 'shift_enter', label: 'New line', group: 'Composer' },
  queue: { chord: 'meta_enter', label: 'Send, or queue a follow-up during a turn', group: 'Composer' },
  stop: { chord: 'escape', label: 'Stop and take back queued messages', group: 'Composer' },
} as const satisfies Record<string, Shortcut>

export type ShortcutId = keyof typeof SHORTCUTS
type IdsOf<G extends ShortcutGroup> = { [K in ShortcutId]: (typeof SHORTCUTS)[K]['group'] extends G ? K : never }[ShortcutId]

/** The keys of a shortcut, for `UKbd` and `kbds` props. */
export function kbds(id: ShortcutId): string[] {
  const s: Shortcut = SHORTCUTS[id]
  return s.show ?? s.chord.split('_')
}

/** `defineShortcuts` input for one group: every shortcut in it needs a handler, so none can be
 *  listed without working. */
export function chordMap<G extends ShortcutGroup, H>(_group: G, handlers: Record<IdsOf<G>, H>): Record<string, H> {
  return Object.fromEntries(Object.entries(handlers).map(([id, h]) => [SHORTCUTS[id as ShortcutId].chord, h as H]))
}

/** The table by group, in display order. */
export function shortcutGroups(): { group: ShortcutGroup, items: { id: ShortcutId, label: string, keys: string[] }[] }[] {
  const groups: ShortcutGroup[] = ['App', 'Session', 'Sidebar', 'Artifact', 'Composer']
  return groups.map(group => ({
    group,
    items: (Object.keys(SHORTCUTS) as ShortcutId[]).filter(id => SHORTCUTS[id].group === group).map(id => ({ id, label: SHORTCUTS[id].label, keys: kbds(id) })),
  }))
}
