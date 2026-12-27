// App-wide UI state shared by the shell, the palette and the active view.
import { useLocalStorage } from '@vueuse/core'
import { ref } from 'vue'
import type { Ref } from 'vue'
import { kindOf } from '~/utils/omp/artifacts'
import type { PullTarget } from '~/utils/omp/pulls'
import type { Session } from './useSession'
import { toggleToolCalls, toolCallsHidden } from './useToolCalls'

/** What the right sidebar shows (`ContextPanel`), one at a time (plans/W12-focus.md §3.2).
 *  `artifact` is an artifact in a tab of its own (plans/W20-sidebar-tabs.md); `pull` a pull
 *  request's tab, by its number or `new` (plans/W47-pull-requests.md); `commit`, `diff` and
 *  `issue` a commit's, a file's change's and an issue's (plans/W49-more-in-tabs.md). */
export type SideView = 'overview' | 'agents' | 'artifacts' | 'outline' | 'browser' | 'loaded' | 'memory' | 'git' | 'terminal' | 'artifact' | 'plugin-view' | 'pull' | 'commit' | 'diff' | 'issue' | 'compare'
/** Settings' sections (`SettingsTab`). */
export type SettingsSection = 'appearance' | 'notifications' | 'modes' | 'projects' | 'accounts' | 'models' | 'computer' | 'memory' | 'storage' | 'mcp' | 'plugins' | 'omp' | 'shortcuts' | 'about' | 'materials'

export interface UiState {
  paletteOpen: Ref<boolean>
  paletteTerm: Ref<string>
  backToSearch: Ref<(() => void) | undefined>
  searchTarget: Ref<{ entryId: string, query: string } | undefined>
  destinationOpen: Ref<boolean>
  /** From the sidebar, open Home directly at its full project list. */
  browseProjects: Ref<boolean>
  /** The Usage dialog (UI-OVERHAUL §7), from the sidebar's foot or the header's readout. */
  usageOpen: Ref<boolean>
  /** Inspecting a result changes only the current conversation, not the startup preference. */
  sidePanelOpen: Ref<boolean>
  pinDetails: Ref<boolean>
  /** The composer's text height in px, as dragged; 0 grows with the text (plans/W77 §6). */
  composerHeight: Ref<number>
  /** The left sidebar (⌘B) is hidden, as the user last set it. */
  sidebarCollapsed: Ref<boolean>
  /** Focus mode, and what the pointer brought back in it (`useFocusMode`). */
  focus: Ref<boolean>
  peek: Ref<'top' | 'left' | 'right' | undefined>
  /** Set to show a view in the right sidebar; the active session's panel follows it. `arg` is
   *  the entry whose turn the outline picks out, or the artifact to open; `lines`, the lines of
   *  the file Git shows to pick out (a review's finding); `quiet`, open an artifact's tab without
   *  showing it. */
  viewRequest: Ref<{ view: SideView, arg?: string, lines?: [number, number], source?: boolean, quiet?: boolean, seq: number, repo?: PullTarget } | undefined>
  /** Set by the palette; the active session opens its model picker when this changes. */
  modelPickerRequest: Ref<number>
  /** The section Settings shows; set it before opening Settings to land on one. */
  settingsSection: Ref<SettingsSection>
  /** Text to place in the active composer (e.g. a slash command with a hint to fill in), in
   *  place of its draft, or after it with `append` (a quote to ask about). */
  composerInsert: Ref<{ text: string, append?: boolean, seq: number } | undefined>
  /** Set to scroll the active session's transcript to an entry (`revealEntry`), then open its
   *  editor or ask to rewind to it. */
  revealRequest: Ref<{ entryId: string, action?: RevealAction, call?: string, seq: number } | undefined>
  /** The entry at the top of the active session's transcript, as it scrolls (Transcript): the
   *  outline marks its turn. */
  inView: Ref<string | undefined>
  /** The palette lists the active session's prompts alone (Go to message, plans/W29 §3.4) until
   *  it closes. */
  paletteMessages: Ref<boolean>
  /** The artifact on the stage takes the whole width, the conversation hidden behind it
   *  (plans/W14-artifacts.md §3.6). */
  stageWide: Ref<boolean>
}

let ui: UiState | undefined
export function useUi(): UiState {
  ui ??= {
    paletteOpen: ref(false),
    paletteTerm: ref(''),
    backToSearch: ref(),
    searchTarget: ref(),
    destinationOpen: ref(false),
    browseProjects: ref(false),
    usageOpen: ref(false),
    sidePanelOpen: ref(false),
    pinDetails: useLocalStorage('ompi:right-sidebar', false),
    composerHeight: useLocalStorage('ompi:composer-height', 0),
    sidebarCollapsed: useLocalStorage('ompi:left-sidebar-hidden', false),
    focus: ref(false),
    peek: ref(),
    viewRequest: ref(),
    modelPickerRequest: ref(0),
    composerInsert: ref(),
    revealRequest: ref(),
    inView: ref(),
    paletteMessages: ref(false),
    stageWide: ref(false),
    settingsSection: ref('appearance'),
  }
  return ui
}

/** The last view request a panel acted on, so one that mounts later doesn't replay it. */
export const viewHandled = { seq: 0 }

/** Open the right sidebar on a view: `outline` with an entry picks out that turn, `artifact` takes
 *  an artifact's name in `local/artifacts/` and opens its tab. `quiet` opens that tab behind the
 *  one shown, and leaves the sidebar as it is. */
export function openView(view: SideView, arg?: string, target?: [number, number] | 'source', quiet = false, repo?: PullTarget): void {
  const u = useUi()
  if (!quiet) u.sidePanelOpen.value = true
  u.viewRequest.value = { view, arg, repo, lines: Array.isArray(target) ? target : undefined, source: target === 'source', quiet, seq: (u.viewRequest.value?.seq ?? 0) + 1 }
}

export function hasSourceView(name: string): boolean {
  const kind = kindOf(name)
  return kind !== 'code' && (kind !== 'image' || /\.svg$/i.test(name))
}

export function artifactOpenItems(name: string) {
  const items = [{ label: 'Open', icon: 'i-lucide-panel-right-open', onSelect: () => openView('artifact', name) }]
  if (hasSourceView(name)) items.push({ label: 'Open source', icon: 'i-lucide-code', onSelect: () => openView('artifact', name, 'source') })
  return items
}

/** What the Git view can be asked for (plans/W33-git-window.md §3.5): a part, the branches, an
 *  action, or a file's history (`history:<absolute path>`). */
export type GitAsk = 'changes' | 'conflicts' | 'history' | 'pulls' | 'branches' | 'new-branch' | 'fetch' | 'pull' | 'push' | 'commit' | `history:${string}`
/** Open the Git view on a part, or have it do something. */
export const openGit = (what: GitAsk): void => openView('git', `git:${what}`)
/** Open a pull request's tab, or a new request's (plans/W47-pull-requests.md §3.1, §3.3). */
export const openPull = (ref: number | string, repo?: PullTarget): void => openView('pull', String(ref), undefined, false, repo)
/** Open a commit's tab (plans/W49-more-in-tabs.md §3.1). */
export const openCommit = (sha: string, repo?: PullTarget): void => openView('commit', sha, undefined, false, repo)
/** Where a file's change is (W49 §3.2): the working tree, the index, a commit, a pull request. */
export type DiffWhere = 'unstaged' | 'staged' | `c:${string}` | `p:${number}`
/** Open a file's change in a tab of its own; `path` is from the repository's top. */
export const openDiff = (where: DiffWhere, path: string, repo?: PullTarget): void => openView('diff', `${where}/${path}`, undefined, false, repo)
/** Open an issue's tab (W49 §3.3). */
export const openIssue = (ref: number | string, repo?: PullTarget): void => openView('issue', String(ref), undefined, false, repo)

/** What a jump to an entry does once there: open the message's editor (MessageItem), or ask to
 *  rewind to it (the transcript's preview). */
export type RevealAction = 'edit' | 'rewind'

/** Scroll the active session's transcript to an entry. The transcript mounts only its newest
 *  blocks, so it handles this itself: it mounts the block first, then scrolls. */
export function revealEntry(entryId: string, action?: RevealAction, call?: string): void {
  const u = useUi()
  u.revealRequest.value = { entryId, action, call, seq: (u.revealRequest.value?.seq ?? 0) + 1 }
}
/** Scroll to one of an entry's tool calls and open its row: out of its fold (MessageGroup), and
 *  with the tool calls shown if they were hidden. */
export function revealCall(session: Session, entryId: string, call: string): void {
  if (toolCallsHidden(session)) toggleToolCalls(session)
  revealEntry(entryId, undefined, call)
}

/** The last edit request a message acted on, so one mounting later doesn't replay it. */
export const editHandled = { seq: 0 }
/** The same, for the last call a reply unfolded. */
export const callHandled = { seq: 0 }
