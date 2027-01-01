<script setup lang="ts">
// The right sidebar for one session (plans/W12-focus.md §3.2, plans/W20-sidebar-tabs.md,
// plans/W58-shell.md §3.3): one thing at a time, chosen from the strip of icons at the window's
// edge. Its top holds the views; under a separator, the open tabs: artifacts, omp's browser
// tabs, Git tabs and plugin views. Hovering a tab's icon names it, with its X. The strip stays when the
// panel folds; a click on the lit icon folds it, any other shows that thing. Views also open from
// what they are about (`openView`): a part of the live line, a tool row, an artifact card,
// `/tree`, the palette. A view or a stage stays mounted once shown, so going back to it doesn't
// load it again. The shell sizes the panel to the view shown, or to the stage's width while a tab
// is (app.vue), so the panel says which. Usage is its own dialog.
import type { DropdownMenuItem } from '@nuxt/ui'
import { openUrl } from '@tauri-apps/plugin-opener'
import type { BrowserTab, Session } from '~/composables/useSession'
import { viewHandled } from '~/composables/useUi'
import type { DiffWhere, SideView } from '~/composables/useUi'
import { KIND_ICON, artifactPath, kindOf, relocated, titleOf } from '~/utils/omp/artifacts'
import type { ArtifactAction } from '~/utils/omp/host'
import { chordMap, kbds } from '~/utils/shortcuts'
import type { ShortcutId } from '~/utils/shortcuts'
import { openArtifact, parkedArtifacts, shownAfterClose, stepTab } from '~/utils/side-tabs'
import type { OpenArtifact } from '~/utils/side-tabs'
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { ghTrouble, shortRef } from '~/utils/omp/repo'
import { gitKey, locateGit, repoTarget } from '~/utils/omp/pulls'
import type { GitLocation, PullTarget } from '~/utils/omp/pulls'
import type { IssueState, PullState } from '~/utils/omp/repo'
import { baseName, inside, parentOf } from '~/utils/paths'
import ConfirmModal from '~/components/ConfirmModal.vue'

const props = defineProps<{ session: Session, floating: boolean, tab: object }>()
const emit = defineEmits<{ reveal: [entryId: string], view: [view: SideView] }>()
const ui = useUi()
const overlay = useOverlay()
const tabs = useTabs()

type View = Exclude<SideView, 'artifact' | 'plugin-view'>
const VIEWS: { value: View, label: string, icon: string, key?: ShortcutId }[] = [
  { value: 'overview', label: 'Session', icon: 'i-lucide-activity' },
  { value: 'outline', label: 'Outline', icon: 'i-lucide-list-tree' },
  { value: 'agents', label: 'Agents', icon: 'i-lucide-bot' },
  { value: 'artifacts', label: 'Artifacts', icon: 'i-lucide-shapes' },
  { value: 'loaded', label: 'Loaded', icon: 'i-lucide-layers' },
  { value: 'memory', label: 'Memory', icon: 'i-lucide-brain-circuit' },
  { value: 'browser', label: 'Browser', icon: 'i-lucide-globe' },
  { value: 'git', label: 'Git', icon: 'i-lucide-git-compare' },
  { value: 'terminal', label: 'Terminal', icon: 'i-lucide-square-terminal', key: 'terminal' },
]
const view = ref<View>('overview')
/** The artifacts open in tabs, in the order opened. */
const parked = parkedArtifacts.get(props.tab)
const staged = ref<OpenArtifact[]>(parked?.files ?? [])
parkedArtifacts.delete(props.tab)
/** The tab shown: an artifact's name or a browser tab's key; none, the view's. */
const shown = ref(parked?.shown)
const sourceRequest = ref<{ name: string, seq: number }>()
let showings = Math.max(0, ...staged.value.map(t => t.shownAt))
onBeforeUnmount(() => {
  const files = staged.value.filter(t => !gitTab(t.name))
  if (files.length) parkedArtifacts.set(props.tab, { files, shown: files.find(t => t.name === shown.value)?.name })
})
const toast = useToast()
/** A leading slash is reserved for non-artifact tabs. */
const BROWSER = '/browser/'
const browserKey = (name: string) => BROWSER + name
/** A plugin view's tab key (plans/W24-creator-mode.md §3.4): `/view/<plugin>/<id>`. */
const VIEW_TAB = '/view/'
const pluginViews = usePluginViews()
/** The plugin views open in tabs, by their `<plugin>/<id>`, in the order opened. */
const openViews = ref<string[]>([])
const viewTabs = computed(() => openViews.value.flatMap(k => pluginViews.byKey(k) ?? []))

/** A Git tab's key (plans/W47-pull-requests.md §3.6, plans/W49-more-in-tabs.md §3.4):
 *  `/pull/<host>/<owner>/<repo>/<n or new>`, commits, diffs, issues and what a
 *  branch and the working tree differ by, `/compare/<ref>` (plans/W57 §3.2). They sit in
 *  `staged` with the artifacts, so they share their cap, order and keys (W47.D4, W49.D2). */
const GIT_TAB = /^\/(pull|commit|diff|issue|compare)\/(.+)$/s
const locations = reactive(new Map<string, GitLocation>())
const drafts = props.session.gitDrafts
const pending = { has: (key: string) => props.session.artifactSaves.has(key) || drafts.has(key) || props.session.gitAction.value === key || props.session.gitFailures.has(key) }
const gitTab = (key: string) => {
  const m = GIT_TAB.exec(key)
  return m ? { kind: m[1] as 'pull' | 'commit' | 'diff' | 'issue' | 'compare', arg: locations.get(key)?.arg ?? m[2]! } : undefined
}
/** A file's change's key, split: where it is, and its path (`where` has no `/`). */
const diffOf = (arg: string) => ({ where: arg.slice(0, arg.indexOf('/')) as DiffWhere, path: arg.slice(arg.indexOf('/') + 1) })
const WHERE = (w: DiffWhere) => (w === 'unstaged' ? 'not staged' : w === 'staged' ? 'staged' : w.startsWith('c:') ? `in ${w.slice(2, 9)}` : `in #${w.slice(2)}`)
/** What each Git tab shows, as its content last read it: a title, and a request's or an issue's
 *  state. */
const looks = reactive(new Map<string, { title?: string, state?: PullState | IssueState }>())
const PULL_ICON: Record<PullState | 'new', { icon: string, class: string, word: string }> = {
  open: { icon: 'i-lucide-git-pull-request', class: 'text-success', word: 'open' },
  draft: { icon: 'i-lucide-git-pull-request-draft', class: 'text-dimmed', word: 'draft' },
  merged: { icon: 'i-lucide-git-merge', class: 'text-violet-500', word: 'merged' },
  closed: { icon: 'i-lucide-git-pull-request-closed', class: 'text-error', word: 'closed' },
  new: { icon: 'i-lucide-git-pull-request-create', class: '', word: 'not yet created' },
}
const ISSUE_ICON: Record<IssueState, { icon: string, class: string, word: string }> = {
  open: { icon: 'i-lucide-circle-dot', class: 'text-success', word: 'open' },
  closed: { icon: 'i-lucide-circle-check', class: 'text-violet-500', word: 'closed' },
}
/** A tab's icon, its icon's colour, its name in the strip, and the word its tooltip adds. */
function tabLook(key: string): { icon: string, class: string, title: string, word?: string } {
  const t = gitTab(key)
  if (!t) return { icon: KIND_ICON[kindOf(key)], class: '', title: parentOf(key) ? `${titleOf(key)} · ${parentOf(key)}` : titleOf(key) }
  const l = looks.get(key)
  if (t.kind === 'pull') {
    const n = Number(t.arg)
    const target = locations.get(key)!.target!
    const repo = target.host === 'github.com' ? target.slug : `${target.host}/${target.slug}`
    return { ...PULL_ICON[n ? (l?.state as PullState | undefined) ?? 'open' : 'new'], title: n ? `${repo} #${n} ${l?.title ?? ''}`.trim() : `New pull request · ${repo}` }
  }
  if (t.kind === 'issue') return { ...ISSUE_ICON[(l?.state as IssueState | undefined) ?? 'open'], title: `#${t.arg} ${l?.title ?? ''}`.trim() }
  if (t.kind === 'commit') return { icon: 'i-lucide-git-commit-horizontal', class: '', title: `${t.arg.slice(0, 7)} ${l?.title ?? ''}`.trim(), word: 'commit' }
  if (t.kind === 'compare') return { icon: 'i-lucide-git-compare', class: '', title: `${shortRef(t.arg)} · working tree`, word: 'what differs' }
  const d = diffOf(t.arg)
  return { icon: 'i-lucide-file-diff', class: '', title: `${baseName(d.path)} · ${WHERE(d.where)}`, word: d.path }
}
function forget(key: string): void {
  needs.delete(key)
  looks.delete(key)
  drafts.delete(key)
  locations.delete(key)
  props.session.gitFailures.delete(key)
}

function created(from: string, n: number, target: PullTarget, missing?: string[][]): void {
  const location = { target, root: target.root, arg: String(n), missing }
  const key = gitKey('pull', location)
  const existing = locations.get(key)
  if (existing) {
    if (missing?.length) existing.missing = missing
    staged.value = staged.value.filter(t => t.name !== from)
  }
  else {
    locations.set(key, location)
    staged.value = staged.value.map(t => (t.name === from ? { ...t, name: key } : t))
  }
  forget(from)
  if (missing?.length) drafts.add(key)
  if (shown.value === from) shown.value = key
}
/** omp's browser tabs now (§3.3): read when a turn settles and after each browser result, which
 *  may have opened or closed one. */
const browserTabs = ref<BrowserTab[]>([])
const live = useLivePages()
const closing = new Set<string>()
const reportClose = useReport()('close the browser tab')
let tabRequest = 0
async function loadTabs(): Promise<void> {
  const s = props.session
  const request = ++tabRequest
  if (!s.caps.value.browser || s.handle.value === undefined) {
    browserTabs.value = []
    return
  }
  const list = await s.browserTabs().catch(() => undefined)
  if (list && request === tabRequest) browserTabs.value = list
}
watch([props.session.handle, () => props.session.settled.value, () => props.session.caps.value.browser, () => props.session.browser.value.results], () => void loadTabs(), { immediate: true })
watch(browserTabs, (list, previous) => {
  if (!shown.value?.startsWith(BROWSER) || list.some(t => browserKey(t.name) === shown.value)) return
  const i = previous.findIndex(t => browserKey(t.name) === shown.value)
  const next = list[i] ?? list.at(-1)
  shown.value = next && browserKey(next.name)
})

async function closeBrowser(tab: BrowserTab): Promise<void> {
  const matches = (t: BrowserTab) => t.name === tab.name && t.targetId === tab.targetId
  if (closing.has(tab.name) || !browserTabs.value.some(matches)) return
  closing.add(tab.name)
  try {
    await props.session.closeBrowserTab(tab)
    // A list read before the close must not bring this tab back.
    tabRequest++
    browserTabs.value = browserTabs.value.filter(t => !matches(t))
  }
  catch (e) {
    reportClose(e)
    await loadTabs()
  }
  finally {
    closing.delete(tab.name)
  }
}

function browserMenu(tab: BrowserTab): MenuItems {
  const page = /^\d+$/.test(tab.targetId) ? live.pages.get(Number(tab.targetId)) : undefined
  const url = (page?.handle === props.session.handle.value && page?.url) || tab.url
  const others = browserTabs.value.filter(t => t.name !== tab.name)
  const address = url ? [copyItem('Copy address', url)] : []
  if (/^https?:\/\//i.test(url)) address.unshift({ label: 'Open in your browser', icon: 'i-lucide-external-link', onSelect: () => openUrl(url) })
  return [
    [
      { label: 'Close', icon: 'i-lucide-x', onSelect: () => closeBrowser(tab) },
      {
        label: 'Close other browser tabs',
        icon: 'i-lucide-copy-x',
        disabled: !others.length,
        onSelect: async () => {
          for (const other of others) await closeBrowser(other)
        },
      },
    ],
    ...(address.length ? [address] : []),
  ]
}
/** A browser tab's label: its title, led by omp's name for it where another tab has the same. */
function browserLabel(t: BrowserTab): string {
  if (!t.title) return t.name
  return browserTabs.value.some(o => o !== t && o.title === t.title) ? `${t.name} · ${t.title}` : t.title
}

/** The strip's open tabs, in its order: what each shows and what its hover label says. */
interface Entry { key: string, icon: string, class: string, title: string, word?: string, menu: () => MenuItems }
const entries = computed((): Entry[] => [
  ...staged.value.map((a) => {
    const l = tabLook(a.name)
    const word = drafts.has(a.name) ? 'unsent edits' : needs.has(a.name) ? 'waiting on you' : l.word
    return { key: a.name, icon: l.icon, class: l.class, title: l.title, word, menu: () => tabMenu(a.name, a.path || undefined) }
  }),
  ...browserTabs.value.map(t => ({ key: browserKey(t.name), icon: 'i-lucide-globe', class: '', title: browserLabel(t), word: 'omp\'s browser tab', menu: () => browserMenu(t) })),
  ...viewTabs.value.map(v => ({ key: VIEW_TAB + v.key, icon: v.icon, class: '', title: v.title, word: v.plugin, menu: () => tabMenu(VIEW_TAB + v.key) })),
])
const hasTabs = computed(() => entries.value.length > 0)
const active = computed(() => tabs.activeSession.value === props.session)
const folded = computed(() => !active.value || !ui.sidePanelOpen.value)
const visibility = useDocumentVisibility()
const gitVisible = props.session.gitVisible
watchEffect(() => {
  gitVisible.value = !folded.value && visibility.value === 'visible' ? shown.value : undefined
})
const pinLabel = computed(() => ui.pinDetails.value ? 'Start new conversations with details folded' : 'Keep details open in new conversations')
const pick = ref<{ entryId: string, seq: number }>()
/** The file `Show in Git` asked for, by its absolute path, and lines to pick out in its diff. */
const gitPick = ref<{ path: string, lines?: [number, number], seq: number }>()
/** What the palette or another view asked the Git view for (`openGit`). */
const gitAsk = ref<{ what: string, seq: number }>()
const visited = reactive(new Set<View>())
// A view mounts when first shown open, not for a folded panel.
watch([view, folded, shown], ([v, f, tab]) => {
  if (!f && !tab) visited.add(v)
}, { immediate: true })
// A tab shown has the stage's width, a view its own (W58 §3.3).
watch(() => (shown.value ? 'artifact' : view.value), v => emit('view', v), { immediate: true })
// The whole width is a tab's; it ends when a view is shown.
watch([shown, active], ([key, current]) => {
  if (current && !key) ui.stageWide.value = false
}, { immediate: true })

/** Show a tab: a browser tab's, or an artifact's, opening it if it isn't; `quiet` opens an
 *  artifact's without showing it. */
function show(key: string, quiet = false): void {
  if (key.startsWith(BROWSER)) {
    shown.value = key
    return
  }
  if (key.startsWith(VIEW_TAB)) {
    const k = key.slice(VIEW_TAB.length)
    if (!openViews.value.includes(k)) openViews.value = [...openViews.value, k]
    if (!quiet) shown.value = key
    return
  }
  const file = props.session.sessionFile.value
  if (!gitTab(key) && !file) return
  const next = openArtifact(staged.value, { name: key, path: gitTab(key) ? '' : artifactPath(file!, key) }, ++showings, quiet ? shown.value : undefined, pending)
  if (next === staged.value) {
    if (!quiet) toast.add({ title: 'Save or close an open tab before opening another.', color: 'warning' })
    return
  }
  for (const tab of staged.value) {
    if (!next.some(t => t.name === tab.name)) forget(tab.name)
  }
  staged.value = next
  if (!quiet) shown.value = key
}
/** Artifacts whose stage has something waiting on the user (a page's errors, omp's comments):
 *  their tabs are marked. A stage says so again when it mounts. */
const needs = reactive(new Set<string>())
const locationRequest = shallowRef<{ folder: string, seq: number }>()
function browseParent(name: string) {
  locationRequest.value = { folder: parentOf(name), seq: (locationRequest.value?.seq ?? 0) + 1 }
  open('artifacts')
}

async function organize(action: ArtifactAction, name: string, destination?: string) {
  const file = props.session.sessionFile.value
  await props.session.organizeArtifact(action, name, destination)
  if (action !== 'move' || !destination || !file || file !== props.session.sessionFile.value) return
  for (const tab of staged.value) {
    const next = relocated(tab.name, name, destination)
    if (next === tab.name) continue
    if (needs.delete(tab.name)) needs.add(next)
    if (shown.value === tab.name) shown.value = next
    tab.name = next
    tab.path = artifactPath(file, next)
  }
}
async function close(name: string): Promise<void> {
  if (name.startsWith(BROWSER)) {
    const tab = browserTabs.value.find(t => browserKey(t.name) === name)
    if (tab) await closeBrowser(tab)
    return
  }
  const flush = props.session.artifactSaves.get(name)
  if (flush) {
    await flush()
    if (props.session.artifactSaves.has(name)) return
  }
  if (props.session.gitAction.value === name) {
    toast.add({ title: 'Wait for the Git operation to finish before closing.', color: 'warning' })
    return
  }
  if (drafts.has(name) && !await overlay.create(ConfirmModal, { destroyOnClose: true }).open({
    title: 'Discard unsent edits?',
    description: `${tabLook(name).title}. Local edits will be lost. Anything already on GitHub stays there.`,
    action: 'Discard',
  }).result) return
  if (name.startsWith(VIEW_TAB)) {
    if (shown.value === name) shown.value = undefined
    openViews.value = openViews.value.filter(k => VIEW_TAB + k !== name)
    return
  }
  forget(name)
  if (shown.value === name) {
    const next = shownAfterClose(staged.value, name)
    shown.value = undefined
    if (next) show(next)
  }
  staged.value = staged.value.filter(t => t.name !== name)
}
/** Closing other workspace tabs must not stop browser work. */
async function closeOthers(name: string): Promise<void> {
  for (const other of [...staged.value.map(t => t.name), ...viewTabs.value.map(v => VIEW_TAB + v.key)]) {
    if (other !== name) await close(other)
  }
}
const tabMenu = (name: string, path?: string): MenuItems => [
  [
    { label: 'Close', icon: 'i-lucide-x', onSelect: () => void close(name) },
    { label: 'Close the others', icon: 'i-lucide-copy-x', disabled: staged.value.length + viewTabs.value.length < 2, onSelect: () => closeOthers(name) },
  ],
  ...(path ? [[revealItem(path)]] : []),
]
function step(by: number): void {
  const next = stepTab([...staged.value.map(t => t.name), ...browserTabs.value.map(t => browserKey(t.name)), ...viewTabs.value.map(v => VIEW_TAB + v.key)], shown.value, by)
  if (next) show(next)
  else shown.value = undefined
}

let opening = 0
const git = sessionRepo(props.session).repo
async function openBound(kind: 'pull' | 'issue' | 'commit' | 'diff', arg: string, id: number, target?: PullTarget) {
  const cwd = props.session.gitFolder.value ?? props.session.target.cwd
  const g = git.github.value
  try {
    const known = target ?? (git.root.value && inside(git.root.value, cwd) !== undefined && g && 'info' in g ? repoTarget(git.root.value, g.info) : undefined)
    const location = await locateGit(git.run, cwd, kind, arg, known)
    if (id !== opening || !active.value) return
    const key = gitKey(kind, location)
    if (!locations.has(key)) locations.set(key, location)
    show(key)
    if (shown.value !== key) locations.delete(key)
  }
  catch (e) {
    if (id !== opening || !active.value) return
    if (kind === 'pull') open('git', 'git:pulls', id)
    toast.add({ title: 'Couldn’t open the GitHub tab', description: ghTrouble(e), color: 'error' })
  }
}

function open(v: SideView, arg?: string, seq = 0, lines?: [number, number], quiet = false, target?: PullTarget): void {
  if (!quiet) opening++
  if (v === 'artifact') {
    if (arg) show(arg, quiet)
    return
  }
  if (v === 'pull' && arg && locations.has(arg)) return show(arg)
  if (v === 'pull' || v === 'commit' || v === 'issue' || (v === 'diff' && (target || arg?.startsWith('c:') || arg?.startsWith('p:')))) {
    if (arg) void openBound(v, arg, opening, target)
    return
  }
  if (v === 'diff' || v === 'compare') {
    if (arg) show(`/${v}/${arg}`, quiet)
    return
  }
  if (v === 'plugin-view') {
    if (arg && pluginViews.byKey(arg)) show(VIEW_TAB + arg, quiet)
    return
  }
  // A browser row names its tab: show that tab while omp has it.
  if (v === 'browser' && arg && browserTabs.value.some(t => t.name === arg)) return show(browserKey(arg))
  // A live page (W34) names its block: its tab may be newer than the list.
  if (v === 'browser' && arg?.startsWith('#')) {
    void loadTabs().then(() => {
      const t = browserTabs.value.find(t => t.targetId === arg.slice(1))
      if (t) show(browserKey(t.name))
    })
  }
  if (v === 'outline' && arg) pick.value = { entryId: arg, seq }
  // `git:<what>` asks the Git view for a part or an action (`openGit`); a path shows that file.
  if (v === 'git' && arg?.startsWith('git:')) gitAsk.value = { what: arg.slice(4), seq }
  else if (v === 'git' && arg) gitPick.value = { path: arg, lines, seq }
  view.value = v
  shown.value = undefined
}

// Only the session in front follows requests; the others keep their own view. A request can
// come before this panel exists (it mounts when the sidebar first opens), so it is read on mount
// too, once: `viewHandled` keeps a later panel from replaying an old one. Each request is handled
// as it is made: two in one tick (a turn's first artifact and its second) would otherwise reach
// the panel as the second alone.
watch(() => ui.viewRequest.value?.seq, () => {
  const r = ui.viewRequest.value
  if (!r || r.seq <= viewHandled.seq || !active.value) return
  viewHandled.seq = r.seq
  if (r.source && r.arg) {
    sourceRequest.value = { name: r.arg, seq: r.seq }
    void nextTick(() => (sourceRequest.value = undefined))
  }
  open(r.view, r.arg, r.seq, r.lines, r.quiet, r.repo)
}, { immediate: true, flush: 'sync' })

/** What the panel's head names: the tab shown, or the view. */
const heading = computed((): { icon: string, class?: string, title: string } => {
  const key = shown.value
  if (!key) {
    const v = VIEWS.find(v => v.value === view.value) ?? VIEWS[0]!
    return { icon: v.icon, title: v.label }
  }
  return entries.value.find(e => e.key === key) ?? { icon: 'i-lucide-panel-right', title: '' }
})
// The strip: a click shows what it names, opening a folded panel; on the lit icon it folds.
const lit = (key: string | undefined, v?: View) => !folded.value && shown.value === key && (!v || view.value === v)
function pickView(v: View): void {
  if (lit(undefined, v)) ui.sidePanelOpen.value = false
  else {
    open(v)
    ui.sidePanelOpen.value = true
  }
}
function pickTab(key: string): void {
  opening++
  if (lit(key)) ui.sidePanelOpen.value = false
  else {
    show(key)
    ui.sidePanelOpen.value = true
  }
}
const pluginItems = computed((): DropdownMenuItem[] => pluginViews.views.value.map(v => ({
  label: v.title,
  icon: v.icon,
  description: v.plugin,
  onSelect: () => {
    open('plugin-view', v.key)
    ui.sidePanelOpen.value = true
  },
})))
const fileItems = computed<DropdownMenuItem[][]>(() => [
  staged.value.filter(t => !gitTab(t.name)).map(t => ({
    label: t.name,
    icon: t.name === shown.value ? 'i-lucide-check' : KIND_ICON[kindOf(t.name)],
    onSelect: () => show(t.name),
  })),
  [{ label: 'All artifacts', icon: 'i-lucide-shapes', onSelect: () => open('artifacts') }],
])
function fold(): void {
  root.value?.querySelector<HTMLElement>('.icon.on')?.focus({ preventScroll: true })
  ui.sidePanelOpen.value = false
}
/** The strip is one vertical toolbar: the arrow keys move along it. */
function stripKeys(e: KeyboardEvent): void {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
  const all = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('.icon')]
  // From the strip itself (it has the focus when the panel opens over the conversation), the one lit.
  const i = document.activeElement === e.currentTarget ? all.findIndex(b => b.classList.contains('on')) : all.indexOf(document.activeElement as HTMLElement)
  if (i < 0) return
  e.preventDefault()
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length
  all[next]?.focus()
}

// Keys for the sidebar the user sees (Settings › Shortcuts); they work while typing.
const root = useTemplateRef<HTMLElement>('root')
watch(() => props.floating, (over) => {
  // Not one of its icons: its tooltip would open over the panel, and stop a live page there.
  if (over && !root.value?.contains(document.activeElement)) root.value?.querySelector<HTMLElement>('.strip')?.focus({ preventScroll: true })
}, { flush: 'post' })
const here = () => !folded.value && hasTabs.value
const whileHere = (fn: () => void) => ({ usingInput: true, handler: () => here() && fn() })
defineShortcuts(chordMap('Sidebar', {
  sideNext: whileHere(() => step(1)),
  sidePrev: whileHere(() => step(-1)),
  sideClose: whileHere(() => shown.value && void close(shown.value)),
  stageWide: whileHere(() => shown.value && (ui.stageWide.value = !ui.stageWide.value)),
}))
</script>

<template>
  <div
    ref="root"
    class="ctx"
    :class="{ folded }"
  >
    <div
      class="pane"
      :inert="folded"
    >
      <header
        class="vhead"
        @keydown.esc.stop="fold"
      >
        <UIcon
          :name="heading.icon"
          class="size-4 shrink-0"
          :class="heading.class"
        />
        <UDropdownMenu
          v-if="shown && !shown.startsWith('/')"
          :items="fileItems"
          :content="{ align: 'start' }"
        >
          <button
            type="button"
            class="mx-2 flex min-w-0 flex-1 items-center gap-1 text-sm font-semibold text-highlighted hover:text-primary"
            :title="shown"
            :aria-label="`Switch artifact, ${shown}`"
          >
            <span class="truncate">{{ shown }}</span>
            <UIcon
              name="i-lucide-chevron-down"
              class="size-3.5 shrink-0 text-muted"
            />
          </button>
        </UDropdownMenu>
        <h2
          v-else
          class="min-w-0 flex-1 truncate text-sm font-semibold text-highlighted"
          :title="heading.title"
        >
          {{ heading.title }}
        </h2>
        <UTooltip :text="pinLabel">
          <UButton
            icon="i-lucide-pin"
            size="sm"
            :color="ui.pinDetails.value ? 'primary' : 'neutral'"
            variant="ghost"
            aria-label="Keep details open in new conversations"
            :aria-pressed="ui.pinDetails.value"
            @click="ui.pinDetails.value = !ui.pinDetails.value"
          />
        </UTooltip>
        <UTooltip
          v-if="shown"
          :text="ui.stageWide.value ? 'Back beside the conversation' : 'Use the whole width'"
          :kbds="kbds('stageWide')"
        >
          <UButton
            :icon="ui.stageWide.value ? 'i-lucide-minimize-2' : 'i-lucide-maximize-2'"
            size="sm"
            color="neutral"
            variant="ghost"
            :aria-label="ui.stageWide.value ? 'Back beside the conversation' : 'Use the whole width'"
            :aria-pressed="ui.stageWide.value"
            @click="ui.stageWide.value = !ui.stageWide.value"
          />
        </UTooltip>
        <!-- Beside the conversation, the header's button folds it. Over it, that one is covered. -->
        <UTooltip
          v-if="floating || ui.stageWide.value"
          text="Hide details"
          :kbds="kbds('details')"
        >
          <UButton
            icon="i-lucide-panel-right-close"
            size="sm"
            color="neutral"
            variant="ghost"
            aria-label="Hide details"
            @click="fold"
          />
        </UTooltip>
      </header>

      <template
        v-for="a in staged"
        :key="a.name"
      >
        <ArtifactStage
          v-if="!gitTab(a.name)"
          v-show="shown === a.name"
          class="min-h-0 flex-1"
          :session="session"
          :name="a.name"
          :path="a.path"
          :place="a.place!"
          :source-request="sourceRequest?.name === a.name ? sourceRequest.seq : undefined"
          :active="!folded && shown === a.name"
          @parent="browseParent(a.name)"
          @needs="on => (on ? needs.add(a.name) : needs.delete(a.name))"
        />
        <!-- A Git tab scrolls itself, what it is and its actions kept at the top (W47 §3.2, W49). -->
        <div
          v-else
          v-show="shown === a.name"
          class="body git-body"
        >
          <GitBoundTab
            v-if="locations.has(a.name)"
            :name="a.name"
            :location="locations.get(a.name)!"
            :session="session"
            :active="session.gitVisible.value === a.name"
            @look="l => looks.set(a.name, l)"
            @needs="on => (on ? needs.add(a.name) : needs.delete(a.name))"
            @created="(n, target, missing) => created(a.name, n, target, missing)"
            @recovered="locations.get(a.name)!.missing = undefined"
          />
          <GitCompareTab
            v-else-if="gitTab(a.name)?.kind === 'compare'"
            :session="session"
            :git-ref="gitTab(a.name)!.arg"
            :active="shown === a.name"
          />
          <GitDiffTab
            v-else-if="gitTab(a.name)?.kind === 'diff'"
            :session="session"
            :where="diffOf(gitTab(a.name)!.arg).where"
            :path="diffOf(gitTab(a.name)!.arg).path"
            :active="shown === a.name"
          />
        </div>
      </template>
      <div
        v-for="t in browserTabs"
        v-show="shown === browserKey(t.name)"
        :key="t.name"
        v-fade-edges
        class="body"
      >
        <BrowserTabView
          :tab="t"
          :shot="session.browser.value.shots[t.name]"
          :handle="session.handle.value"
          :active="lit(browserKey(t.name)) && visibility === 'visible'"
          @reveal="emit('reveal', $event)"
        />
      </div>
      <PluginViewStage
        v-for="v in viewTabs"
        v-show="shown === VIEW_TAB + v.key"
        :key="v.key"
        class="min-h-0 flex-1"
        :session="session"
        :view="v"
      />
      <div
        v-show="!shown"
        class="flex min-h-0 flex-1 flex-col"
      >
        <div
          v-if="visited.has('overview')"
          v-show="view === 'overview'"
          v-fade-edges
          class="body"
        >
          <OverviewPanel
            :session="session"
            :active="lit(undefined, 'overview') && visibility === 'visible'"
          />
        </div>
        <div
          v-if="visited.has('agents')"
          v-show="view === 'agents'"
          v-fade-edges
          class="body"
        >
          <AgentsPanel :session="session" />
        </div>
        <!-- The terminal scrolls itself (plans/W41-terminal.md). -->
        <div
          v-if="visited.has('terminal')"
          v-show="view === 'terminal'"
          class="body term-body"
        >
          <TerminalPanel :session="session" />
        </div>
        <div
          v-if="visited.has('artifacts')"
          v-show="view === 'artifacts'"
          v-fade-edges
          class="body"
        >
          <ArtifactsPanel
            :session="session"
            :organize="organize"
            :location="locationRequest"
            :active="!folded && !shown && view === 'artifacts'"
            @open="open('artifact', $event.name)"
          />
        </div>
        <div
          v-if="visited.has('outline')"
          v-show="view === 'outline'"
          v-fade-edges
          class="body"
        >
          <OutlinePanel
            :session="session"
            :pick="pick"
          />
        </div>
        <div
          v-if="visited.has('browser')"
          v-show="view === 'browser'"
          v-fade-edges
          class="body"
        >
          <BrowserPanel :session="session" />
        </div>
        <div
          v-if="visited.has('loaded')"
          v-show="view === 'loaded'"
          v-fade-edges
          class="body"
        >
          <LoadedPanel :session="session" />
        </div>
        <div
          v-if="visited.has('memory')"
          v-show="view === 'memory'"
          v-fade-edges
          class="body"
        >
          <MemoryPanel :session="session" />
        </div>
        <div
          v-if="visited.has('git')"
          v-show="view === 'git'"
          class="body git-body"
        >
          <GitPanel
            :session="session"
            :pick="gitPick"
            :ask="gitAsk"
            @reveal="emit('reveal', $event)"
          />
        </div>
      </div>
    </div>

    <nav
      class="strip"
      role="toolbar"
      tabindex="-1"
      aria-orientation="vertical"
      aria-label="What the panel shows"
      @keydown="stripKeys"
      @keydown.esc.stop="fold"
    >
      <UTooltip
        v-for="v in VIEWS"
        :key="v.value"
        :text="v.label"
        :kbds="v.key ? kbds(v.key) : undefined"
        :content="{ side: 'left' }"
      >
        <button
          type="button"
          class="icon"
          :class="{ 'on': lit(undefined, v.value), 'group-start': v.value === 'loaded' || v.value === 'browser' }"
          :aria-label="v.label"
          :aria-pressed="lit(undefined, v.value)"
          @click="pickView(v.value)"
        >
          <UIcon
            :name="v.icon"
            class="size-4"
          />
        </button>
      </UTooltip>
      <UDropdownMenu
        v-if="pluginItems.length"
        :items="pluginItems"
        :content="{ side: 'left', align: 'start' }"
      >
        <button
          type="button"
          class="icon"
          aria-label="Views from plugins"
          title="Views from plugins"
        >
          <UIcon
            name="i-lucide-puzzle"
            class="size-4"
          />
        </button>
      </UDropdownMenu>
      <template v-if="hasTabs">
        <span
          class="sep"
          role="separator"
        />
        <div class="strip-tabs">
          <UPopover
            v-for="e in entries"
            :key="e.key"
            mode="hover"
            :open-delay="120"
            :close-delay="150"
            :content="{ side: 'left', sideOffset: 6 }"
            :ui="{ content: 'strip-tab-label' }"
          >
            <button
              v-menu="e.menu"
              type="button"
              class="icon"
              :class="{ on: lit(e.key) }"
              :aria-label="`${e.title}${e.word ? `, ${e.word}` : ''}`"
              :aria-pressed="lit(e.key)"
              @click="pickTab(e.key)"
              @keydown.delete.prevent="close(e.key)"
            >
              <span class="relative flex">
                <UIcon
                  :name="e.icon"
                  class="size-4"
                  :class="e.class"
                />
                <span
                  v-if="needs.has(e.key) || drafts.has(e.key) || session.gitFailures.has(e.key)"
                  class="mark"
                />
              </span>
            </button>
            <template #content>
              <div
                v-menu="e.menu"
                class="tab-label"
              >
                <div class="min-w-0">
                  <p class="truncate text-sm text-highlighted">
                    {{ e.title }}
                  </p>
                  <p
                    v-if="e.word"
                    class="truncate text-xs text-dimmed"
                  >
                    {{ e.word }}
                  </p>
                </div>
                <UButton
                  icon="i-lucide-x"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  :aria-label="`Close ${e.title}`"
                  @click="close(e.key)"
                />
              </div>
            </template>
          </UPopover>
        </div>
      </template>
    </nav>
  </div>
</template>

<style scoped>
/* The pane and the strip side by side; the shell anchors this to the window's right edge, so the
   pane folds by the column closing over it (app.vue, main.css). */
.ctx { display: flex; }
.pane { display: flex; flex: 1; min-width: 0; flex-direction: column; transition: opacity .15s ease-out; }
.ctx.folded .pane { opacity: 0; }
.vhead { display: flex; align-items: center; min-height: 42px; padding: 6px 4px 6px 14px; }
.vhead h2 { margin-inline: 8px; }
.body { min-height: 0; flex: 1; overflow-y: auto; padding: 0 14px 16px; }
.term-body { display: flex; flex-direction: column; overflow: hidden; padding-bottom: 10px; }
/* The Git view scrolls its changes itself, so its commit box can stay at the foot (W45). */
.git-body { display: flex; flex-direction: column; overflow: hidden; padding: 0; }
/* The strip (W58 §3.3): on the ground, no border; the views at the top, the tabs under them
   scroll when there are more than the height holds. */
.strip, .strip-tabs { display: flex; flex-direction: column; align-items: center; gap: 2px; overflow-y: auto; scrollbar-width: none; }
.strip { flex: none; width: 40px; padding: 5px 0; outline: none; }
.strip-tabs { flex: 1; min-height: 32px; width: 100%; }
.icon { position: relative; display: grid; flex: none; place-items: center; width: 32px; height: 32px; border-radius: 9px; color: var(--ui-text-muted); transition: background-color .15s ease-out, color .15s ease-out; }
.icon.group-start { margin-top: 10px; }
.icon:hover { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
.icon.on { color: var(--ui-text-highlighted); background: color-mix(in srgb, var(--ui-primary) 12%, transparent); }
.icon.on::before { content: ''; position: absolute; right: -3px; width: 3px; height: 14px; border-radius: 2px; background: var(--ui-primary); }
@media (prefers-reduced-motion: reduce) { .icon, .pane { transition: none; } }
.icon:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.sep { flex: none; width: 18px; height: 1px; margin: 5px 0; background: var(--ui-border); }
/* A delayed hover can otherwise cover the first item of the tab's right-click menu. */
:global(body:has([role="menu"][data-state="open"]) .strip-tab-label) { visibility: hidden; }
.tab-label { display: flex; align-items: center; gap: 8px; max-width: 280px; padding: 4px 4px 4px 10px; }
/* Something waits on the user: on the icon. */
.mark { position: absolute; top: -2px; right: -3px; width: 6px; height: 6px; border-radius: 50%; background: var(--ui-warning); }
</style>
