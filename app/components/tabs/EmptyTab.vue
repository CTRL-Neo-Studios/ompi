<script setup lang="ts">
// Home (QoL1 §3.1, view kind `empty`, ⌘T): a greeting; every project as a card with its
// activity, with Open a folder… by their filter; recent conversations. It starts nothing by
// itself (plans/W60 §3.3): a card, New session in the top row or a project's menu does. The
// sidebar lists only the most recent projects, so this is where the rest are.
import type { DropdownMenuItem } from '@nuxt/ui'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import type { Tab } from '~/composables/useTabs'
import type { Workspace } from '~/composables/useWorkspaces'
import { UDropdownMenu } from '#components'
import { Bare } from '~/utils/bare'
import { background } from '~/utils/background'
import { tilde } from '~/utils/paths'
import { conversations, projectFacts, shortAgo } from '~/utils/sessions'
import { vMenu } from '~/utils/menus'

defineProps<{ tab: Tab }>()
const tabs = useTabs()
const ws = useWorkspaces()
const report = useReport()()
const now = useNow({ interval: 60_000 })

const greeting = computed(() => {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
})
const recent = computed(() => conversations(ws.sessions.value).filter(n => ws.workspaces.value.some(w => w.path === ws.homeOf(n.meta.cwd))).slice(0, 8))

/** A folder made a project, and a session in it. */
const openFolder = () => background(() => addWorkspaceFolder().then(w => w && newSessionIn(w)), report)

// ── Projects ──────────────────────────────────────────────────────────────────────────────

/** A filter shows once the grid is longer than a screenful. */
const FILTER_FROM = 12
const query = ref('')
const facts = computed(() => projectFacts(ws.sessions.value, now.value.getTime(), ws.homeOf))
/** Projects with a session open in a view, and whether one runs or waits for the user. */
const live = computed(() => {
  const out = new Map<string, { running: boolean, waiting: boolean }>()
  for (const t of tabs.tabs.value) {
    const s = t.kind === 'session' ? tabs.sessionOf(t.id) : undefined
    if (!s) continue
    const st = tabs.statusOf(t.id)
    const was = out.get(ws.homeOf(s.target.cwd))
    out.set(ws.homeOf(s.target.cwd), { running: !!was?.running || st.streaming || st.agents > 0, waiting: !!was?.waiting || st.needsInput })
  }
  return out
})
const cards = computed(() => {
  const q = query.value.trim().toLowerCase()
  return ws.workspaces.value
    .filter(w => !q || w.name.toLowerCase().includes(q) || w.path.toLowerCase().includes(q))
    .map(w => ({ w, path: tilde(w.path, ws.home.value), facts: facts.value.get(w.path), live: live.value.get(w.path) }))
})

/** The project's newest session, or a new one if it has none (as the header's crumb does). */
function openProject(w: Workspace): void {
  const latest = w.sessions[0]
  background(() => (latest ? tabs.openSession({ cwd: latest.cwd, workspaceId: w.id, file: latest.file }) : newSessionIn(w)), report)
}
// A card's "…" menu mounts once the card is hovered or focused, as the sidebar's rows do.
const armed = reactive(new Set<string>())
const projectMenu = useProjectMenu()
function actions(w: Workspace): DropdownMenuItem[][] {
  return [
    [
      { label: 'New session', icon: 'i-lucide-plus', onSelect: () => background(() => newSessionIn(w), report) },
      { label: `Show in ${fileManager}`, icon: 'i-lucide-folder-search', onSelect: () => background(() => revealItemInDir(w.path), report) },
    ],
    projectMenu(w),
  ]
}
</script>

<template>
  <UDashboardPanel
    :id="`home-${tab.id}`"
    class="min-h-0"
    :ui="{ root: 'min-h-0', body: 'p-0 sm:p-0' }"
  >
    <template #body>
      <UContainer class="flex flex-col gap-8 pt-[calc(var(--ui-header-height)+2rem)] pb-10">
        <section class="flex flex-col gap-6">
          <h1 class="text-3xl font-semibold text-highlighted">
            {{ greeting }}
          </h1>

          <div
            v-if="!ws.workspaces.value.length"
            class="flex flex-col items-start gap-3"
          >
            <p class="text-muted">
              Open a project folder to start a session in it.
            </p>
            <UButton
              icon="i-lucide-folder-plus"
              label="Open a folder…"
              @click="openFolder"
            />
          </div>
        </section>

        <section
          v-if="ws.workspaces.value.length"
          class="flex flex-col gap-3"
          aria-labelledby="home-projects"
        >
          <div class="flex items-center gap-3">
            <h2
              id="home-projects"
              class="home-label"
            >
              Projects <span class="num">{{ ws.workspaces.value.length }}</span>
            </h2>
            <span class="flex-1" />
            <UInput
              v-if="ws.workspaces.value.length > FILTER_FROM"
              v-model="query"
              icon="i-lucide-search"
              placeholder="Filter projects"
              size="sm"
              variant="soft"
              class="w-56"
              aria-label="Filter projects"
            />
            <UButton
              icon="i-lucide-folder-plus"
              label="Open a folder…"
              size="sm"
              color="neutral"
              variant="soft"
              @click="openFolder"
            />
          </div>
          <div class="grid">
            <div
              v-for="c in cards"
              :key="c.w.id"
              v-menu="() => actions(c.w)"
              class="card group"
              @pointerenter="armed.add(c.w.id)"
              @focusin="armed.add(c.w.id)"
            >
              <button
                type="button"
                class="open"
                :title="c.w.sessions.length ? `Open the latest session in ${c.w.name}` : `Start a session in ${c.w.name}`"
                @click="openProject(c.w)"
              >
                <span class="name-line flex items-center gap-2">
                  <span class="min-w-0 flex-1 truncate font-medium text-highlighted">{{ c.w.name }}</span>
                  <i
                    v-if="c.live?.running"
                    class="spin"
                    title="A session is running"
                  />
                  <i
                    v-else-if="c.live?.waiting"
                    class="size-1.5 shrink-0 rounded-full bg-warning"
                    title="A session is waiting for you"
                  />
                </span>
                <span class="truncate font-mono text-xs text-dimmed">{{ c.path }}</span>
                <span class="num mt-1 truncate text-xs text-muted">
                  <template v-if="c.facts">{{ c.facts.sessions }} {{ c.facts.sessions === 1 ? 'session' : 'sessions' }} · {{ shortAgo(c.facts.lastActivityMs, now.getTime()) }}</template>
                  <template v-else>No sessions yet</template>
                </span>
                <ActivityStrip
                  v-if="c.facts"
                  :days="c.facts.days"
                  :rows="1"
                  class="mt-1.5"
                />
              </button>
              <!-- Plain buttons: with 60 cards, a tooltip and two Nuxt UI buttons each made
                   opening Home cost ~100 ms (QoL1 P2). The menu mounts on hover. -->
              <div class="acts">
                <button
                  type="button"
                  class="act"
                  :title="`New session in ${c.w.name}`"
                  :aria-label="`New session in ${c.w.name}`"
                  @click="background(() => newSessionIn(c.w), report)"
                >
                  <UIcon
                    name="i-lucide-plus"
                    class="size-4"
                  />
                </button>
                <component
                  :is="armed.has(c.w.id) ? UDropdownMenu : Bare"
                  :items="armed.has(c.w.id) ? actions(c.w) : undefined"
                  :content="{ align: 'end' }"
                >
                  <button
                    type="button"
                    class="act"
                    :aria-label="`Actions for ${c.w.name}`"
                    aria-haspopup="menu"
                  >
                    <UIcon
                      name="i-lucide-ellipsis"
                      class="size-4"
                    />
                  </button>
                </component>
              </div>
            </div>
          </div>
          <p
            v-if="query && !cards.length"
            class="text-sm text-muted"
          >
            No project matches “{{ query }}”.
          </p>
        </section>

        <section
          v-if="recent.length"
          class="flex flex-col gap-0.5"
          aria-labelledby="home-recent"
        >
          <h2
            id="home-recent"
            class="home-label mb-2"
          >
            Recent
          </h2>
          <button
            v-for="n in recent"
            :key="n.meta.file"
            type="button"
            class="recent"
            @click="tabs.openSession({ cwd: n.meta.cwd, workspaceId: ws.byPath(n.meta.cwd)!.id, file: n.meta.file })"
          >
            <span class="min-w-0 flex-1 truncate">{{ n.label ?? 'Untitled' }}</span>
            <span class="shrink-0 text-xs text-dimmed">{{ ws.byPath(n.meta.cwd)?.name }}</span>
            <span class="num w-8 shrink-0 text-right text-xs text-dimmed">{{ shortAgo(n.meta.lastActivityMs, now.getTime()) }}</span>
          </button>
        </section>
      </UContainer>
    </template>
  </UDashboardPanel>
</template>

<style scoped>
.home-label { font-size: 12px; font-weight: 500; color: var(--ui-text-dimmed); }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 8px; }
.card { position: relative; min-width: 0; border: 1px solid var(--ui-border); border-radius: 10px; background: var(--ui-bg); transition: border-color .15s ease-out, background-color .15s ease-out; }
.card:hover { border-color: var(--ui-border-accented); }
.card .open { display: flex; flex-direction: column; gap: 2px; width: 100%; min-width: 0; padding: 10px 12px; text-align: left; font-size: 14px; border-radius: inherit; }
/* Room for the hover actions in the top right. */
.card .name-line { padding-right: 52px; }
.card .open:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.card .acts { position: absolute; top: 6px; right: 6px; display: flex; gap: 2px; opacity: 0; transition: opacity .15s ease-out; }
.card:is(:hover, :focus-within) .acts, .card .acts:has([data-state="open"]) { opacity: 1; }
.act { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 6px; color: var(--ui-text-muted); transition: background-color .15s ease-out, color .15s ease-out; }
.act:hover, .act[data-state="open"] { background: var(--ui-bg-accented); color: var(--ui-text-highlighted); }
.act:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.recent {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 8px;
  font-size: 14px;
  text-align: left;
  color: var(--ui-text);
  border-radius: 7px;
  transition: background-color .15s ease-out;
}
.recent:hover { background: var(--ui-bg-elevated); }
.recent:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
:root[data-preset="technical"] .home-label { font-family: var(--font-mono); font-size: 11px; letter-spacing: .06em; text-transform: uppercase; }
</style>
