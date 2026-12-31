<script setup lang="ts">
// Home (⌘T) uses the session index and already open tabs. Previews never start a session.
import type { DropdownMenuItem } from '@nuxt/ui'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import type { Tab } from '~/composables/useTabs'
import type { Workspace } from '~/composables/useWorkspaces'
import type { Session } from '~/composables/useSession'
import { UDropdownMenu } from '#components'
import { Bare } from '~/utils/bare'
import { background } from '~/utils/background'
import { tilde } from '~/utils/paths'
import { projectPaths } from '~/utils/projects'
import { conversations, shortAgo } from '~/utils/sessions'
import { recentThreads, requestPreview } from '~/utils/home'
import { kbds } from '~/utils/shortcuts'
import { vMenu } from '~/utils/menus'

const props = defineProps<{ tab: Tab }>()
const ui = useUi()
const tabs = useTabs()
const ws = useWorkspaces()
const report = useReport()()
const now = useNow({ interval: 60_000 })

const greeting = computed(() => {
  const h = now.value.getHours()
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
})
const create = useNewProject()
const { need: needsOmp } = useOmpSetup()
const collab = useOpenCollab()
const openHistory = useOpenHistory()
const expanded = ref<string>()
const overview = useProjectOverview()
const all = ref(false)
const query = ref('')
const showAll = useTemplateRef<HTMLButtonElement>('showAll')
const filter = useTemplateRef('filter')

async function browse(open: boolean) {
  all.value = open
  query.value = ''
  await nextTick()
  if (open) filter.value?.inputRef?.focus()
  else showAll.value?.focus()
}

watch(ui.browseProjects, (requested) => {
  if (!requested) return
  ui.browseProjects.value = false
  void browse(true)
}, { immediate: true })

// Bridge keystrokes while the shared palette is still mounting.
function focusSearch(event: FocusEvent) {
  // Escape returns focus to the launcher without opening the palette again.
  if (event.relatedTarget instanceof Element && event.relatedTarget.closest('[role="dialog"]')) return
  ui.paletteOpen.value = true
}
function search(term: string) {
  ui.paletteTerm.value = term
  ui.paletteOpen.value = true
}
useEventListener(window, 'keydown', (e) => {
  if (tabs.activeId.value !== props.tab.id || all.value || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.key.length !== 1) return
  if (e.target !== document.body && !(e.target instanceof HTMLElement && e.target.matches('button[aria-label="Home"]'))) return
  if (!ui.paletteOpen.value && (!e.key.trim() || document.querySelector('[role="dialog"], [role="menu"]'))) return
  e.preventDefault()
  search(ui.paletteTerm.value + e.key)
})

const projects = computed(() => ws.workspaces.value.map(project => ({ project, threads: conversations(project.sessions) })))
const recent = computed(() => {
  const one = ws.noProject.value
  return recentThreads(one?.sessions.length
    ? [...projects.value, { project: one, threads: conversations(one.sessions) }]
    : projects.value)
})
const returning = computed(() => !!projects.value.length || !!recent.value.length)

const live = computed(() => {
  const byFile = new Map<string, Session>()
  for (const t of tabs.tabs.value) {
    const s = tabs.sessionOf(t.id)
    if (s?.sessionFile.value) byFile.set(s.sessionFile.value, s)
  }
  return byFile
})
const rows = computed(() => recent.value.map(({ project, thread }) => {
  const { meta, copies, versions, label } = thread
  const files = [meta, ...copies, ...versions]
  const waiting = files.find(({ file }) => {
    const s = live.value.get(file)
    return s?.dialogs.value.length || s?.pendingPlan.value
  })
  const s = live.value.get((waiting ?? meta).file)
  const dialog = s?.dialogs.value[0]
  const title = label || meta.lastPrompt
  const request = dialog ? requestPreview(dialog) : s?.pendingPlan.value ? 'Review the proposed plan' : undefined
  const prompt = meta.lastPrompt !== title && meta.lastPrompt
  const last = !request && !prompt ? s?.items.value.at(-1) : undefined
  const reply = last?.kind === 'assistant' && last.parts.findLast(p => p.kind === 'text')?.text.slice(0, 180)
  const context = request || prompt || reply || meta.branch || new Date(meta.lastActivityMs).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  return { project, meta: waiting ?? meta, title, context, request, running: s?.streaming.value || s?.activeAgents.value.length, latest: thread.latestMs }
}))

const cards = computed(() => {
  const q = query.value.trim().toLowerCase()
  const list = all.value ? projects.value : projects.value.slice(0, 2)
  return q ? list.filter(({ project: w }) => w.name.toLowerCase().includes(q) || projectPaths(w).some(p => p.toLowerCase().includes(q))) : list
})

// A card's "…" menu mounts once the card is hovered or focused, as the sidebar's rows do.
const armed = reactive(new Set<string>())
const { settings } = useSettings()
const motion = useMediaQuery('(hover: hover) and (prefers-reduced-motion: no-preference)')
const visibility = useDocumentVisibility()
const tracking = computed(() => tabs.activeId.value === props.tab.id && visibility.value === 'visible'
  && !ui.paletteOpen.value && motion.value && settings.value.appearance.layout !== 'minimal')

// Delegate to the grid. A pointer move paints just the lit card, without a Vue update.
let lit: HTMLElement | undefined
function clearLight() {
  if (!lit) return
  delete lit.dataset.lit
  lit.style.removeProperty('--spot')
  lit = undefined
}
watch([tracking, all, query], clearLight)

function moveLight(event: PointerEvent) {
  if (!lit || event.pointerType === 'touch') return
  const rect = lit.getBoundingClientRect()
  lit.style.setProperty('--spot', `${event.clientX - rect.left}px ${event.clientY - rect.top}px`)
}

function arm(event: PointerEvent | FocusEvent) {
  const target = event.target as HTMLElement
  const card = event.type === 'focusin' ? target.closest<HTMLElement>('[data-project]') : target
  if (!card?.dataset.project) return
  armed.add(card.dataset.project)
  clearLight()
  if (!(event instanceof PointerEvent) || event.pointerType === 'touch' || !tracking.value) return
  lit = card
  lit.dataset.lit = ''
  moveLight(event)
}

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
      <UContainer
        class="home flex max-w-[52rem] flex-col gap-7 pt-[calc(var(--ui-header-height)+clamp(1.25rem,5vh,4rem))] pb-10"
        @keydown.esc="all && browse(false)"
      >
        <header
          v-if="!all"
          class="space-y-4"
        >
          <h1 class="flex items-center justify-between text-2xl font-semibold tracking-tight text-highlighted">
            {{ greeting }}.
            <SessionHorizon :tab="tab" />
          </h1>
          <UInput
            v-if="returning && !needsOmp"
            icon="i-lucide-search"
            placeholder="Search projects, conversations, messages…"
            aria-label="Search projects, conversations, messages"
            aria-haspopup="dialog"
            autocomplete="off"
            size="xl"
            class="w-full"
            :ui="{ base: 'h-12 rounded-xl pe-16 text-ellipsis placeholder:text-muted', trailing: 'pointer-events-none gap-1' }"
            :model-value="ui.paletteOpen.value ? ui.paletteTerm.value : ''"
            @focus="focusSearch"
            @click="ui.paletteOpen.value = true"
            @update:model-value="search(String($event))"
          >
            <template #trailing>
              <UKbd
                v-for="key in kbds('palette')"
                :key="key"
                :value="key"
              />
            </template>
          </UInput>
        </header>

        <OmpSetup v-if="needsOmp" />

        <section
          v-if="!all && rows.length"
          aria-labelledby="home-continue"
        >
          <h2
            id="home-continue"
            class="home-label mb-2"
          >
            Continue
          </h2>
          <button
            v-for="row in rows"
            :key="row.meta.file"
            type="button"
            class="recent -mx-2 w-[calc(100%+1rem)] py-2.5"
            @click="tabs.openSession({ cwd: row.meta.cwd, workspaceId: row.project.id, file: row.meta.file })"
          >
            <ProjectMark
              :project="row.project"
              class="size-8"
            />
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-2">
                <span class="min-w-0 flex-1 truncate font-medium text-highlighted">{{ row.title }}</span>
                <UIcon
                  v-if="row.request"
                  name="i-lucide-circle-question-mark"
                  class="size-4 shrink-0 text-warning"
                  aria-label="Needs you"
                />
                <i
                  v-else-if="row.running"
                  class="spin"
                  aria-label="Working"
                />
                <span class="max-w-[30%] truncate text-xs text-muted">{{ row.project.name }}</span>
                <span class="num shrink-0 text-xs text-muted">· {{ shortAgo(row.latest, now.getTime()) }}</span>
              </span>
              <span class="mt-0.5 block truncate text-[13px] text-muted">{{ row.context }}</span>
            </span>
          </button>
        </section>

        <section
          v-if="projects.length || all"
          class="flex flex-col gap-3"
          aria-labelledby="home-projects"
        >
          <div class="flex items-center justify-between gap-3">
            <h2
              id="home-projects"
              class="home-label"
            >
              {{ all ? 'All projects' : 'Projects' }}
            </h2>
            <button
              v-if="!all"
              ref="showAll"
              type="button"
              aria-label="All projects"
              class="link"
              @click="browse(true)"
            >
              All projects <UIcon
                name="i-lucide-chevron-right"
                class="size-4"
              />
            </button>
            <button
              v-else
              type="button"
              class="link"
              @click="browse(false)"
            >
              <UIcon
                name="i-lucide-chevron-left"
                class="size-4"
              /> Back to Home
            </button>
          </div>
          <UInput
            v-if="all"
            ref="filter"
            v-model="query"
            icon="i-lucide-search"
            placeholder="Filter by project name or folder"
            aria-label="Filter projects"
            class="w-full"
          />
          <p
            v-if="query && !cards.length"
            class="text-sm break-words text-muted"
          >
            <span
              class="etching telescope mb-3"
              aria-hidden="true"
            />
            No project matches “{{ query }}”.
          </p>
          <div
            class="cards"
            @pointerenter.capture="arm"
            @pointermove.capture="moveLight"
            @pointerleave.capture="$event.target === lit && clearLight()"
            @pointercancel="clearLight"
            @contextmenu="clearLight"
            @focusin="arm"
          >
            <div
              v-for="{ project: w, threads } in cards"
              :key="w.id"
              v-menu="() => actions(w)"
              class="card"
              :data-project="w.id"
            >
              <button
                type="button"
                class="open"
                :aria-label="`Project overview: ${w.name}`"
                :title="projectPaths(w).join('\n')"
                @click="overview(w.id)"
              >
                <span class="flex items-center gap-2 pe-14">
                  <ProjectMark :project="w" />
                  <span class="truncate font-medium text-highlighted">{{ w.name }}</span>
                </span>
                <span class="num truncate text-xs text-muted">
                  {{ w.prefs.extraDirs.length + 1 }} {{ w.prefs.extraDirs.length ? 'folders' : 'folder' }} ·
                  {{ threads.length }} {{ threads.length === 1 ? 'session' : 'sessions' }}
                </span>
              </button>
              <div class="acts">
                <component
                  :is="armed.has(w.id) ? UDropdownMenu : Bare"
                  :items="armed.has(w.id) ? actions(w) : undefined"
                  :content="{ align: 'end' }"
                  @update:open="clearLight"
                >
                  <button
                    type="button"
                    class="act more"
                    :aria-label="`Actions for ${w.name}`"
                    aria-haspopup="menu"
                  >
                    <UIcon
                      name="i-lucide-ellipsis"
                      class="size-4"
                    />
                  </button>
                </component>
                <button
                  type="button"
                  class="act"
                  :title="`New session in ${w.name}`"
                  :aria-label="`New session in ${w.name}`"
                  @click="background(() => newSessionIn(w), report)"
                >
                  <UIcon
                    name="i-lucide-plus"
                    class="size-4.5"
                  />
                </button>
              </div>
            </div>
            <button
              type="button"
              class="card add"
              @click="background(() => create(), report)"
            >
              <UIcon
                name="i-lucide-plus"
                class="size-4"
              />
              New project…
            </button>
          </div>
          <button
            type="button"
            class="link self-start text-left"
            @click="background(newConversation, report)"
          >
            <UIcon
              name="i-lucide-message-square-dashed"
              class="size-4 shrink-0"
            />
            <span><span class="font-medium text-default">No project</span> · Start a one-off conversation</span>
          </button>
        </section>

        <section
          v-else-if="!needsOmp"
          class="flex flex-col gap-2"
          aria-label="Start a conversation"
        >
          <button
            type="button"
            class="recent"
            @click="background(() => create(), report)"
          >
            <UIcon
              name="i-lucide-folder-plus"
              class="size-5 shrink-0 text-primary"
            />
            <span>
              <span class="font-medium text-highlighted">New project…</span>
              <span class="block text-sm text-muted">Choose one or more folders to work in.</span>
            </span>
          </button>
          <button
            type="button"
            class="recent"
            @click="background(newConversation, report)"
          >
            <UIcon
              name="i-lucide-message-square-dashed"
              class="size-5 shrink-0 text-muted"
            />
            <span>
              <span class="font-medium text-highlighted">No project</span>
              <span class="block text-sm text-muted">Start a one-off conversation in its own empty folder.</span>
            </span>
          </button>
        </section>

        <button
          v-if="!all && !needsOmp"
          type="button"
          class="link self-start"
          aria-haspopup="dialog"
          @click="collab()"
        >
          <UIcon
            name="i-lucide-users"
            class="size-4"
          />
          Collab…
        </button>

        <details
          v-if="!all && ws.outside.value.length"
          class="text-sm text-muted"
        >
          <summary class="cursor-pointer">
            Not in a project · {{ ws.outside.value.length }}
          </summary>
          <p class="my-2 text-xs text-muted">
            These conversations are still on disk. Create a project to continue one.
          </p>
          <div
            v-for="group in ws.outside.value"
            :key="group.path"
          >
            <div class="flex items-center gap-2">
              <button
                class="recent min-w-0 flex-1"
                :aria-expanded="expanded === group.path"
                @click="expanded = expanded === group.path ? undefined : group.path"
              >
                <UIcon
                  :name="expanded === group.path ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
                  class="size-4 shrink-0"
                />
                <span class="truncate">{{ tilde(group.path, ws.home.value) }}</span>
                <small class="num text-dimmed">{{ group.sessions.length }}</small>
              </button>
              <button
                class="recent text-xs"
                @click="background(() => create([group.path]), report)"
              >
                Make a project…
              </button>
            </div>
            <div
              v-if="expanded === group.path"
              class="ms-6 flex flex-col"
            >
              <button
                v-for="n in conversations(group.sessions)"
                :key="n.meta.file"
                class="recent"
                @click="background(() => openHistory(n.meta), report)"
              >
                <span class="min-w-0 flex-1 truncate">{{ n.label ?? 'Untitled' }}</span>
                <small class="text-dimmed">{{ shortAgo(n.meta.lastActivityMs, now.getTime()) }}</small>
              </button>
            </div>
          </div>
        </details>
      </UContainer>
    </template>
  </UDashboardPanel>
</template>

<style scoped>
.home { container-type: inline-size; }
/* Only the etching needs the full illustration height beside the greeting. */
:root:not([data-preset="digitization"]) .home .horizon { margin-block: -12px; }
.home-label { font-size: 15px; font-weight: 600; color: var(--ui-text-highlighted); }
.link { display: inline-flex; align-items: center; gap: 5px; padding-block: 4px; font-size: 13px; color: var(--ui-text-muted); }
.link:hover { color: var(--ui-text-highlighted); }
.cards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
@container (width < 640px) { .cards { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@container (width < 440px) {
  .cards { grid-template-columns: 1fr; }
  .home .horizon { display: none; }
}
@media (max-height: 540px) {
  .home .horizon { display: none; }
}
@media (max-height: 760px), (max-width: 540px) {
  .home { padding-top: calc(var(--ui-header-height) + 1rem); gap: 1rem; }
  .home .recent { padding-block: 6px; }
}
/* Clear the header's blur even in short windows. */
:root[data-preset="digitization"] .home { padding-top: calc(var(--ui-header-height) + 2rem); }
.card { position: relative; min-width: 0; border: 1px solid var(--ui-border); border-radius: 12px; }
.card:hover { background: var(--ui-bg-muted); border-color: var(--ui-border-accented); }
.card[data-lit], .cards:not(:has([data-lit])) .card:has(:focus-visible) { --light: ''; }
@media (hover: hover) and (prefers-reduced-motion: reduce) {
  .cards:not(:has(:focus-visible)) .card:hover { --light: ''; }
}
:root:not([data-preset="minimal"]) .card:not(.add) {
  isolation: isolate;
  &::before, &::after {
    content: var(--light, none);
    position: absolute;
    inset: -1px;
    z-index: -1;
    border-radius: inherit;
    pointer-events: none;
    background: radial-gradient(circle 88px at var(--spot, 50% 0%), var(--ui-primary), transparent);
  }
  &::before {
    padding: 1px;
    mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
    mask-composite: exclude;
    opacity: .8;
  }
  &::after { opacity: .1; }
}
:root[data-preset="digitization"] .card:not(.add)::after { mask: url('/composer-fringe.svg'); opacity: .28; }
:root[data-preset="technical"] .card::after { display: none; }
.card .open { display: flex; flex-direction: column; gap: 10px; width: 100%; padding: 12px 14px; text-align: left; font-size: 14px; border-radius: inherit; }
.card.add { display: flex; align-items: center; justify-content: center; gap: 6px; min-height: 56px; border-style: dashed; font-size: 14px; color: var(--ui-text-muted); }
.card.add:hover { color: var(--ui-text-highlighted); }
.acts { position: absolute; top: 12px; right: 8px; display: flex; }
.act { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 7px; color: var(--ui-text-muted); }
.act:hover, .act[data-state="open"] { background: var(--ui-bg-accented); color: var(--ui-text-highlighted); }
@media (hover: hover) {
  .card:not(:hover, :focus-within) .more:not([data-state="open"]) { opacity: 0; }
}
.home button:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: -2px; }
.recent {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 9px 8px;
  font-size: 14px;
  text-align: left;
  color: var(--ui-text);
  border-radius: 7px;
  transition: background-color .15s ease-out;
}
.recent:hover { background: var(--ui-bg-elevated); }
:root[data-preset="technical"] .home-label { font-family: var(--font-mono); font-size: 11px; letter-spacing: .06em; text-transform: uppercase; }
</style>
