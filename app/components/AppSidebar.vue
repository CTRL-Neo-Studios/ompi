<script setup lang="ts">
// The left sidebar, directly on the window's ground (UI-OVERHAUL §3): New session, Search and
// Home, then the most recently active projects (as many as Settings › Appearance › Sidebar says,
// plus any with a session open; Home has the rest), each a folder of its sessions (copies of one
// conversation folded into one row, forks nested under their parent), Settings at the foot. A
// session shows a spinner while it runs and a dot while it waits for the user.
import type { DropdownMenuItem } from '@nuxt/ui'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { NO_PROJECT } from '~/composables/useWorkspaces'
import type { Workspace } from '~/composables/useWorkspaces'
import { host } from '~/utils/omp/host'
import type { SessionMeta } from '~/utils/omp/types'
import { UDropdownMenu, UTooltip } from '#components'
import LabelModal from '~/components/LabelModal.vue'
import { Bare } from '~/utils/bare'
import { background, errorText } from '~/utils/background'
import { nestSessions, shortAgo } from '~/utils/sessions'
import type { SessionNode } from '~/utils/sessions'
import { vMenu } from '~/utils/menus'

const tabs = useTabs()
const ws = useWorkspaces()
const ui = useUi()
const { settings } = useSettings()
const drop = useDropRouter()
const toast = useToast()
const report = useReport()()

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
  depth: number
  /** A fork (nested under its parent) or a copy (listed under the session it copies). */
  kind: 'root' | 'fork' | 'copy'
  /** How many other files hold this conversation; 0 on copy rows. */
  copies: number
  active: boolean
  running: boolean
  waiting: boolean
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
    const roots = nestSessions(w.sessions)
    const limit = limits.value[w.id] ?? SHOWN_PER_WORKSPACE
    const shown = roots.slice(0, limit)
    const state = (files: SessionMeta[]) => {
      const viewIds = files.map(f => openFiles.value.get(f.file)).filter(v => v !== undefined)
      const st = files.map(f => tabs.liveStatus(f.file)).find(Boolean) ?? viewIds.map(v => tabs.statusOf(v)).find(Boolean)
      const agents = Math.max(0, ...viewIds.map(v => tabs.statusOf(v).agents))
      return { active: viewIds.includes(tabs.activeId.value ?? ''), running: !!st?.streaming || agents > 0, waiting: !!st?.needsInput, agents }
    }
    // A row stands for every copy of its conversation: it is current while any of them is open.
    const flatten = (n: SessionNode, depth: number): Row[] => [
      { meta: n.meta, label: n.label, depth, kind: depth ? 'fork' : 'root', copies: n.copies.length, ...state(showCopies.value[n.meta.file] ? [n.meta] : [n.meta, ...n.copies]) },
      ...(showCopies.value[n.meta.file] ? n.copies.map(c => ({ meta: c, label: c.title, depth: depth + 1, kind: 'copy' as const, copies: 0, ...state([c]) })) : []),
      ...n.children.flatMap(c => flatten(c, depth + 1)),
    ]
    return { w, rows: shown.flatMap(n => flatten(n, 0)), more: roots.length - limit, limit, fewer: limit > SHOWN_PER_WORKSPACE && roots.length > SHOWN_PER_WORKSPACE }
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

const confirmDelete = ref<SessionMeta>()
/** Files omp left in the folder of a conversation without a project, said before it goes. */
const deleteFiles = ref(0)
watch(confirmDelete, async (s) => {
  deleteFiles.value = 0
  if (s && ws.isNoProject(s.cwd)) deleteFiles.value = await host.noProjectFiles(s.cwd).catch(() => 0)
})
const deleteText = computed(() => {
  const n = deleteFiles.value
  if (!confirmDelete.value || !ws.isNoProject(confirmDelete.value.cwd)) return 'The session file and its artifacts are removed from omp\'s session store. This can\'t be undone.'
  return `The conversation, its artifacts and its folder are deleted${n ? `, with ${n === 1 ? 'the file' : `the ${n} files`} omp wrote there` : ''}. This can't be undone.`
})
async function doDelete() {
  const s = confirmDelete.value
  confirmDelete.value = undefined
  if (!s) return
  const viewId = openFiles.value.get(s.file)
  try {
    if (viewId) await tabs.close(viewId)
    await ws.deleteSession(s.file)
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t delete the session', description: errorText(e), color: 'error' })
  }
}

function sessionActions(r: Row): DropdownMenuItem[][] {
  const s = r.meta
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
    ],
    // ponytail: only an open session moves; a closed one would need opening first.
    ...(live
      ? [[
          { label: 'Move to a new worktree…', icon: 'i-lucide-git-branch-plus', onSelect: () => move.toWorktree(live) },
          { label: 'Move to another folder…', icon: 'i-lucide-folder-input', onSelect: () => move.toFolder(live) },
        ]]
      : []),
    [{ label: 'Delete', icon: 'i-lucide-trash', color: 'error', onSelect: () => (confirmDelete.value = s) }],
  ]
}
const move = useMoveSession()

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
        <small class="num"><UKbd
          v-for="k in kbds('newSession')"
          :key="k"
          :value="k"
          size="sm"
        /></small>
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
        <small class="num"><UKbd
          v-for="k in kbds('palette')"
          :key="k"
          :value="k"
          size="sm"
        /></small>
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
        <small class="num"><UKbd
          v-for="k in kbds('home')"
          :key="k"
          :value="k"
          size="sm"
        /></small>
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
        class="-mx-2 min-h-0 flex-1 overflow-y-auto px-2 pb-2"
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
              v-menu="() => sessionActions(r)"
              class="row group"
              @pointerenter="arm(r.meta.file)"
              @focusin="arm(r.meta.file, $event)"
            >
              <button
                type="button"
                class="item"
                :class="{ 'on': r.active, 'text-dimmed': !r.label || r.kind === 'copy' }"
                :style="{ paddingLeft: `${31 + r.depth * 14}px` }"
                :aria-current="r.active ? 'page' : undefined"
                @click="open(r.meta, p.w)"
              >
                <UIcon
                  v-if="r.kind !== 'root'"
                  :name="r.kind === 'copy' ? 'i-lucide-copy' : 'i-lucide-git-fork'"
                  class="-ms-5 size-3.5 text-dimmed"
                />
                <span
                  class="label"
                  :class="{ 'font-medium text-highlighted': r.waiting }"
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
                <small
                  v-else
                  class="num group-hover:invisible group-has-data-[state=open]:invisible"
                >{{ shortAgo(r.meta.lastActivityMs, now.getTime()) }}</small>
              </button>
              <component
                :is="armed.has(r.meta.file) ? UDropdownMenu : Bare"
                :items="armed.has(r.meta.file) ? sessionActions(r) : undefined"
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
          <small class="num"><UKbd
            v-for="k in kbds('settings')"
            :key="k"
            :value="k"
            size="sm"
          /></small>
        </button>
      </div>
    </div>

    <UModal
      :open="!!confirmDelete"
      title="Delete session"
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
