<script setup lang="ts">
// The left sidebar, directly on the window's ground (UI-OVERHAUL §3): the most recently active
// projects (as many as Settings › Appearance › Sidebar says, plus any with a session open; Home
// has the rest), each a folder of its conversations, one row each however many files hold it,
// none indented (plans/W29 §3.1), Usage at the foot. New session, Search, Home and Settings are
// in the top row (plans/W60 §3.4). Session marks match the open tabs.
import type { DropdownMenuItem } from '@nuxt/ui'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { NO_PROJECT } from '~/composables/useWorkspaces'
import { projectPaths } from '~/utils/projects'
import type { Workspace } from '~/composables/useWorkspaces'
import { host } from '~/utils/omp/host'
import type { SessionMeta } from '~/utils/omp/types'
import { UDropdownMenu, UTooltip } from '#components'
import DeleteVersionsModal from '~/components/DeleteVersionsModal.vue'
import LabelModal from '~/components/LabelModal.vue'
import { Bare } from '~/utils/bare'
import { background, errorText } from '~/utils/background'
import { conversations, shortAgo, sidebarPage, sizeText } from '~/utils/sessions'
import type { SessionNode } from '~/utils/sessions'
import { vMenu } from '~/utils/menus'
import { unread } from '~/composables/useNotifier'
import { sessionSignal } from '~/utils/notify'
import type { SessionSignal } from '~/utils/notify'

const tabs = useTabs()
const ws = useWorkspaces()
const ui = useUi()
const { settings } = useSettings()
const drop = useDropRouter()
const toast = useToast()
const report = useReport()()
const create = useNewProject()

const SHOWN_PER_WORKSPACE = 8
/** Rows each "Show more" adds: a project with thousands of sessions mounted at once froze the
 *  window for seconds (PERFORMANCE.md, startup-5000). */
const MORE_STEP = 100
const { need: needsOmp, running: gettingOmp } = useOmpSetup()
const recheckAction = computed(() => [{ label: 'Check again', color: 'neutral' as const, variant: 'outline' as const, size: 'xs' as const, loading: ws.loading.value, onClick: () => void ws.recheck() }])
/** How many top-level sessions each project lists, when more than SHOWN_PER_WORKSPACE. */
const limits = ref<Record<string, number>>({})
/** Sessions whose copies are listed under them, by the shown file. */
const showCopies = ref<Record<string, boolean>>({})
const folded = useLocalStorage<Record<string, boolean>>('ompi:folded-projects', {})
/** Re-rendered each minute so the "2h" labels stay right. */
const now = useNow({ interval: 60_000 })

/** Session files open in a view, keyed to the view. */
const openFiles = computed(() => {
  const out = new Map<string, string>()
  for (const t of tabs.tabs.value) {
    if (t.kind !== 'session') continue
    const f = tabs.sessionOf(t.id)?.sessionFile.value ?? t.target.file
    if (f) out.set(f, t.id)
  }
  return out
})

function open(s: SessionMeta, w: Workspace) {
  return tabs.openSession({ cwd: s.cwd, workspaceId: w.id, file: s.file, sessionId: s.id })
}

interface Row {
  meta: SessionMeta
  label: string | null
  /** Its conversation; absent on a copy listed under it. */
  node?: SessionNode
  /** How many other files hold this conversation; 0 on copy rows. */
  copies: number
  active: boolean
  signal?: SessionSignal
  destination: SessionMeta
  /** Agents working in it (the task tool's); they can outlast the turn that started them. */
  agents: number
}

/** The projects listed: the most recent ones, then any older one with a session open in a view,
 *  so the session in front never loses its row. No project is always available for one-offs. */
const listed = computed(() => {
  const all = ws.workspaces.value
  const n = settings.value.sidebar.projects
  const open = new Set(tabs.tabs.value.flatMap(t => (t.kind === 'session' ? [t.target.workspaceId] : [])))
  return all.filter((w, i) => i < n || open.has(w.id))
})

// Group history only when the index changes, not on every tab switch, fold or status update.
const groups = computed(() => [...listed.value, ...(ws.noProject.value ? [ws.noProject.value] : [])]
  .map(w => ({ w, roots: conversations(w.sessions) })))
const currentProject = computed(() => tabs.activeSession.value?.target.workspaceId)
const keep = computed(() => {
  const byProject = new Map<string, Set<string>>()
  for (const [file, id] of openFiles.value) {
    const s = tabs.sessionOf(id)
    if (!s || (id !== tabs.activeId.value && !s.dialogs.value.length && !s.pendingPlan.value && !tabs.liveStatus(file)?.needsInput)) continue
    const project = s.target.workspaceId
    let files = byProject.get(project)
    if (!files) byProject.set(project, files = new Set())
    files.add(file)
  }
  return byProject
})
const projects = computed(() =>
  groups.value.map(({ w, roots }) => {
    const limit = limits.value[w.id] ?? SHOWN_PER_WORKSPACE
    const shown = sidebarPage(roots, limit, keep.value.get(w.id))
    const state = (files: SessionMeta[]) => {
      let active = false
      let agents = 0
      let signal: SessionSignal | undefined
      let destination = files[0]!
      for (const meta of files) {
        const id = openFiles.value.get(meta.file)
        const view = id ? tabs.statusOf(id) : undefined
        if (id && id === tabs.activeId.value) active = true
        agents = Math.max(agents, view?.agents ?? 0)
        const next = sessionSignal(view, tabs.liveStatus(meta.file), unread.has(meta.file))
        // A collapsed copy may be the one asking or holding the unread reply.
        if (next && (!signal || (next === 'Needs you' && signal !== next) || (next === 'Working' && signal === 'Unread reply'))) {
          signal = next
          destination = meta
        }
      }
      return { active, agents, signal, destination }
    }
    // A row stands for every file of its conversation: it is current while any of them is open.
    const rows = (n: SessionNode): Row[] => {
      const listCopies = showCopies.value[n.meta.file]
      return [
        { meta: n.meta, label: n.label, node: n, copies: n.copies.length, ...state([n.meta, ...(listCopies ? [] : n.copies), ...n.versions]) },
        ...(listCopies ? n.copies.map(c => ({ meta: c, label: c.title, copies: 0, ...state([c]) })) : []),
      ]
    }
    const visible = shown.flatMap(rows)
    const current = currentProject.value === w.id
    let foldedSignal: SessionSignal | undefined
    if (folded.value[w.id]) {
      if (visible.some(r => r.signal === 'Needs you')) foldedSignal = 'Needs you'
      else if (visible.some(r => r.signal === 'Working')) foldedSignal = 'Working'
      else if (visible.some(r => r.signal === 'Unread reply')) foldedSignal = 'Unread reply'
    }
    return {
      w, current, rows: visible, foldedSignal,
      selectHeader: current && (folded.value[w.id] || !visible.some(r => r.active)),
      more: roots.length - shown.length, limit, fewer: limit > SHOWN_PER_WORKSPACE && roots.length > SHOWN_PER_WORKSPACE,
    }
  }),
)

const overlay = useOverlay()
async function rename(s: SessionMeta) {
  const name = await overlay.create(LabelModal, { destroyOnClose: true }).open({ title: 'Rename session', initial: s.title ?? '' })
  if (!name || name === s.title) return
  try {
    await tabs.renameSession(s, name)
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t rename the session', description: errorText(e), color: 'error' })
  }
}

/** The row asked to be deleted: a conversation goes with every file, a copy row alone. */
const confirmDelete = ref<Row>()
const deleteList = computed(() => {
  const r = confirmDelete.value
  return r ? [r.meta, ...(r.node ? [...r.node.copies, ...r.node.versions] : [])] : []
})
/** Files omp left in the folder of a conversation without a project, said before it goes. */
const deleteFiles = ref(0)
watch(confirmDelete, async (r) => {
  deleteFiles.value = 0
  if (r && ws.isNoProject(r.meta.cwd)) deleteFiles.value = await host.noProjectFiles(r.meta.cwd).catch(() => 0)
})
const deleteText = computed(() => {
  const r = confirmDelete.value
  const c = r?.node?.copies.length ?? 0
  const v = r?.node?.versions.length ?? 0
  const others = [c && (c === 1 ? 'copy' : `${c} copies`), v && (v === 1 ? 'earlier version' : `${v} earlier versions`)].filter(Boolean).join(' and ')
  const what = others ? `The conversation and its ${others}, ${sizeText(deleteList.value.reduce((t, s) => t + (s.bytes ?? 0), 0))},` : 'The conversation,'
  const n = deleteFiles.value
  if (r && ws.isNoProject(r.meta.cwd)) return `${what} its artifacts and its folder are deleted${n ? `, with ${n === 1 ? 'the file' : `the ${n} files`} omp wrote there` : ''}. This can't be undone.`
  if (!others) return 'The session file and its artifacts are removed from omp\'s session store. This can\'t be undone.'
  return `${what} are removed from omp's session store with their artifacts. This can't be undone.`
})
async function doDelete() {
  const files = deleteList.value
  confirmDelete.value = undefined
  try {
    for (const s of files) {
      const viewId = openFiles.value.get(s.file)
      if (viewId) {
        await tabs.close(viewId)
        if (tabs.tabs.value.some(t => t.id === viewId)) return
      }
      await ws.deleteSession(s.file)
    }
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t delete the session', description: errorText(e), color: 'error' })
  }
}

function sessionActions(r: Row, w: Workspace): DropdownMenuItem[][] {
  const s = r.meta
  const n = r.node
  const from = n?.forkedFrom
  const viewId = openFiles.value.get(s.file)
  const live = viewId ? tabs.sessionOf(viewId) : undefined
  const blocked = !!live?.readOnly.value
  return [
    [
      ...(s.ended === 'pending' || s.ended === 'interrupted'
        ? [{
            label: 'Resume interrupted work…',
            icon: 'i-lucide-play',
            disabled: !!live?.streaming.value || !!live?.controlBusy.value,
            onSelect: () => {
              const session = tabs.sessionFor(open(s, w))
              if (session) session.reviewRecovery.value = { file: s.file, id: s.id }
            },
          }]
        : []),
      { label: 'Rename', icon: 'i-lucide-pencil', disabled: blocked, onSelect: () => void rename(s) },
      { label: `Show in ${fileManager}`, icon: 'i-lucide-folder-search', onSelect: () => background(() => revealItemInDir(s.file), report) },
      ...(r.copies
        ? [{
            label: showCopies.value[s.file] ? 'Hide copies' : `Show ${r.copies === 1 ? '1 copy' : `${r.copies} copies`}`,
            icon: 'i-lucide-copy',
            onSelect: () => (showCopies.value[s.file] = !showCopies.value[s.file]),
          }]
        : []),
      ...(n?.versions.length
        ? [{
            label: 'Show versions',
            icon: 'i-lucide-list-tree',
            onSelect: () => {
              open(s, w)
              openView('outline')
            },
          }]
        : []),
      ...(from ? [{ label: `Forked from ${from.label ?? 'Untitled'}`, icon: 'i-lucide-git-fork', onSelect: () => open(from.meta, w) }] : []),
    ],
    // The session as a whole (plans/W50-sessions.md §3.2–3.4); a closed one's run in a
    // background omp (W50.D3).
    tools.items(s, n),
    [
      ...(live && !blocked ? [{ label: 'Move to a new worktree…', icon: 'i-lucide-git-branch-plus', onSelect: () => move.toWorktree(live) }] : []),
      { label: 'Move to another project…', icon: 'i-lucide-folder-input', disabled: blocked, onSelect: () => void tools.move(s) },
    ],
    [
      ...(n?.versions.length ? [{ label: 'Delete earlier versions…', icon: 'i-lucide-history', color: 'error' as const, onSelect: () => void overlay.create(DeleteVersionsModal, { destroyOnClose: true }).open({ file: s.file, versions: n.versions }) }] : []),
      { label: 'Delete', icon: 'i-lucide-trash', color: 'error', disabled: blocked, onSelect: () => (confirmDelete.value = r) },
    ],
  ]
}
const move = useMoveSession()
const tools = useSessionTools()
/** A closed session that stopped halfway, in a word and a sentence (W50 §3.5). */
const ENDED = {
  error: { word: 'Failed', why: 'Its last answer failed' },
  aborted: { word: 'Stopped', why: 'Its last answer was stopped' },
  interrupted: { word: 'Cut off', why: 'It stopped in the middle of its work' },
  pending: { word: 'No reply', why: 'Its last message has no answer' },
}

// A row's "…" menu and its copies tooltip are each a Reka popper tree with a portal, so they mount
// once the row is first hovered or focused, as on transcript messages (MessageItem's `arm`).
// Until then the button stands bare: same look and label; pointer and focus arrive before a click.
const armed = reactive(new Set<string>())
async function arm(file: string, e?: FocusEvent) {
  if (armed.has(file)) return
  armed.add(file)
  // Arming gives the "…" button a new parent, so Vue re-creates it: whoever tabbed onto it gets
  // the focus back on its replacement.
  const row = e?.currentTarget
  if (!(row instanceof HTMLElement) || !(e?.target instanceof Element) || !e.target.closest('.more')) return
  await nextTick()
  row.querySelector<HTMLElement>('.more')?.focus()
}

const projectMenu = useProjectMenu()
const overview = useProjectOverview()
function workspaceActions(w: Workspace): DropdownMenuItem[][] {
  if (w.id === NO_PROJECT) return [[{ label: 'New conversation', icon: 'i-lucide-plus', kbds: kbds('newConversation'), onSelect: () => background(newConversation, report) }], projectMenu(w)]
  return [
    [
      { label: 'New session', icon: 'i-lucide-plus', onSelect: () => background(() => newSessionIn(w), report) },
      { label: 'Project overview', icon: 'i-lucide-layout-dashboard', onSelect: () => { overview(w.id) } },
      { label: `Show in ${fileManager}`, icon: 'i-lucide-folder-search', onSelect: () => background(() => revealItemInDir(w.path), report) },
    ],
    projectMenu(w),
  ]
}

const root = useTemplateRef<HTMLElement>('root')
// Follow navigation, not incoming messages or a user's manual scroll.
watch([tabs.activeId, currentProject, ui.sidebarCollapsed], () => {
  root.value?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
}, { flush: 'post' })
let unregister: (() => void) | undefined
onMounted(() => {
  unregister = drop.register({
    el: () => root.value,
    priority: 1,
    onDrop: paths => create(paths),
  })
})
onBeforeUnmount(() => unregister?.())
</script>

<template>
  <nav
    aria-label="Sessions"
    class="side"
  >
    <div
      ref="root"
      class="flex min-h-0 flex-1 flex-col px-2 text-sm"
      :class="{ 'rounded-lg ring-2 ring-primary ring-inset': drop.hovered.value?.priority === 1 }"
    >
      <button
        v-if="needsOmp"
        type="button"
        class="mb-2 flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-warning hover:bg-elevated"
        @click="tabs.open({ kind: 'empty' })"
      >
        <UIcon
          :name="gettingOmp ? 'i-lucide-download' : 'i-lucide-triangle-alert'"
          class="size-4 shrink-0"
        />
        {{ gettingOmp ? 'Getting omp…' : needsOmp === 'install' ? 'omp isn’t installed' : 'omp is too old' }}
      </button>
      <UAlert
        v-else-if="ws.ompError.value"
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        title="omp isn't available"
        :description="ws.ompError.value"
        :actions="recheckAction"
        class="mb-2"
      />

      <div
        v-fade-edges
        class="-mx-2 min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2 pb-2"
      >
        <div
          v-if="ws.loading.value && !ws.sessions.value.length"
          class="flex flex-col gap-2 px-2"
        >
          <USkeleton
            v-for="i in 6"
            :key="i"
            class="h-5 w-full"
          />
        </div>

        <section
          v-for="p in projects"
          :key="p.w.id"
          :data-project="p.w.id === NO_PROJECT ? undefined : p.w.id"
          class="project-group"
          :class="{ current: p.current, standalone: p.w.id === NO_PROJECT }"
          :aria-label="p.w.name"
        >
          <div
            v-menu="() => workspaceActions(p.w)"
            class="row group"
          >
            <button
              type="button"
              class="item project"
              :class="{ on: p.selectHeader }"
              :aria-current="p.selectHeader ? 'page' : undefined"
              :title="p.w.id === NO_PROJECT ? 'One-off conversations, each in an empty folder of its own' : projectPaths(p.w).join('\n')"
              :aria-expanded="p.rows.length ? !folded[p.w.id] : undefined"
              @click="p.rows.length ? folded[p.w.id] = !folded[p.w.id] : background(() => newSessionIn(p.w), report)"
              @keydown.left.prevent="p.rows.length && (folded[p.w.id] = true)"
              @keydown.right.prevent="p.rows.length && (folded[p.w.id] = false)"
            >
              <ProjectMark
                :project="p.w"
                class="size-5! rounded-md! text-xs!"
              />
              <span class="truncate">{{ p.w.name }}</span>
              <UIcon
                v-if="p.rows.length"
                name="i-lucide-chevron-down"
                class="chevron size-3.5 shrink-0"
              />
              <SessionMark
                v-if="p.foldedSignal"
                :signal="p.foldedSignal"
                class="ms-auto"
              />
            </button>
            <button
              type="button"
              class="more start"
              :aria-label="p.w.id === NO_PROJECT ? 'New conversation without a project' : `New session in ${p.w.name}`"
              @click="background(() => newSessionIn(p.w), report)"
            >
              <UIcon
                name="i-lucide-plus"
                class="size-4"
              />
            </button>
            <UDropdownMenu
              :items="workspaceActions(p.w)"
              :content="{ align: 'start' }"
            >
              <button
                type="button"
                class="more"
                :aria-label="`Actions for ${p.w.name}`"
              >
                <UIcon
                  name="i-lucide-ellipsis"
                  class="size-4"
                />
              </button>
            </UDropdownMenu>
          </div>

          <div
            v-if="p.rows.length && !folded[p.w.id]"
            class="threads"
          >
            <div
              v-for="r in p.rows"
              :key="r.meta.file"
              v-menu="() => sessionActions(r, p.w)"
              class="row group"
              @pointerenter="arm(r.meta.file)"
              @focusin="arm(r.meta.file, $event)"
            >
              <button
                type="button"
                class="item thread"
                :class="{ on: r.active, marked: r.signal || r.meta.ended === 'error' }"
                :title="r.label || r.meta.lastPrompt || 'Untitled'"
                :aria-current="r.active ? 'page' : undefined"
                @click="open(r.destination, p.w)"
              >
                <span class="label flex items-center gap-1.5">
                  <span
                    class="truncate"
                    :class="{ 'font-medium text-highlighted': r.signal === 'Needs you' || r.signal === 'Unread reply' }"
                  >{{ r.label || r.meta.lastPrompt || 'Untitled' }}</span>
                  <UIcon
                    v-if="r.node?.pinned"
                    name="i-lucide-pin"
                    class="size-3 shrink-0 text-dimmed"
                    title="Pinned"
                  />
                  <UIcon
                    v-if="!r.node || r.node.forkedFrom"
                    :name="r.node ? 'i-lucide-git-fork' : 'i-lucide-copy'"
                    class="size-3.5 shrink-0 text-dimmed"
                  />
                </span>
                <UIcon
                  v-if="r.meta.cwd !== p.w.path && ws.worktreeOf(r.meta.cwd)"
                  name="i-lucide-git-branch"
                  class="size-3.5 shrink-0 text-dimmed"
                  :title="`In a worktree on ${ws.worktreeOf(r.meta.cwd)?.branch ?? 'no branch'}`"
                />
                <component
                  :is="armed.has(r.meta.file) ? UTooltip : Bare"
                  v-if="r.copies"
                  :text="`omp kept ${r.copies === 1 ? 'a copy' : `${r.copies} copies`} of this conversation, written when it was open in two places. ${r.destination.file === r.meta.file ? 'This row opens the newest.' : 'This row opens the marked session.'}`"
                >
                  <span class="copies num">+{{ r.copies }}</span>
                </component>
                <span
                  v-if="r.agents"
                  class="copies num"
                  :title="r.agents === 1 ? '1 agent working' : `${r.agents} agents working`"
                >{{ r.agents }}</span>
                <SessionMark
                  v-if="r.signal"
                  :signal="r.signal"
                />
                <small
                  v-else-if="r.meta.ended"
                  :class="r.meta.ended === 'error' ? 'text-error!' : ''"
                  :title="`${ENDED[r.meta.ended].why}, ${shortAgo(r.meta.lastActivityMs, now.getTime())} ago`"
                >{{ ENDED[r.meta.ended].word }}</small>
                <small
                  v-else
                  class="num"
                >{{ shortAgo(r.meta.lastActivityMs, now.getTime()) }}</small>
              </button>
              <component
                :is="armed.has(r.meta.file) ? UDropdownMenu : Bare"
                :items="armed.has(r.meta.file) ? sessionActions(r, p.w) : undefined"
                :content="{ align: 'end' }"
              >
                <button
                  type="button"
                  class="more"
                  aria-label="Session actions"
                  aria-haspopup="menu"
                >
                  <UIcon
                    name="i-lucide-ellipsis"
                    class="size-4"
                  />
                </button>
              </component>
            </div>
            <button
              v-if="p.more > 0"
              type="button"
              class="item page"
              @click="limits[p.w.id] = p.limit + MORE_STEP"
            >
              <span class="label">Show more</span>
              <small class="num">{{ p.more }} left</small>
            </button>
            <button
              v-if="p.fewer"
              type="button"
              class="item page"
              @click="delete limits[p.w.id]"
            >
              <span class="label">Show fewer</span>
            </button>
          </div>
        </section>
      </div>

      <div class="foot">
        <button
          v-if="ws.workspaces.value.length > listed.length"
          type="button"
          class="item"
          @click="ui.browseProjects.value = true; tabs.open({ kind: 'empty' })"
        >
          <UIcon
            name="i-lucide-layout-grid"
            class="size-4"
          />
          <span class="label">All projects</span>
          <small class="num">{{ ws.workspaces.value.length }}</small>
        </button>
        <button
          type="button"
          class="item"
          @click="background(() => create(), report)"
        >
          <UIcon
            name="i-lucide-folder-plus"
            class="size-4"
          />
          <span class="label">New project…</span>
        </button>
        <button
          type="button"
          class="item"
          @click="ui.usageOpen.value = true"
        >
          <UIcon
            name="i-lucide-gauge"
            class="size-4"
          />
          <span class="label">Usage</span>
        </button>
      </div>
    </div>

    <UModal
      :open="!!confirmDelete"
      :title="deleteList.length > 1 ? 'Delete conversation' : 'Delete session'"
      :description="deleteText"
      :ui="{ footer: 'flex-row-reverse justify-start' }"
      :close="false"
      @update:open="v => !v && (confirmDelete = undefined)"
    >
      <template #footer>
        <UButton
          color="error"
          label="Delete"
          @click="doDelete"
        />
        <UButton
          color="neutral"
          variant="ghost"
          label="Cancel"
          @click="confirmDelete = undefined"
        />
      </template>
    </UModal>
  </nav>
</template>

<style scoped>
.item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 5px 8px;
  border-radius: 6px;
  text-align: left;
  transition: background-color .15s ease-out, color .15s ease-out;
}
.item:hover { background: var(--ui-bg-elevated); }
.item:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.project-group { --selection: var(--ui-primary); }
.project-group + .project-group { margin-top: 12px; }
.standalone { --selection: var(--ui-text-muted); }
.project-group + .standalone { margin-top: 20px; }
.project { min-height: 34px; font-weight: 550; color: var(--ui-text); }
.current .project { color: var(--ui-text-highlighted); font-weight: 600; }
.chevron { color: var(--ui-text-dimmed); opacity: .6; }
.project[aria-expanded="false"] .chevron { transform: rotate(-90deg); opacity: 1; }
.project:hover .chevron, .project:focus-visible .chevron { opacity: 1; }
.threads { position: relative; margin-left: 18px; padding-left: 8px; }
.threads::before { content: ''; position: absolute; inset: 1px auto 3px 0; width: 1px; background: var(--ui-border-muted); }
.current .threads::before { background: color-mix(in srgb, var(--selection) 25%, transparent); }
.thread, .page { gap: 6px; min-height: 30px; padding-inline: 10px 8px; font-size: 13px; }
.thread.on::before {
  content: '';
  position: absolute;
  left: -9px;
  width: 3px;
  height: 16px;
  border-radius: 2px;
  background: var(--selection);
}
.item.on { background: color-mix(in srgb, var(--selection) 10%, transparent); color: var(--ui-text-highlighted); font-weight: 500; }
.page { color: var(--ui-text-muted); font-size: 12px; }
.foot { flex: none; border-top: 1px solid var(--ui-border-muted); padding-block: 6px 2px; }
.foot .item { min-height: 32px; padding-inline: 10px; gap: 10px; font-size: 13px; }
.item > .label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.item > small { font-size: 12px; color: var(--ui-text-dimmed); }
.copies { flex: none; font-size: 11px; color: var(--ui-text-dimmed); }
/* One trailing column. Only live marks and failures stay beside the menu while it's visible. */
.row { position: relative; }
@media (hover: hover) {
  .row:is(:hover, :focus-within, :has(.more[data-state="open"])) {
    > .thread:not(.marked) > small { opacity: 0; }
    > .thread.marked { padding-right: 30px; }
  }
}
.row > .project { padding-right: 52px; }
.more {
  position: absolute;
  top: 50%;
  right: 4px;
  translate: 0 -50%;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 5px;
  color: var(--ui-text-muted);
  opacity: 0;
  transition: opacity .15s ease-out;
}
.project ~ .more:not(.start) { right: 28px; }
.more.start { opacity: .72; }
.row:hover > .more, .row:focus-within > .more, .more[data-state="open"] { opacity: 1; }
.more:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
@media (hover: none) {
  .more { opacity: 1; }
  .row > .thread { padding-right: 30px; }
}
@media (prefers-reduced-motion: reduce) { .item, .more { transition: none; } }
.more:hover, .more[data-state="open"] { background: var(--ui-bg-accented); color: var(--ui-text-highlighted); }
</style>
