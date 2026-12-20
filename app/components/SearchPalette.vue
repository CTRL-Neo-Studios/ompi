<script setup lang="ts">
import type { CommandPaletteItem } from '@nuxt/ui'
import type { SearchHit, SessionMeta } from '~/utils/omp/types'
import type { SessionNode } from '~/utils/sessions'
import { shortAgo } from '~/utils/sessions'
import { matchingTitles, matchPattern, matchWords, searchTerms, threadTitle } from '~/utils/search'
import { baseName } from '~/utils/paths'
import { background } from '~/utils/background'

const filters = ['All', 'Sessions', 'Messages', 'Projects', 'Actions'] as const
type Filter = typeof filters[number]
interface Row {
  key: string
  section: string
  label: string
  icon?: string
  suffix?: string
  age?: string
  item?: CommandPaletteItem
  meta?: SessionMeta
  hit?: SearchHit
  project?: string
  more?: string
}

const { paletteOpen: open, paletteTerm: term, paletteMessages: prompts, backToSearch, searchTarget } = useUi()
const tabs = useTabs()
const ws = useWorkspaces()
const overview = useProjectOverview()
const openHistory = useOpenHistory()
const report = useReport()()
const toast = useToast()
const field = useTemplateRef('field')
const results = useTemplateRef('results')
const filterBar = useTemplateRef('filterBar')
const { settings } = useSettings()
const scope = ref('')
const filter = ref<Filter>('All')
const selected = ref<string>()
const appendHistory = ref(false)
const expanded = reactive(new Set<string>())
const submenu = shallowRef<CommandPaletteItem>()
const main = computed(() => !prompts.value && !submenu.value)
const words = computed(() => searchTerms(term.value))
const pattern = computed(() => matchPattern(words.value))
const actions = useActions(scope)
const include = (kind: Filter) => filter.value === 'All' || filter.value === kind
const history = useSessionSearch(scope, computed(() => open.value && main.value && include('Messages')))
const named = computed(() => [...ws.workspaces.value, ...ws.hiddenWorkspaces.value])
const projects = computed(() => [
  { label: 'All projects', id: '*' },
  ...named.value.map(w => ({ label: w.name, id: w.id })),
  ...(ws.noProject.value ? [{ label: 'No project', id: ws.noProject.value.id }] : []),
])
const status = computed(() => {
  if (!main.value || !include('Messages')) return ''
  if (history.tooShort.value) return filter.value === 'Messages' ? 'Type at least 3 characters to search messages.' : ''
  if (ws.ompError.value || history.failed.value) return 'Message history is unavailable.'
  return history.loading.value ? 'Searching messages…' : ''
})
async function retry() {
  if (ws.ompError.value) await ws.recheck()
  history.retry()
}
const scopeLabel = (m: SessionMeta) => ws.byPath(m.cwd, m.file)?.name ?? baseName(m.cwd)

function sessionRow(n: SessionNode, section: string): Row {
  return { section, key: `session:${n.meta.file}`, label: threadTitle(n), meta: n.meta, icon: 'i-lucide-message-square', suffix: scopeLabel(n.meta), age: shortAgo(n.latestMs) }
}

const titles = computed(() => matchingTitles(history.index.value.threads, words.value, filter.value === 'All' ? 5 : 50))
const rows = computed(() => {
  const out: Row[] = []
  if (!open.value) return out
  const query = words.value
  const all = filter.value === 'All'
  const messages: Row[] = appendHistory.value ? [] : out
  if (main.value) {
    if (include('Sessions')) {
      for (const n of titles.value.exact) out.push(sessionRow(n, 'Sessions'))
    }
    if (include('Messages')) {
      for (const { thread, matches } of history.groups.value) {
        const file = thread.meta.file
        const shown = expanded.has(file) ? matches.length : 1
        for (let i = 0; i < shown; i++) {
          const hit = matches[i]!
          messages.push({
            section: 'In conversations', key: `message:${hit.file}:${hit.entryId}`, label: threadTitle(thread),
            hit, suffix: scopeLabel(thread.meta), age: shortAgo(hit.atMs || thread.latestMs),
          })
        }
        if (matches.length > 1) {
          const count = matches.length - 1
          messages.push({ section: 'In conversations', key: `more:${file}`, more: file,
            label: expanded.has(file) ? 'Show fewer matches' : `${count} more ${count === 1 ? 'match' : 'matches'}` })
        }
      }
    }
    if (include('Sessions')) {
      for (const n of titles.value.other) out.push(sessionRow(n, query.length ? 'Sessions' : 'Recent conversations'))
    }
    if (include('Projects') && (!all || query.length)) {
      for (const w of named.value) {
        if ((scope.value && w.id !== scope.value) || !matchWords(w.name, query)) continue
        out.push({ section: 'Projects', key: `project:${w.id}`, project: w.id, label: w.name, icon: 'i-lucide-layers',
          suffix: w.prefs.extraDirs.length ? `${w.prefs.extraDirs.length + 1} folders` : '1 folder' })
      }
    }
    if (!include('Actions')) return out
  }
  const groups = submenu.value
    ? [{ id: 'sub', label: submenu.value.label, items: submenu.value.children }]
    : prompts.value ? actions.messages.value : actions.groups.value
  const common = main.value && all && !query.length
  const items: Row[] = []
  for (const group of groups) {
    if (common && group.id !== 'sessions' && group.id !== 'app') continue
    if (!query.length && group.id.startsWith('cmd-')) continue
    for (const [i, item] of (group.items ?? []).entries()) {
      if (common && !item.kbds) continue
      if (query.length && !matchWords(`${item.label} ${item.suffix ?? ''} ${item.description ?? ''}`, query)) continue
      items.push({
        section: main.value && all ? 'Actions' : group.label || 'Actions', key: `${group.id}:${i}:${item.label}`,
        label: item.label || '', icon: item.icon, suffix: item.suffix, item,
      })
    }
  }
  if (query.length) {
    const phrase = query.join(' ')
    items.sort((a, b) => Number(b.label.toLowerCase() === phrase) - Number(a.label.toLowerCase() === phrase))
  }
  const shown = main.value && all ? items.slice(0, 6) : items
  for (const item of shown) out.push(item)
  if (appendHistory.value) for (const message of messages) out.push(message)
  return out
})

const active = computed(() => {
  const i = rows.value.findIndex(r => r.key === selected.value)
  return i < 0 ? rows.value.findIndex(r => !r.item?.disabled) : i
})
function focus() {
  field.value?.inputRef?.focus({ preventScroll: true })
}
function reset() {
  appendHistory.value = false
  expanded.clear()
  selected.value = undefined
  if (results.value) results.value.scrollTop = 0
}
function revealFilter(button: Element | null | undefined) {
  const bar = filterBar.value
  if (bar && bar.scrollWidth > bar.clientWidth) {
    button?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'instant' })
  }
}
useResizeObserver(filterBar, () => revealFilter(filterBar.value?.querySelector('[aria-pressed="true"]')))

function chooseFilter(kind: Filter, event: MouseEvent) {
  const button = event.currentTarget as HTMLButtonElement
  const travel = kind !== filter.value && settings.value.appearance.layout !== 'minimal'
    && !matchMedia('(prefers-reduced-motion: reduce)').matches
  // Read the moving fill, not the old button, so a rapid second choice continues from mid-flight.
  const from = travel && filterBar.value?.querySelector('.filter-fill')?.getBoundingClientRect()
  const to = from && button.getBoundingClientRect()
  revealFilter(button)
  filter.value = kind
  reset()
  focus()
  if (from && to && to.width) {
    nextTick(() => button.querySelector('.filter-fill')?.animate([
      { transform: `translateX(${from.left - to.left}px) scaleX(${from.width / to.width})` },
      { transform: 'none' },
    ], { duration: 120, easing: 'ease-out' }))
  }
}
function chooseScope(id: string) {
  scope.value = id === '*' ? '' : id
  reset()
  requestAnimationFrame(focus)
}
function move(dir: 1 | -1) {
  const list = rows.value
  for (let i = active.value + dir; i >= 0 && i < list.length; i += dir) {
    if (list[i]!.item?.disabled) continue
    // Keep the visible rows in place once the user has started navigating them.
    if (history.loading.value && filter.value === 'All') appendHistory.value = true
    selected.value = list[i]!.key
    return
  }
}
// Track a row by identity, not by position, while history arrives or a group expands.
watch([active, selected, results], () => {
  if (selected.value) results.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
}, { flush: 'post' })

let parentTerm = ''
function back() {
  if (!submenu.value) return
  submenu.value = undefined
  term.value = parentTerm
  reset()
  focus()
}
let afterClose: (() => void) | undefined
function onCloseAutoFocus(e: Event) {
  if (!afterClose) return
  e.preventDefault()
  const run = afterClose
  afterClose = undefined
  run()
}
function pick(row: Row, e: Event) {
  if (row.item?.disabled) return
  selected.value = row.key
  if (row.more) {
    if (!expanded.delete(row.more)) {
      const i = active.value
      expanded.add(row.more)
      selected.value = rows.value[i]?.key
    }
    focus()
    return
  }
  if (row.item?.children) {
    parentTerm = term.value
    submenu.value = row.item
    term.value = ''
    reset()
    nextTick(focus)
    return
  }
  if (row.item) {
    // Release the dialog's focus trap before opening a picker or returning to the composer.
    afterClose = () => row.item!.onSelect?.(e)
    open.value = false
    return
  }
  const saved = { term: term.value, scope: scope.value, filter: filter.value, expanded: [...expanded], append: appendHistory.value }
  background(async () => {
    if (row.project) {
      if (!await overview(row.project).result) return
    }
    else {
      const meta = row.hit ? ws.sessionByFile(row.hit.file) : row.meta
      if (!meta || !await openHistory(meta)) return
    }
    open.value = false
    backToSearch.value = () => {
      term.value = saved.term
      filter.value = saved.filter
      scope.value = saved.scope
      selected.value = row.key
      appendHistory.value = saved.append
      for (const file of saved.expanded) expanded.add(file)
      open.value = true
    }
    if (row.hit) {
      const session = tabs.activeSession.value
      if (session) session.openAgent.value = undefined
      searchTarget.value = { entryId: row.hit.entryId, query: saved.term }
    }
  }, report)
}
function keydown(e: KeyboardEvent) {
  if (e.isComposing) return
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') move(e.key === 'ArrowDown' ? 1 : -1)
  else if (e.key === 'Enter') {
    const row = rows.value[active.value]
    if (row) pick(row, e)
  }
  else if (e.key === 'Backspace' && !term.value && submenu.value) back()
  else return
  e.preventDefault()
}
watch(searchTarget, (target, _, cleanup) => {
  if (!target) return
  const timer = setTimeout(() => {
    searchTarget.value = undefined
    toast.add({ title: 'This message isn’t available in the current conversation.', color: 'warning' })
  }, 30_000)
  cleanup(() => clearTimeout(timer))
})
watch(tabs.activeId, () => {
  searchTarget.value = undefined
  backToSearch.value = undefined
}, { flush: 'sync' })
watch(open, (on) => {
  if (on) {
    backToSearch.value = undefined
    searchTarget.value = undefined
    return
  }
  prompts.value = false
  submenu.value = undefined
  term.value = ''
  filter.value = 'All'
  scope.value = ''
  reset()
})
</script>

<template>
  <UModal
    v-model:open="open"
    :title="prompts ? 'Go to message' : 'Search'"
    :content="{ onOpenAutoFocus: (e: Event) => { e.preventDefault(); focus() }, onCloseAutoFocus }"
    :ui="{ content: 'nav-surface max-w-2xl rounded-2xl', overlay: 'search-scrim' }"
  >
    <template #content>
      <div class="flex items-center gap-2 px-3 py-2">
        <UButton
          v-if="submenu"
          icon="i-lucide-arrow-left"
          aria-label="Back"
          color="neutral"
          variant="ghost"
          @click="back"
        />
        <UInput
          ref="field"
          v-model="term"
          role="combobox"
          aria-label="Search"
          aria-expanded="true"
          aria-controls="search-results"
          aria-autocomplete="list"
          :aria-activedescendant="active >= 0 ? `result-${active}` : undefined"
          autocomplete="off"
          :placeholder="submenu?.label || (prompts ? 'Go to a message in this session…' : 'Search projects, conversations, messages…')"
          autofocus
          icon="i-lucide-search"
          size="xl"
          variant="none"
          class="min-w-0 flex-1"
          :ui="{ base: 'ps-9 text-ellipsis', leading: 'ps-1.5' }"
          @update:model-value="reset"
          @keydown="keydown"
        />
        <USelectMenu
          v-if="main"
          :model-value="scope || '*'"
          :items="projects"
          value-key="id"
          aria-label="Search scope"
          :search-input="{ placeholder: 'Filter projects' }"
          color="neutral"
          variant="soft"
          size="sm"
          class="max-w-[34%]"
          :ui="{ content: 'min-w-52' }"
          @update:model-value="chooseScope"
        />
        <UButton
          icon="i-lucide-x"
          aria-label="Close search"
          size="sm"
          color="neutral"
          variant="ghost"
          @click="open = false"
        />
      </div>
      <div
        v-if="main"
        ref="filterBar"
        role="group"
        aria-label="Result type"
        class="isolate flex gap-1 overflow-x-auto px-3 py-2"
      >
        <button
          v-for="kind in filters"
          :key="kind"
          type="button"
          :aria-pressed="filter === kind"
          class="result-filter relative shrink-0 scroll-mx-1 rounded-full px-2.5 py-1 text-[13px] font-medium text-muted underline-offset-4 aria-pressed:text-highlighted aria-pressed:underline aria-[pressed=false]:hover:bg-elevated"
          @click="chooseFilter(kind, $event)"
        >
          <span
            v-if="filter === kind"
            aria-hidden="true"
            class="filter-fill pointer-events-none absolute inset-0 -z-10 origin-left rounded-full bg-primary/10"
          />
          {{ kind }}
        </button>
      </div>
      <div
        ref="results"
        class="h-[min(24rem,55vh)] overflow-y-auto overscroll-contain px-2 pb-2"
      >
        <div
          v-if="status"
          role="status"
          class="flex items-center gap-2 px-3 pt-3 text-sm text-muted"
        >
          <i
            v-if="history.loading.value"
            class="spin"
          />
          {{ status }}
          <UButton
            v-if="history.failed.value || ws.ompError.value"
            size="xs"
            label="Retry"
            variant="link"
            @click="retry"
          />
        </div>
        <div
          id="search-results"
          role="listbox"
          aria-label="Search results"
        >
          <template
            v-for="(r, i) in rows"
            :key="r.key"
          >
            <div
              v-if="r.section !== rows[i - 1]?.section"
              role="presentation"
              class="px-3 pt-3 pb-1 text-xs font-medium text-muted"
            >
              {{ r.section }}
            </div>
            <button
              :id="`result-${i}`"
              role="option"
              type="button"
              tabindex="-1"
              :aria-selected="active === i"
              :disabled="r.item?.disabled"
              class="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-50 aria-selected:bg-primary/10"
              :class="{ 'ps-10 text-xs text-primary': r.more }"
              @mousedown.prevent
              @click="pick(r, $event)"
            >
              <UIcon
                v-if="r.icon"
                :name="r.icon"
                class="size-4 shrink-0 text-muted"
              />
              <span class="min-w-0 flex-1">
                <span class="flex items-center gap-2">
                  <span
                    class="min-w-0 flex-1 truncate"
                    :class="{ 'font-medium text-highlighted': r.hit || r.meta }"
                  >{{ r.label }}</span>
                  <span
                    v-if="r.suffix"
                    class="max-w-[35%] truncate text-xs text-muted"
                  >{{ r.suffix }}</span>
                  <span
                    v-if="r.age"
                    class="num shrink-0 text-xs text-muted"
                  >· {{ r.age }}</span>
                </span>
                <span
                  v-if="r.hit"
                  class="mt-0.5 line-clamp-2 text-[13px] break-words text-muted"
                >
                  {{ r.hit.role === 'user' ? 'You' : 'omp' }}:
                  <template
                    v-for="(part, j) in pattern ? r.hit.snippet.split(pattern) : [r.hit.snippet]"
                    :key="j"
                  ><mark
                    v-if="j % 2"
                    class="rounded-sm bg-primary/15 font-medium text-highlighted"
                  >{{ part }}</mark><template v-else>{{ part }}</template></template>
                </span>
                <span
                  v-else-if="r.item?.description"
                  class="block truncate text-xs text-muted"
                >{{ r.item.description }}</span>
              </span>
              <UIcon
                v-if="r.item?.children?.length"
                name="i-lucide-chevron-right"
                class="size-4 text-muted"
              />
              <span
                v-if="r.item?.kbds"
                class="flex gap-1"
              >
                <UKbd
                  v-for="(key, j) in r.item.kbds"
                  :key="j"
                  :value="typeof key === 'object' ? key.value : key"
                  size="sm"
                />
              </span>
            </button>
          </template>
        </div>
        <p
          v-if="!rows.length && !status"
          role="status"
          class="py-10 text-center text-sm text-muted"
        >
          <span
            class="etching telescope mx-auto mb-3"
            aria-hidden="true"
          />
          No matches
        </p>
      </div>
      <div class="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 px-4 py-2 text-xs text-muted">
        <span>↑ ↓ &nbsp; Navigate</span><span>↵ &nbsp; Open</span><span>Esc &nbsp; Close</span>
      </div>
    </template>
  </UModal>
</template>

<style scoped>
.result-filter:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; }
/* Keep the ordered edge anchored to the destination, never stretched by the travelling fill. */
:root[data-preset="digitization"] .result-filter[aria-pressed="true"]::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  border-radius: inherit;
  background: var(--ui-primary);
  opacity: .16;
  mask: url('/bayer-edge.svg') left center / 64px 8px repeat-y;
}
</style>
