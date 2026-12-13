<script setup lang="ts">
// The left sidebar, directly on the window's ground (UI-OVERHAUL §3): New session, Search and
// Home, then the most recently active projects (as many as Settings › Appearance › Sidebar says,
// plus any with a session open; Home has the rest), each a folder of its conversations, one row
// each however many files hold it, none indented (plans/W29 §3.1), Settings at the foot. A
// session shows a spinner while it runs, a dot while it waits for the user, and "Finished" while
// a turn it ended unseen, with the user in another session, waits to be read (W48).
import type { DropdownMenuItem } from '@nuxt/ui'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { NO_PROJECT } from '~/composables/useWorkspaces'
import type { Workspace } from '~/composables/useWorkspaces'
import { host } from '~/utils/omp/host'
import type { SessionMeta } from '~/utils/omp/types'
import { UDropdownMenu, UTooltip } from '#components'
import DeleteVersionsModal from '~/components/DeleteVersionsModal.vue'
import LabelModal from '~/components/LabelModal.vue'
import { Bare } from '~/utils/bare'
import { background, errorText } from '~/utils/background'
import { conversations, shortAgo, sizeText } from '~/utils/sessions'
import type { SessionNode } from '~/utils/sessions'
import { vMenu } from '~/utils/menus'
import type { ShortcutId } from '~/utils/shortcuts'
import { unread } from '~/composables/useNotifier'

const tabs = useTabs()
const ws = useWorkspaces()
const ui = useUi()
const { settings } = useSettings()
const drop = useDropRouter()
const toast = useToast()
const report = useReport()()
// A row's chord as quiet text where its counts and times go: `⌘N` on macOS, `Ctrl+N` elsewhere.
const { getKbdKey, macOS } = useKbd()
const hint = (id: ShortcutId) => kbds(id).map(k => (k.length === 1 ? k.toUpperCase() : getKbdKey(k))).join(macOS.value ? '' : '+')

const SHOWN_PER_WORKSPACE = 8
/** Rows each "Show more" adds: a project with thousands of sessions mounted at once froze the
 *  window for seconds (PERFORMANCE.md, startup-5000). */
const MORE_STEP = 100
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
  tabs.openSession({ cwd: s.cwd, workspaceId: w.id, file: s.file, extraDirs: w.prefs.extraDirs })
}

interface Row {
  meta: SessionMeta
  label: string | null
  /** Its conversation; absent on a copy listed under it. */
  node?: SessionNode
  /** How many other files hold this conversation; 0 on copy rows. */
  copies: number
  active: boolean
  running: boolean
  waiting: boolean
  /** Its turn finished while the user was in another session, and it hasn't been opened since (W48). */
  unread: boolean
  /** Agents working in it (the task tool's); they can outlast the turn that started them. */
  agents: number
}

/** The projects listed: the most recent ones, then any older one with a session open in a view,
 *  so the session in front never loses its row. Conversations without a project last, while any. */
const listed = computed(() => {
  const all = ws.workspaces.value
  const n = settings.value.sidebar.projects
  const open = new Set(tabs.tabs.value.flatMap(t => (t.kind === 'session' ? [ws.homeOf(tabs.sessionOf(t.id)?.target.cwd ?? t.target.cwd)] : [])))
  const none = ws.noProject.value
  return [...all.filter((w, i) => i < n || open.has(w.path)), ...(none?.sessions.length ? [none] : [])]
})
const projects = computed(() =>
  listed.value.map((w) => {
    const roots = conversations(w.sessions)
    const limit = limits.value[w.id] ?? SHOWN_PER_WORKSPACE
    const shown = roots.slice(0, limit)
    const state = (files: SessionMeta[]) => {
      const viewIds = files.map(f => openFiles.value.get(f.file)).filter(v => v !== undefined)
      const st = files.map(f => tabs.liveStatus(f.file)).find(Boolean) ?? viewIds.map(v => tabs.statusOf(v)).find(Boolean)
      const agents = Math.max(0, ...viewIds.map(v => tabs.statusOf(v).agents))
      return { active: viewIds.includes(tabs.activeId.value ?? ''), running: !!st?.streaming || agents > 0, waiting: !!st?.needsInput, unread: files.some(f => unread.has(f.file)), agents }
    }
    // A row stands for every file of its conversation: it is current while any of them is open.
    const rows = (n: SessionNode): Row[] => {
      const listCopies = showCopies.value[n.meta.file]
      return [
        { meta: n.meta, label: n.label, node: n, copies: n.copies.length, ...state([n.meta, ...(listCopies ? [] : n.copies), ...n.versions]) },
        ...(listCopies ? n.copies.map(c => ({ meta: c, label: c.title, copies: 0, ...state([c]) })) : []),
      ]
    }
    return { w, rows: shown.flatMap(rows), more: roots.length - limit, limit, fewer: limit > SHOWN_PER_WORKSPACE && roots.length > SHOWN_PER_WORKSPACE }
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
      if (viewId) await tabs.close(viewId)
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
  return [
    [
      { label: 'Rename', icon: 'i-lucide-pencil', onSelect: () => void rename(s) },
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
      ...(live ? [{ label: 'Move to a new worktree…', icon: 'i-lucide-git-branch-plus', onSelect: () => move.toWorktree(live) }] : []),
      { label: 'Move to another project…', icon: 'i-lucide-folder-input', onSelect: () => void tools.move(s) },
    ],
    [
      ...(n?.versions.length ? [{ label: 'Delete earlier versions…', icon: 'i-lucide-history', color: 'error' as const, onSelect: () => void overlay.create(DeleteVersionsModal, { destroyOnClose: true }).open({ file: s.file, versions: n.versions }) }] : []),
      { label: 'Delete', icon: 'i-lucide-trash', color: 'error', onSelect: () => (confirmDelete.value = r) },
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
function workspaceActions(w: Workspace): DropdownMenuItem[][] {
  if (w.id === NO_PROJECT) return [[{ label: 'New conversation', icon: 'i-lucide-plus', kbds: kbds('newConversation'), onSelect: () => background(newConversation, report) }], projectMenu(w)]
  return [
    [
      { label: 'New session', icon: 'i-lucide-plus', onSelect: () => background(() => newSessionIn(w), report) },
      { label: `Show in ${fileManager}`, icon: 'i-lucide-folder-search', onSelect: () => background(() => revealItemInDir(w.path), report) },
    ],
    projectMenu(w),
  ]
}

function newSession() {
  const w = ws.byPath(tabs.activeSession.value?.target.cwd ?? '') ?? ws.workspaces.value[0]
  background(() => (w ? newSessionIn(w) : addWorkspaceFolder().then(x => x && newSessionIn(x))), report)
}

const settingsOpen = computed(() => tabs.active.value?.kind === 'settings')
const homeOpen = computed(() => tabs.active.value?.kind === 'empty')

const root = useTemplateRef<HTMLElement>('root')
let unregister: (() => void) | undefined
onMounted(() => {
  unregister = drop.register({
    el: () => root.value,
    priority: 1,
    async onDrop(paths) {
      for (const p of paths) await ws.addFolder(p)
      toast.add({ title: paths.length === 1 ? 'Project added' : `${paths.length} projects added`, icon: 'i-lucide-folder-plus' })
    },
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
      <!-- Room for the traffic lights, and a handle to drag the window by. -->
      <div
        data-tauri-drag-region
        class="traffic-room h-9 shrink-0"
      />

      <button
        type="button"
        class="item group"
        @click="newSession"
      >
        <UIcon
          name="i-lucide-plus"
          class="size-4"
        />
        <span class="label">New session</span>
        <small class="num">{{ hint('newSession') }}</small>
      </button>
      <button
        type="button"
        class="item"
        @click="ui.paletteOpen.value = true"
      >
        <UIcon
          name="i-lucide-search"
          class="size-4"
        />
        <span class="label">Search</span>
        <small class="num">{{ hint('palette') }}</small>
      </button>
      <button
        type="button"
        class="item"
        :class="{ on: homeOpen }"
        @click="tabs.open({ kind: 'empty' })"
      >
        <UIcon
          name="i-lucide-house"
          class="size-4"
        />
        <span class="label">Home</span>
        <small class="num">{{ hint('home') }}</small>
      </button>
      <div class="h-3.5 shrink-0" />

      <UAlert
        v-if="ws.ompError.value"
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        title="omp isn't available"
        :description="ws.ompError.value"
        :actions="recheckAction"
        class="mb-2"
      />
      <UAlert
        v-else-if="ws.omp.value && !ws.omp.value.supported"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        :title="`omp ${ws.omp.value.version} is too old`"
        :description="`ompi needs omp ${ws.omp.value.minVersion} or later. Run \`omp update\`.`"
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
        <p
          v-else-if="!projects.length"
          class="px-2 text-muted"
        >
          No projects yet. Open a folder, or drop one here.
        </p>

        <section
          v-for="p in projects"
          :key="p.w.id"
        >
          <div
            v-menu="() => workspaceActions(p.w)"
            class="row group"
          >
            <button
              type="button"
              class="item text-default"
              :title="p.w.id === NO_PROJECT ? 'Conversations without a project, each in an empty folder of its own' : p.w.path"
              :aria-expanded="!folded[p.w.id]"
              @click="folded[p.w.id] = !folded[p.w.id]"
            >
              <!-- The folder opens and closes with the project, so nothing on the right competes
                   with the shortcuts, counts and times the other rows end in. -->
              <UIcon
                :name="p.w.id === NO_PROJECT ? 'i-lucide-message-square-dashed' : folded[p.w.id] ? 'i-lucide-folder' : 'i-lucide-folder-open'"
                class="size-4"
              />
              <span class="label">{{ p.w.name }}</span>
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

          <div v-if="!folded[p.w.id]">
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
                class="item"
                :class="{ 'on': r.active, 'text-dimmed': !r.label || !r.node }"
                style="padding-left: 31px"
                :aria-current="r.active ? 'page' : undefined"
                @click="open(r.meta, p.w)"
              >
                <UIcon
                  v-if="!r.node || r.node.forkedFrom"
                  :name="r.node ? 'i-lucide-git-fork' : 'i-lucide-copy'"
                  class="-ms-5 size-3.5 text-dimmed"
                />
                <UIcon
                  v-if="r.node?.pinned"
                  name="i-lucide-pin"
                  class="size-3 shrink-0 text-dimmed"
                  title="Pinned"
                />
                <span
                  class="label"
                  :class="{ 'font-medium text-highlighted': r.waiting || r.unread }"
                >{{ r.label ?? 'Untitled' }}</span>
                <UIcon
                  v-if="r.meta.cwd !== p.w.path && ws.worktreeOf(r.meta.cwd)"
                  name="i-lucide-git-branch"
                  class="size-3.5 shrink-0 text-dimmed"
                  :title="`In a worktree on ${ws.worktreeOf(r.meta.cwd)?.branch ?? 'no branch'}`"
                />
                <component
                  :is="armed.has(r.meta.file) ? UTooltip : Bare"
                  v-if="r.copies"
                  :text="`omp kept ${r.copies === 1 ? 'a copy' : `${r.copies} copies`} of this conversation, written when it was open in two places. This row opens the newest.`"
                >
                  <span class="copies num">+{{ r.copies }}</span>
                </component>
                <span
                  v-if="r.agents"
                  class="copies num"
                  :title="r.agents === 1 ? '1 agent working' : `${r.agents} agents working`"
                >{{ r.agents }}</span>
                <i
                  v-if="r.running"
                  class="spin"
                  title="Running"
                />
                <i
                  v-else-if="r.waiting"
                  class="size-1.5 shrink-0 rounded-full bg-warning"
                  title="Waiting for you"
                />
                <span
                  v-else-if="r.unread"
                  class="done group-hover:invisible group-has-data-[state=open]:invisible"
                  title="Finished while you were elsewhere"
                >Finished</span>
                <small
                  v-else-if="r.meta.ended"
                  class="group-hover:invisible group-has-data-[state=open]:invisible"
                  :class="r.meta.ended === 'error' ? 'text-error!' : ''"
                  :title="`${ENDED[r.meta.ended].why}, ${shortAgo(r.meta.lastActivityMs, now.getTime())} ago`"
                >{{ ENDED[r.meta.ended].word }}</small>
                <small
                  v-else
                  class="num group-hover:invisible group-has-data-[state=open]:invisible"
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
              class="item text-dimmed"
              style="padding-left: 31px"
              @click="limits[p.w.id] = p.limit + MORE_STEP"
            >
              <span class="label">Show {{ Math.min(p.more, MORE_STEP) }} more</span>
            </button>
            <button
              v-if="p.fewer"
              type="button"
              class="item text-dimmed"
              style="padding-left: 31px"
              @click="delete limits[p.w.id]"
            >
              <span class="label">Show fewer</span>
            </button>
          </div>
        </section>

        <button
          v-if="ws.workspaces.value.length > listed.length"
          type="button"
          class="item mt-1 text-dimmed"
          @click="tabs.open({ kind: 'empty' })"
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
          class="item text-dimmed"
          @click="background(() => addWorkspaceFolder().then(w => w && newSessionIn(w)), report)"
        >
          <UIcon
            name="i-lucide-folder-plus"
            class="size-4"
          />
          <span class="label">Open a folder…</span>
        </button>
      </div>

      <div class="shrink-0 pt-1 pb-1">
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
        <button
          type="button"
          class="item"
          :class="{ on: settingsOpen }"
          @click="tabs.open({ kind: 'settings' })"
        >
          <UIcon
            name="i-lucide-settings"
            class="size-4"
          />
          <span class="label">Settings</span>
          <small class="num">{{ hint('settings') }}</small>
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
.item.on { background: var(--ui-bg-accented); color: var(--ui-text-highlighted); }
.item > .label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.item > small { font-size: 12px; color: var(--ui-text-dimmed); }
.copies { flex: none; font-size: 11px; color: var(--ui-text-dimmed); }
/* Like an unread mark: the accent's tint, small, in the place of the time. */
.done { flex: none; padding: 0 6px; border-radius: 999px; font-size: 11px; line-height: 16px; color: var(--ui-primary); background: color-mix(in srgb, var(--ui-primary) 14%, transparent); }
/* Rows with a hover menu: the "…" replaces the time on the right. */
.row { position: relative; }
.row > .item { padding-right: 30px; }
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
.row:hover > .more, .more:focus-visible, .more[data-state="open"] { opacity: 1; }
.more:hover, .more[data-state="open"] { background: var(--ui-bg-accented); color: var(--ui-text-highlighted); }
</style>
