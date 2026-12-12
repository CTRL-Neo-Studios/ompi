<script setup lang="ts">
// History (plans/W33-git-window.md §3.1 "History", §3.2): a search box with Filter beside it and
// the filter's chips, then the commits a page at a time, two lines each, the graph a narrow
// margin at their left. A commit opened takes the list's place (GitCommit); the list stays as
// it was under it, so going back is instant.
import type { Repo } from '~/composables/useRepo'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { vMenu } from '~/utils/menus'
import { PAGE, filterChips, hashLike, lanes, logArgs, parseLog } from '~/utils/omp/repo'
import type { Commit, LogFilter } from '~/utils/omp/repo'
import { shortAgo } from '~/utils/sessions'
import GitCommit, { useCommitActions } from './GitCommit.vue'

const props = defineProps<{ session: Session, repo: Repo }>()
const a = useCommitActions(props.session, props.repo)
const { filter, commit } = props.repo

const commits = shallowRef<Commit[]>([])
const done = ref(false)
const loading = ref(false)
const error = ref('')
/** Bumped by each read from the start, so a page read for the old filter is dropped. */
let gen = 0
async function page(fresh: boolean): Promise<void> {
  if (!fresh && (loading.value || done.value)) return
  const g = fresh ? ++gen : gen
  loading.value = true
  try {
    const got = parseLog(await a.git(logArgs(filter.value, fresh ? 0 : commits.value.length, props.repo.cur.value?.upstream)))
    if (g !== gen) return
    commits.value = fresh ? got : [...commits.value, ...got]
    done.value = got.length < PAGE
    error.value = ''
  }
  catch (e) {
    if (g === gen) error.value = errorText(e)
  }
  finally {
    if (g === gen) loading.value = false
  }
}

/** The commits still to push and to pull, against what the current branch follows. */
const ahead = shallowRef(new Set<string>())
const behind = shallowRef(new Set<string>())
async function loadTrack(): Promise<void> {
  const c = props.repo.cur.value
  const list = (n: number | undefined, range: string) => (c?.upstream && n
    ? a.git(['rev-list', '-n', '1000', range]).then(o => new Set(o.split('\n').filter(Boolean)), () => new Set<string>())
    : Promise.resolve(new Set<string>()))
  ;[ahead.value, behind.value] = await Promise.all([list(c?.ahead, `${c?.upstream}..HEAD`), list(c?.behind, `HEAD..${c?.upstream}`)])
}
const track = (sha: string) => (ahead.value.has(sha) ? 'to push' : behind.value.has(sha) ? 'to pull' : undefined)

// The branches as they stand: a fetch, commit or switch moves one, and the list reads again.
const refsKey = computed(() => props.repo.refs.value.branches.map(b => `${b.ref} ${b.sha}`).join('\n'))
watch(refsKey, () => {
  void loadTrack()
  void page(true)
}, { immediate: true })
watch(filter, () => void page(true), { deep: true })

const end = useTemplateRef<HTMLElement>('end')
useIntersectionObserver(end, ([e]) => {
  if (e?.isIntersecting && commits.value.length) void page(false)
})

// The search box: a hash that names a commit opens it; other text searches the messages.
const text = ref(filter.value.text ?? '')
watch(() => filter.value.text, t => (text.value = t ?? ''))
watchDebounced(text, async (raw) => {
  const t = raw.trim()
  if (hashLike(t)) {
    const sha = (await a.git(['rev-parse', '--verify', '--quiet', `${t}^{commit}`]).catch(() => '')).trim()
    if (sha) return props.repo.openCommit(sha)
  }
  filter.value.text = t || undefined
}, { debounce: 300 })

const branchItems = computed(() => {
  const names = (kind: string) => props.repo.refs.value.branches.filter(b => b.kind === kind).map(b => ({ label: b.name, value: b.name }))
  return [[{ label: 'All branches', value: 'all' }, { label: 'This branch', value: 'current' }], names('local'), names('remote')].filter(g => g.length)
})
const chips = computed(() => filterChips(filter.value))
function unset(key: keyof LogFilter): void {
  if (key === 'branch') filter.value.branch = 'all'
  else filter.value[key] = undefined
}
const filtered = computed(() => chips.value.length > 0 || !!filter.value.text)

// The graph (plans/W33 D3): lanes 10 px apart, at most five shown; one past them draws on the
// last. Rows are one fixed height, so a lane's line runs on from one row into the next.
const LANE = 10
const MAX_LANES = 5
const ROW = 40
const COLORS = ['info', 'success', 'warning', 'error', 'primary', 'secondary'].map(c => `var(--ui-color-${c}-500)`)
const graph = computed(() => lanes(commits.value))
const graphWidth = computed(() => Math.min(MAX_LANES, Math.max(1, ...graph.value.map(r => r.width))) * LANE)
const x = (lane: number) => (Math.min(lane, MAX_LANES - 1) + 0.5) * LANE
const color = (i: number) => COLORS[i % COLORS.length]
function path([x1, y1, x2, y2]: readonly number[]): string {
  const [ax, ay, bx, by] = [x(x1!), y1! * ROW, x(x2!), y2! * ROW]
  const my = (ay + by) / 2
  return ax === bx ? `M${ax} ${ay}V${by}` : `M${ax} ${ay}C${ax} ${my} ${bx} ${my} ${bx} ${by}`
}
const isHead = (name: string, kind: string) => kind === 'local' && name === props.repo.cur.value?.name
const REF_ICON: Record<string, string> = { local: 'i-lucide-git-branch', remote: 'i-lucide-cloud', tag: 'i-lucide-tag', head: 'i-lucide-locate-fixed' }
</script>

<template>
  <div>
    <GitCommit
      v-if="commit"
      :session="session"
      :repo="repo"
      :sha="commit"
      :track="track(commit)"
    />
    <div
      v-show="!commit"
      class="flex flex-col gap-2"
    >
      <div class="flex items-center gap-1">
        <UInput
          v-model="text"
          icon="i-lucide-search"
          placeholder="Search messages, or a hash"
          size="sm"
          class="min-w-0 flex-1"
        />
        <UPopover>
          <UButton
            label="Filter"
            trailing-icon="i-lucide-chevron-down"
            size="sm"
            variant="ghost"
          />
          <template #content>
            <div class="flex w-64 flex-col gap-2 p-3">
              <UFormField label="Branch">
                <USelectMenu
                  v-model="filter.branch"
                  :items="branchItems"
                  value-key="value"
                  size="sm"
                  class="w-full"
                />
              </UFormField>
              <UFormField label="Author">
                <UInput
                  v-model.lazy.trim="filter.author"
                  size="sm"
                  class="w-full"
                />
              </UFormField>
              <div class="flex gap-2">
                <UFormField
                  label="Since"
                  class="min-w-0 flex-1"
                >
                  <UInput
                    v-model.lazy="filter.since"
                    type="date"
                    size="sm"
                    class="w-full"
                  />
                </UFormField>
                <UFormField
                  label="Until"
                  class="min-w-0 flex-1"
                >
                  <UInput
                    v-model.lazy="filter.until"
                    type="date"
                    size="sm"
                    class="w-full"
                  />
                </UFormField>
              </div>
              <UFormField
                label="Path"
                help="A file or folder, from the repository's top."
              >
                <UInput
                  v-model.lazy.trim="filter.path"
                  size="sm"
                  class="w-full"
                />
              </UFormField>
            </div>
          </template>
        </UPopover>
      </div>
      <div
        v-if="chips.length"
        class="flex flex-wrap gap-1"
      >
        <UBadge
          v-for="c in chips"
          :key="c.key"
          :label="c.text"
          color="neutral"
          variant="subtle"
          size="sm"
          class="max-w-full"
        >
          <template #trailing>
            <button
              type="button"
              class="flex text-dimmed hover:text-default"
              :aria-label="`Remove ${c.text}`"
              @click="unset(c.key)"
            >
              <UIcon name="i-lucide-x" />
            </button>
          </template>
        </UBadge>
      </div>

      <p
        v-if="error"
        class="text-xs text-error"
      >
        {{ error }}
      </p>
      <USkeleton
        v-else-if="loading && !commits.length"
        class="h-24 w-full"
      />
      <p
        v-else-if="!commits.length"
        class="side-note"
      >
        {{ filtered ? 'Nothing matches.' : 'There are no commits yet.' }}
      </p>
      <div
        v-else
        class="flex flex-col"
      >
        <button
          v-for="(c, i) in commits"
          :key="c.sha"
          v-menu="() => a.menu(c)"
          type="button"
          class="crow"
          :style="{ height: `${ROW}px` }"
          :title="c.subject"
          @click="repo.openCommit(c.sha)"
        >
          <svg
            class="shrink-0"
            :width="graphWidth"
            :height="ROW"
            aria-hidden="true"
          >
            <path
              v-for="(l, k) in graph[i]!.lines"
              :key="k"
              :d="path(l)"
              :stroke="color(l[4])"
              stroke-width="1.5"
              fill="none"
            />
            <circle
              :cx="x(graph[i]!.col)"
              :cy="ROW / 2"
              r="3"
              :fill="color(graph[i]!.color)"
            />
          </svg>
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="flex min-w-0 items-center gap-1">
              <span class="min-w-0 flex-1 truncate">{{ c.subject }}</span>
              <span
                v-for="r in c.refs"
                :key="r.kind + r.name"
                class="ref"
                :class="{ cur: isHead(r.name, r.kind) }"
                :title="r.name"
              >
                <UIcon
                  :name="REF_ICON[r.kind]!"
                  class="shrink-0"
                />
                <span class="min-w-0 truncate">{{ r.name }}</span>
              </span>
            </span>
            <span class="truncate text-xs text-muted">
              {{ c.author }} · {{ shortAgo(c.date) }}<template v-if="track(c.sha)"> · {{ track(c.sha) }}</template>
            </span>
          </span>
        </button>
        <div ref="end" />
        <USkeleton
          v-if="loading"
          class="mt-1 h-8 w-full"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.crow { display: flex; align-items: center; gap: 6px; margin: 0 -8px; padding: 0 8px 0 4px; border-radius: 6px; font-size: 13px; color: var(--ui-text); text-align: left; }
.crow:hover { background: var(--ui-bg-elevated); }
.ref { display: inline-flex; flex: none; align-items: center; gap: 2px; max-width: 40%; padding: 0 4px; border: 1px solid var(--ui-border); border-radius: 4px; font-size: 11px; color: var(--ui-text-muted); }
.ref.cur { border-color: var(--ui-border-accented); color: var(--ui-text-highlighted); font-weight: 600; }
</style>
