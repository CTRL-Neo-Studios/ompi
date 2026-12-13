<script setup lang="ts">
// The right sidebar for one session (plans/W12-focus.md §3.2, plans/W20-sidebar-tabs.md): one
// thing at a time, in tabs. The first tab is a view, named with a menu of the others; each
// artifact opened gets a tab of its own, its stage, kept as left until closed; each browser tab
// omp has open gets one too, there while omp keeps it. The strip of tabs shows only while there
// is such a tab; without one the header is the view's menu alone. Views open from what they are
// about (`openView`): a part of the live line, a tool row, an artifact card, `/tree`, the
// palette. A view or a stage stays mounted once shown, so going back to it doesn't load it
// again. The shell sizes the sidebar to the view shown, or to the stage's width while there is a
// strip (app.vue), so the panel says which. Usage is its own dialog.
import type { DropdownMenuItem } from '@nuxt/ui'
import type { BrowserTab, Session } from '~/composables/useSession'
import { viewHandled } from '~/composables/useUi'
import type { DiffWhere, SideView } from '~/composables/useUi'
import { KIND_ICON, artifactPath, kindOf, titleOf } from '~/utils/omp/artifacts'
import { chordMap, kbds } from '~/utils/shortcuts'
import { openArtifact, shownAfterClose, stepTab } from '~/utils/side-tabs'
import type { OpenArtifact } from '~/utils/side-tabs'
import { revealItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import type { IssueState, PullState } from '~/utils/omp/repo'
import { baseName } from '~/utils/paths'
import ConfirmModal from '~/components/ConfirmModal.vue'

const props = defineProps<{ session: Session }>()
const emit = defineEmits<{ reveal: [entryId: string], view: [view: SideView] }>()
const ui = useUi()
const overlay = useOverlay()
const tabs = useTabs()

type View = Exclude<SideView, 'artifact' | 'plugin-view'>
const VIEWS: { value: View, label: string, icon: string }[] = [
  { value: 'overview', label: 'Session', icon: 'i-lucide-activity' },
  { value: 'agents', label: 'Agents', icon: 'i-lucide-bot' },
  { value: 'artifacts', label: 'Artifacts', icon: 'i-lucide-shapes' },
  { value: 'outline', label: 'Outline', icon: 'i-lucide-list-tree' },
  { value: 'browser', label: 'Browser', icon: 'i-lucide-globe' },
  { value: 'loaded', label: 'Loaded', icon: 'i-lucide-layers' },
  { value: 'memory', label: 'Memory', icon: 'i-lucide-brain-circuit' },
  { value: 'git', label: 'Git', icon: 'i-lucide-git-compare' },
  { value: 'terminal', label: 'Terminal', icon: 'i-lucide-square-terminal' },
]
const view = ref<View>('overview')
/** The artifacts open in tabs, in the order opened. */
const staged = ref<OpenArtifact[]>([])
/** The tab shown: an artifact's name or a browser tab's key; none, the view's. */
const shown = ref<string>()
/** Counts each showing, so the cap closes the tab shown longest ago. */
let showings = 0
/** A browser tab's key: a `/` can't be in an artifact's name, so the two never meet. */
const BROWSER = '/browser/'
const browserKey = (name: string) => BROWSER + name
/** A plugin view's tab key (plans/W24-creator-mode.md §3.4): `/view/<plugin>/<id>`. */
const VIEW_TAB = '/view/'
const pluginViews = usePluginViews()
/** The plugin views open in tabs, by their `<plugin>/<id>`, in the order opened. */
const openViews = ref<string[]>([])
const viewTabs = computed(() => openViews.value.flatMap(k => pluginViews.byKey(k) ?? []))

/** A Git tab's key (plans/W47-pull-requests.md §3.6, plans/W49-more-in-tabs.md §3.4):
 *  `/pull/<n>` or `/pull/new`, `/commit/<sha>`, `/diff/<where>/<path>`, `/issue/<n>`. They sit in
 *  `staged` with the artifacts, so they share their cap, order and keys (W47.D4, W49.D2). */
const GIT_TAB = /^\/(pull|commit|diff|issue)\/(.+)$/s
const gitTab = (key: string) => {
  const m = GIT_TAB.exec(key)
  return m ? { kind: m[1] as 'pull' | 'commit' | 'diff' | 'issue', arg: m[2]! } : undefined
}
const PULL = '/pull/'
const pullNumber = (key: string) => (key.startsWith(PULL) ? Number(key.slice(PULL.length)) || undefined : undefined)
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
  if (!t) return { icon: KIND_ICON[kindOf(key)], class: '', title: titleOf(key) }
  const l = looks.get(key)
  if (t.kind === 'pull') {
    const n = pullNumber(key)
    return { ...PULL_ICON[n ? (l?.state as PullState | undefined) ?? 'open' : 'new'], title: n ? `#${n} ${l?.title ?? ''}`.trim() : 'New pull request' }
  }
  if (t.kind === 'issue') return { ...ISSUE_ICON[(l?.state as IssueState | undefined) ?? 'open'], title: `#${t.arg} ${l?.title ?? ''}`.trim() }
  if (t.kind === 'commit') return { icon: 'i-lucide-git-commit-horizontal', class: '', title: `${t.arg.slice(0, 7)} ${l?.title ?? ''}`.trim(), word: 'commit' }
  const d = diffOf(t.arg)
  return { icon: 'i-lucide-file-diff', class: '', title: `${baseName(d.path)} · ${WHERE(d.where)}`, word: d.path }
}
/** The new request's draft has text: closing its tab asks first (W47 §3.3). */
const newDirty = ref(false)
/** The new request was created: its tab becomes the request's. */
function created(n: number): void {
  const key = PULL + n
  newDirty.value = false
  if (staged.value.some(t => t.name === key)) staged.value = staged.value.filter(t => t.name !== `${PULL}new`)
  else staged.value = staged.value.map(t => (t.name === `${PULL}new` ? { ...t, name: key } : t))
  shown.value = key
}
/** omp's browser tabs now (§3.3): read when a turn settles and after each browser result, which
 *  may have opened or closed one. */
const browserTabs = ref<BrowserTab[]>([])
async function loadTabs(): Promise<void> {
  const s = props.session
  if (!s.caps.value.browser || s.handle.value === undefined) return
  browserTabs.value = await s.browserTabs().catch(() => browserTabs.value)
}
watch([() => props.session.settled.value, () => props.session.caps.value.browser, () => props.session.browser.value.results], () => void loadTabs(), { immediate: true })
// A tab omp closed leaves the strip; if it was shown, the view shows.
watch(browserTabs, (list) => {
  if (shown.value?.startsWith(BROWSER) && !list.some(t => browserKey(t.name) === shown.value)) shown.value = undefined
})
/** A browser tab's label: its title, led by omp's name for it where another tab has the same. */
function browserLabel(t: BrowserTab): string {
  if (!t.title) return t.name
  return browserTabs.value.some(o => o !== t && o.title === t.title) ? `${t.name} · ${t.title}` : t.title
}

const strip = computed(() => staged.value.length > 0 || browserTabs.value.length > 0 || viewTabs.value.length > 0)
const pick = ref<{ entryId: string, seq: number }>()
/** The file `Show in Git` asked for, by its absolute path, and lines to pick out in its diff. */
const gitPick = ref<{ path: string, lines?: [number, number], seq: number }>()
/** What the palette or another view asked the Git view for (`openGit`). */
const gitAsk = ref<{ what: string, seq: number }>()
const visited = reactive(new Set<View>())
watch(view, v => visited.add(v), { immediate: true })
// With a strip every tab has the stage's width (W20.D3), so the strip stays put under the pointer.
watch(() => (strip.value ? 'artifact' : view.value), v => emit('view', v), { immediate: true })
// The whole width is the strip's; it ends with the strip.
watch(strip, (on) => {
  if (!on) ui.stageWide.value = false
})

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
  staged.value = openArtifact(staged.value, { name: key, path: gitTab(key) ? '' : artifactPath(file!, key) }, ++showings, quiet ? shown.value : undefined)
  if (!quiet) shown.value = key
}
/** Artifacts whose stage has something waiting on the user (a page's errors, omp's comments):
 *  their tabs are marked. A stage says so again when it mounts. */
const needs = reactive(new Set<string>())
/** Close an artifact's or a Git tab. omp's browser tabs are omp's to close (W20.D6). */
async function close(name: string): Promise<void> {
  if (name === `${PULL}new` && newDirty.value && !(await overlay.create(ConfirmModal, { destroyOnClose: true }).open({ title: 'Throw the new pull request away?', description: 'What you wrote for it goes.', action: 'Throw away' }).result)) return
  if (name.startsWith(VIEW_TAB)) {
    if (shown.value === name) shown.value = undefined
    openViews.value = openViews.value.filter(k => VIEW_TAB + k !== name)
    return
  }
  needs.delete(name)
  looks.delete(name)
  if (name === `${PULL}new`) newDirty.value = false
  if (shown.value === name) {
    const next = shownAfterClose(staged.value, name)
    shown.value = undefined
    if (next) show(next)
  }
  staged.value = staged.value.filter(t => t.name !== name)
}
/** Close every artifact and plugin view tab but `name`; omp's browser tabs stay (W20.D6). */
function closeOthers(name: string): void {
  for (const other of [...staged.value.map(t => t.name), ...viewTabs.value.map(v => VIEW_TAB + v.key)]) {
    if (other !== name) void close(other)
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

function open(v: SideView, arg?: string, seq = 0, lines?: [number, number], quiet = false): void {
  if (v === 'artifact') {
    if (arg) show(arg, quiet)
    return
  }
  if (v === 'pull' || v === 'commit' || v === 'diff' || v === 'issue') {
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
  if (!r || r.seq <= viewHandled.seq || tabs.activeSession.value !== props.session) return
  viewHandled.seq = r.seq
  open(r.view, r.arg, r.seq, r.lines, r.quiet)
}, { immediate: true, flush: 'sync' })

const current = computed(() => VIEWS.find(v => v.value === view.value) ?? VIEWS[0]!)
const menu = computed((): DropdownMenuItem[][] => [
  VIEWS.map(v => ({ label: v.label, icon: v.icon, type: 'checkbox' as const, checked: view.value === v.value, onSelect: () => open(v.value) })),
  pluginViews.views.value.map(v => ({ label: v.title, icon: v.icon, description: v.plugin, onSelect: () => open('plugin-view', v.key) })),
])
// The view's tab opens its menu while it is shown; while an artifact's is, it shows the view.
const menuOpen = ref(false)
function onMenu(open: boolean): void {
  if (open && shown.value) shown.value = undefined
  else menuOpen.value = open
}

// Keys for the sidebar the user sees (Settings › Shortcuts); they work while typing.
const root = useTemplateRef<HTMLElement>('root')
const here = () => tabs.activeSession.value === props.session && !!root.value?.offsetParent && strip.value
const whileHere = (fn: () => void) => ({ usingInput: true, handler: () => here() && fn() })
defineShortcuts(chordMap('Sidebar', {
  sideNext: whileHere(() => step(1)),
  sidePrev: whileHere(() => step(-1)),
  sideClose: whileHere(() => shown.value && !shown.value.startsWith(BROWSER) && void close(shown.value)),
  stageWide: whileHere(() => (ui.stageWide.value = !ui.stageWide.value)),
}))
</script>

<template>
  <div
    ref="root"
    class="flex h-full min-h-0 flex-col"
  >
    <header class="vhead">
      <UDropdownMenu
        :items="menu"
        :content="{ align: 'start' }"
        :open="menuOpen"
        @update:open="onMenu"
      >
        <UButton
          :label="current.label"
          :icon="current.icon"
          :trailing-icon="strip && shown ? undefined : 'i-lucide-chevron-down'"
          size="sm"
          color="neutral"
          :variant="strip && !shown ? 'soft' : 'ghost'"
          class="shrink-0"
          :aria-label="strip && shown ? `Show ${current.label}` : 'Choose what the panel shows'"
        />
      </UDropdownMenu>
      <div
        v-if="strip"
        class="strip"
        role="tablist"
        aria-label="Open tabs"
      >
        <div
          v-for="a in staged"
          :key="a.name"
          v-menu="() => tabMenu(a.name, a.path || undefined)"
          class="side-tab"
          :class="{ on: shown === a.name }"
          :title="needs.has(a.name) ? `${tabLook(a.name).title} · waiting on you` : tabLook(a.name).word ? `${tabLook(a.name).title} · ${tabLook(a.name).word}` : tabLook(a.name).title"
        >
          <button
            type="button"
            role="tab"
            class="pick"
            :aria-selected="shown === a.name"
            @click="show(a.name)"
          >
            <span class="relative flex shrink-0">
              <UIcon
                :name="tabLook(a.name).icon"
                class="size-3.5"
                :class="tabLook(a.name).class"
              />
              <span
                v-if="needs.has(a.name)"
                class="mark"
              />
            </span>
            <span class="min-w-0 truncate">{{ tabLook(a.name).title }}</span>
            <span
              v-if="needs.has(a.name)"
              class="sr-only"
            >, waiting on you</span>
          </button>
          <UButton
            icon="i-lucide-x"
            size="xs"
            color="neutral"
            variant="ghost"
            class="tab-close"
            :aria-label="`Close ${tabLook(a.name).title}`"
            @click="close(a.name)"
          />
        </div>
        <div
          v-for="t in browserTabs"
          :key="t.name"
          class="side-tab"
          :class="{ on: shown === browserKey(t.name) }"
          :title="`${browserLabel(t)} · omp's browser tab`"
        >
          <button
            type="button"
            role="tab"
            class="pick pe-2!"
            :aria-selected="shown === browserKey(t.name)"
            @click="show(browserKey(t.name))"
          >
            <UIcon
              name="i-lucide-globe"
              class="size-3.5 shrink-0"
            />
            <span class="min-w-0 truncate">{{ browserLabel(t) }}</span>
          </button>
        </div>
        <div
          v-for="v in viewTabs"
          :key="v.key"
          v-menu="() => tabMenu(VIEW_TAB + v.key)"
          class="side-tab"
          :class="{ on: shown === VIEW_TAB + v.key }"
          :title="`${v.title} · ${v.plugin}`"
        >
          <button
            type="button"
            role="tab"
            class="pick"
            :aria-selected="shown === VIEW_TAB + v.key"
            @click="show(VIEW_TAB + v.key)"
          >
            <UIcon
              :name="v.icon"
              class="size-3.5 shrink-0"
            />
            <span class="min-w-0 truncate">{{ v.title }}</span>
          </button>
          <UButton
            icon="i-lucide-x"
            size="xs"
            color="neutral"
            variant="ghost"
            class="tab-close"
            :aria-label="`Close ${v.title}`"
            @click="close(VIEW_TAB + v.key)"
          />
        </div>
      </div>
      <span
        v-else
        class="flex-1"
      />
      <UTooltip
        v-if="strip"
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
      <UButton
        icon="i-lucide-x"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Close the panel"
        title="Close the panel"
        @click="ui.sidePanelOpen.value = false"
      />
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
        :active="shown === a.name"
        @needs="on => (on ? needs.add(a.name) : needs.delete(a.name))"
      />
      <!-- A Git tab scrolls itself, what it is and its actions kept at the top (W47 §3.2, W49). -->
      <div
        v-else
        v-show="shown === a.name"
        class="body git-body"
      >
        <GitPull
          v-if="pullNumber(a.name)"
          :session="session"
          :number="pullNumber(a.name)!"
          :active="shown === a.name"
          @look="l => looks.set(a.name, l)"
          @needs="on => (on ? needs.add(a.name) : needs.delete(a.name))"
        />
        <GitPullNew
          v-else-if="a.name === `${PULL}new`"
          :session="session"
          @dirty="on => (newDirty = on)"
          @created="created"
        />
        <GitCommit
          v-else-if="gitTab(a.name)?.kind === 'commit'"
          :session="session"
          :sha="gitTab(a.name)!.arg"
          :active="shown === a.name"
          @look="l => looks.set(a.name, l)"
        />
        <GitDiffTab
          v-else-if="gitTab(a.name)?.kind === 'diff'"
          :session="session"
          :where="diffOf(gitTab(a.name)!.arg).where"
          :path="diffOf(gitTab(a.name)!.arg).path"
          :active="shown === a.name"
        />
        <GitIssue
          v-else
          :session="session"
          :number="Number(gitTab(a.name)!.arg)"
          :active="shown === a.name"
          @look="l => looks.set(a.name, l)"
          @needs="on => (on ? needs.add(a.name) : needs.delete(a.name))"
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
        :active="shown === browserKey(t.name)"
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
        <OverviewPanel :session="session" />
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
</template>

<style scoped>
/* Inset like the body, so the view menu and the close button sit clear of the window's edge and its
   rounded corner. */
.vhead { display: flex; align-items: center; gap: 4px; padding: 6px 12px 10px 8px; }
.body { min-height: 0; flex: 1; overflow-y: auto; padding: 0 14px 16px; }
.term-body { display: flex; flex-direction: column; overflow: hidden; padding-bottom: 10px; }
/* The Git view scrolls its changes itself, so its commit box can stay at the foot (W45). */
.git-body { display: flex; flex-direction: column; overflow: hidden; padding: 0; }
/* The tab shown keeps its whole name; the others give way, down to their icons, then the strip
   scrolls (W20.D8). */
.strip { display: flex; flex: 1; min-width: 0; gap: 2px; overflow-x: auto; scrollbar-width: none; }
.side-tab { display: flex; flex: 0 1 auto; align-items: center; min-width: 34px; max-width: 180px; border-radius: 6px; font-size: 13px; color: var(--ui-text-muted); transition: background-color .15s ease-out, color .15s ease-out; }
.side-tab:hover { background: var(--ui-bg-elevated); color: var(--ui-text); }
.side-tab.on { flex: none; max-width: 60%; background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
.pick { display: flex; flex: 1; min-width: 0; align-items: center; gap: 6px; padding: 4px 4px 4px 10px; text-align: left; }
.pick:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; border-radius: 6px; }
/* Something waits on the user: on the icon, so it shows on a tab shrunk to its icon too. */
.mark { position: absolute; top: -2px; right: -3px; width: 6px; height: 6px; border-radius: 50%; background: var(--ui-warning); }
.tab-close { display: none; }
.side-tab:hover .tab-close, .side-tab.on .tab-close, .side-tab:focus-within .tab-close { display: inline-flex; }
</style>
