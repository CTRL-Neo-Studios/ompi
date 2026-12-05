<script setup lang="ts">
// The left sidebar, directly on the window's ground (UI-OVERHAUL §3): New session and Search,
// then each project as a folder of its sessions (forks nested under their parent), Settings at
// the foot. A session shows a spinner while it runs and a dot while it waits for the user.
import type { DropdownMenuItem } from '@nuxt/ui'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import type { Workspace } from '~/composables/useWorkspaces'
import type { SessionMeta } from '~/utils/omp/types'
import LabelModal from '~/components/LabelModal.vue'
import { background } from '~/utils/background'
import { nestSessions, shortAgo } from '~/utils/sessions'
import type { SessionNode } from '~/utils/sessions'

const tabs = useTabs()
const ws = useWorkspaces()
const ui = useUi()
const drop = useDropRouter()
const toast = useToast()
const report = (message: string) => toast.add({ title: 'That didn\'t work', description: message, color: 'error' })

const SHOWN_PER_WORKSPACE = 8
const recheckAction = computed(() => [{ label: 'Check again', color: 'neutral' as const, variant: 'outline' as const, size: 'xs' as const, loading: ws.loading.value, onClick: () => void ws.recheck() }])
const expanded = ref<Record<string, boolean>>({})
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

interface Row { meta: SessionMeta, depth: number, active: boolean, running: boolean, waiting: boolean }

const projects = computed(() =>
  ws.workspaces.value.map((w) => {
    const roots = nestSessions(w.sessions)
    const shown = expanded.value[w.id] ? roots : roots.slice(0, SHOWN_PER_WORKSPACE)
    const row = (s: SessionMeta, depth: number): Row => {
      const viewId = openFiles.value.get(s.file)
      const st = tabs.liveStatus(s.file) ?? (viewId ? tabs.statusOf(viewId) : undefined)
      return { meta: s, depth, active: !!viewId && viewId === tabs.activeId.value, running: !!st?.streaming, waiting: !!st?.needsInput }
    }
    const flatten = (n: SessionNode, depth: number): Row[] => [row(n.meta, depth), ...n.children.flatMap(c => flatten(c, depth + 1))]
    return { w, rows: shown.flatMap(n => flatten(n, 0)), more: roots.length - SHOWN_PER_WORKSPACE }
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
    toast.add({ title: 'Couldn\'t rename the session', description: String(e), color: 'error' })
  }
}

const confirmDelete = ref<SessionMeta>()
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
    toast.add({ title: 'Couldn\'t delete the session', description: String(e), color: 'error' })
  }
}

function sessionActions(s: SessionMeta): DropdownMenuItem[][] {
  return [
    [
      { label: 'Rename', icon: 'i-lucide-pencil', onSelect: () => void rename(s) },
      { label: 'Reveal in Finder', icon: 'i-lucide-folder-search', onSelect: () => background(() => revealItemInDir(s.file), report) },
    ],
    [{ label: 'Delete', icon: 'i-lucide-trash', color: 'error', onSelect: () => (confirmDelete.value = s) }],
  ]
}

function workspaceActions(w: Workspace): DropdownMenuItem[][] {
  return [
    [
      { label: 'New session', icon: 'i-lucide-plus', onSelect: () => background(() => newSessionIn(w), report) },
      { label: 'Reveal in Finder', icon: 'i-lucide-folder-search', onSelect: () => background(() => revealItemInDir(w.path), report) },
    ],
    ...(w.added ? [[{ label: 'Remove from sidebar', icon: 'i-lucide-folder-minus', onSelect: () => background(() => ws.removeFolder(w.path), report) }]] : []),
  ]
}

function newSession() {
  const w = ws.byPath(tabs.activeSession.value?.target.cwd ?? '') ?? ws.workspaces.value[0]
  background(() => (w ? newSessionIn(w) : addWorkspaceFolder().then(x => x && newSessionIn(x))), report)
}

const settingsOpen = computed(() => tabs.active.value?.kind === 'settings')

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
        class="h-9 shrink-0"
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
        <small class="num">⌘N</small>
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
        <small class="num">⌘K</small>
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

      <div class="-mx-2 min-h-0 flex-1 overflow-y-auto px-2 pb-2">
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
          <div class="row group">
            <button
              type="button"
              class="item text-default"
              :title="p.w.path"
              :aria-expanded="!folded[p.w.id]"
              @click="folded[p.w.id] = !folded[p.w.id]"
            >
              <UIcon
                name="i-lucide-folder"
                class="size-4"
              />
              <span class="label">{{ p.w.name }}</span>
              <UIcon
                name="i-lucide-chevron-down"
                class="size-3.5 text-dimmed transition-transform duration-150 ease-out"
                :class="{ '-rotate-90': folded[p.w.id] }"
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

          <div v-if="!folded[p.w.id]">
            <div
              v-for="r in p.rows"
              :key="r.meta.file"
              class="row group"
            >
              <button
                type="button"
                class="item"
                :class="{ 'on': r.active, 'text-dimmed': !r.meta.title }"
                :style="{ paddingLeft: `${31 + r.depth * 14}px` }"
                :aria-current="r.active ? 'page' : undefined"
                @click="open(r.meta, p.w)"
              >
                <UIcon
                  v-if="r.depth"
                  name="i-lucide-git-fork"
                  class="-ms-5 size-3.5 text-dimmed"
                />
                <span
                  class="label"
                  :class="{ 'font-medium text-highlighted': r.waiting }"
                >{{ r.meta.title ?? 'Untitled' }}</span>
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
                >{{ shortAgo(r.meta.modifiedMs, now.getTime()) }}</small>
              </button>
              <UDropdownMenu
                :items="sessionActions(r.meta)"
                :content="{ align: 'end' }"
              >
                <button
                  type="button"
                  class="more"
                  aria-label="Session actions"
                >
                  <UIcon
                    name="i-lucide-ellipsis"
                    class="size-4"
                  />
                </button>
              </UDropdownMenu>
            </div>
            <button
              v-if="p.more > 0"
              type="button"
              class="item text-dimmed"
              style="padding-left: 31px"
              @click="expanded[p.w.id] = !expanded[p.w.id]"
            >
              <span class="label">{{ expanded[p.w.id] ? 'Show fewer' : `Show ${p.more} more` }}</span>
            </button>
          </div>
        </section>

        <button
          type="button"
          class="item mt-1 text-dimmed"
          @click="background(() => addWorkspaceFolder(), report)"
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
          :class="{ on: settingsOpen }"
          @click="tabs.open({ kind: 'settings' })"
        >
          <UIcon
            name="i-lucide-settings"
            class="size-4"
          />
          <span class="label">Settings</span>
          <small class="num">⌘,</small>
        </button>
      </div>
    </div>

    <UModal
      :open="!!confirmDelete"
      title="Delete session"
      description="The session file and its artifacts are removed from omp's session store. This can't be undone."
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
/* Running: a ring, tinted with the accent. (Default's dot-matrix spinner waits on D3.) */
.spin {
  width: 12px;
  height: 12px;
  flex: none;
  border: 1.5px solid var(--ui-bg-accented);
  border-top-color: var(--ui-primary);
  border-radius: 50%;
  animation: spin .8s linear infinite;
}
@media (prefers-reduced-motion: reduce) { .spin { animation-duration: 2.4s; } }
@keyframes spin { to { transform: rotate(360deg); } }
</style>
