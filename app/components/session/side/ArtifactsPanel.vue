<script setup lang="ts">
// The Artifacts tab: what omp made for the user in this session (Ompi Artifacts, plans/ARTIFACTS.md:
// files in `local://artifacts/`, with their versions) as a grid of tiles, each showing the start
// of its artifact (plans/W19-artifact-fold.md §3.4), then, folded, every other file in the
// session's folder: full tool output, plans, subagent transcripts, images. Read-only; text and
// images open in place, anything can be revealed in the file manager.
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import type { Session } from '~/composables/useSession'
import { background, errorText } from '~/utils/background'
import { vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { KIND_LABEL, artifactOfListing, kindOf, titleOf } from '~/utils/omp/artifacts'
import { host } from '~/utils/omp/host'
import type { Artifact, ArtifactContent, ArtifactHistory } from '~/utils/omp/host'

const props = defineProps<{ session: Session, active: boolean }>()
/** Open an artifact on the stage (`ArtifactStage`). */
const emit = defineEmits<{ open: [artifact: { name: string, path: string }] }>()
const report = useReport()()

const pane = ref<HTMLElement>()
const grid = ref<HTMLElement>()
const list = shallowRef<Artifact[]>([])
const history = shallowRef<ArtifactHistory[]>([])
const loading = ref(false)
const error = ref('')
const query = ref('')
const othersOpen = ref(false)
const shown = shallowRef<{ artifact: Artifact, content?: ArtifactContent }>()

// A path and setup entries can both exist in memory before the first message is saved.
const savedFile = computed(() => props.active && (props.session.entries.value.some(e => e.type === 'message') || props.session.partial.value)
  ? props.session.sessionFile.value
  : undefined)
let listedFile: string | undefined
let loadGen = 0
async function load(): Promise<void> {
  const gen = ++loadGen
  const file = savedFile.value
  if (props.active && listedFile !== file) {
    listedFile = file
    list.value = []
    history.value = []
    query.value = ''
    othersOpen.value = false
    error.value = ''
    shown.value = undefined
  }
  if (!file) {
    shown.value = undefined
    loading.value = false
    return
  }
  loading.value = true
  try {
    const files = await host.artifacts(file)
    if (gen !== loadGen) return
    // History replays every transcript. With no artifact tiles there is nothing to replay.
    const versions = files.some(f => artifactOfListing(f.name)) ? await host.artifactHistory(file) : []
    if (gen !== loadGen) return
    list.value = files
    history.value = versions
    error.value = ''
    const previous = shown.value?.artifact
    if (previous) {
      const current = files.find(f => f.name === previous.name)
      if (!current) shown.value = undefined
      else if (current.modified !== previous.modified || current.size !== previous.size) void show(current)
    }
  }
  catch (e) {
    if (gen === loadGen) error.value = errorText(e)
  }
  finally {
    if (gen === loadGen) loading.value = false
  }
}
watch([() => props.active, savedFile, () => props.active && props.session.settled.value], ([active, file, settled], [wasActive, previous]) => {
  if (active !== wasActive || file !== previous || settled) void load()
}, { immediate: true })
onBeforeUnmount(() => {
  loadGen++
  shown.value = undefined
})

const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const made = computed(() => {
  const files = new Map<string, Artifact>()
  for (const a of list.value) {
    const name = artifactOfListing(a.name)
    if (name) files.set(name, a)
  }
  return history.value.flatMap(({ name, versions }) => {
    const a = files.get(name)
    if (!a) return []
    const title = titleOf(name)
    const type = kindOf(name)
    const changed = date.format(versions.at(-1)?.at ?? a.modified)
    return [{ a, name, title, type, changed, versions: versions.length, search: `${name} ${title} ${type}`.toLowerCase() }]
  })
})

const others = computed(() => list.value.filter(f => !artifactOfListing(f.name)))
/** The other files are reference, and a long session has thousands (a subagent run's outputs):
 *  they render only while their list is open, and only the newest OTHERS_SHOWN (plans/W13 O8). */
const OTHERS_SHOWN = 200
const term = computed(() => query.value.trim().toLowerCase())
const matches = computed(() => term.value ? made.value.filter(m => m.search.includes(term.value)) : made.value)
const PAGE = 60
const limit = ref(PAGE)
const tiles = computed(() => matches.value.length > limit.value ? matches.value.slice(0, limit.value) : matches.value)
const files = computed(() => term.value ? others.value.filter(a => `${a.name} ${kind(a.name)}`.toLowerCase().includes(term.value)) : others.value)

// The parent keeps its scroll position across tab switches. Filtering temporarily starts at the top.
let unfilteredTop = 0
watch(term, async (q, was) => {
  const body = pane.value?.parentElement
  if (!body) return
  if (!was) unfilteredTop = body.scrollTop
  await nextTick()
  body.scrollTop = q ? 0 : unfilteredTop
})

// A preview can be a whole image. Keep only the visible rows and one nearby, and count
// outstanding IPC calls even if the user scrolls, filters or changes sessions meanwhile.
const previews = shallowReactive(new Map<string, ArtifactContent | undefined>())
const pending = new Set<string>()
const reading = new Set<string>()
function pump(): void {
  const file = savedFile.value
  if (!file || loading.value) return
  for (const name of pending) {
    if (reading.size >= 3) break
    if (reading.has(name)) continue
    pending.delete(name)
    reading.add(name)
    void readPreview(file, name, loadGen)
  }
}
async function readPreview(file: string, name: string, gen: number): Promise<void> {
  // An unreadable preview keeps its icon. Opening the file reports the actual error.
  const content = await host.artifactPreview(file, name).catch(() => undefined)
  if (gen === loadGen && previews.has(name)) {
    pending.delete(name)
    previews.set(name, content)
  }
  reading.delete(name)
  pump()
}

watchPostEffect((cleanup) => {
  if (!props.active || loading.value || !grid.value) return
  const items = tiles.value
  let live = true
  const observer = new IntersectionObserver((entries) => {
    if (!live) return
    for (const entry of entries) {
      const tile = items[Number((entry.target as HTMLElement).dataset.index)]!
      const name = tile.a.name
      if (entry.isIntersecting) {
        previews.set(name, undefined)
        // Pages get an icon only. Never read or run them for a thumbnail.
        if (tile.type !== 'page') pending.add(name)
      }
      else {
        pending.delete(name)
        previews.delete(name)
      }
    }
    pump()
  }, { root: pane.value?.parentElement, rootMargin: '170px 0px' })
  for (const button of grid.value.children) observer.observe(button)
  cleanup(() => {
    live = false
    observer.disconnect()
    pending.clear()
    previews.clear()
  })
})

const reveal = (path: string): MenuItems => [[{ label: `Show in ${fileManager}`, icon: 'i-lucide-folder-search', onSelect: () => background(() => revealItemInDir(path), report) }]]
const folderOf = computed(() => (savedFile.value ?? '').replace(/\.jsonl$/, ''))

async function show(artifact: Artifact): Promise<void> {
  const file = savedFile.value
  if (!file) return
  const request = { artifact }
  shown.value = request
  try {
    const content = await host.readArtifact(file, artifact.name)
    if (shown.value === request) shown.value = { artifact, content }
  }
  catch (e) {
    if (shown.value !== request) return
    shown.value = undefined
    report(errorText(e))
  }
}

function size(n: number): string {
  return n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} kB` : `${(n / 1024 ** 2).toFixed(1)} MB`
}
/** What a file is, for the line under its name. */
function kind(name: string): string {
  if (/\.(png|jpe?g|gif|webp)$/i.test(name)) return 'Image'
  if (name.endsWith('.md')) return 'Document'
  if (name.endsWith('.jsonl') || name.endsWith('.json')) return 'Data'
  if (name.endsWith('.log')) return 'Tool output'
  return 'File'
}
</script>

<template>
  <div
    ref="pane"
    class="side-pane"
  >
    <div
      v-if="query || list.length >= 12"
      class="sticky top-0 z-10 bg-default py-1"
    >
      <UInput
        v-model="query"
        type="search"
        icon="i-lucide-search"
        placeholder="Filter by name, title or type"
        aria-label="Filter by name, title or type"
        size="sm"
        class="w-full"
        @keydown.esc.stop.prevent="query = ''"
      />
    </div>
    <div
      v-if="tiles.length"
      ref="grid"
      class="catalog"
    >
      <button
        v-for="(m, i) in tiles"
        :key="m.a.name"
        v-menu="() => reveal(m.a.path)"
        type="button"
        class="tile"
        :data-index="i"
        :title="`${m.a.path}\nVersion ${m.versions} · Changed ${m.changed}`"
        @click="emit('open', { name: m.name, path: m.a.path })"
      >
        <ArtifactThumbnail
          :name="m.a.name"
          :previews="previews"
        />
        <span class="flex min-w-0 flex-col px-2.5 pt-1.5 pb-2">
          <span class="truncate text-[13px] text-default">{{ m.title }}</span>
          <small class="truncate text-xs text-muted">{{ m.name }}</small>
          <small class="truncate text-xs text-dimmed">{{ KIND_LABEL[m.type] }} · Version <span class="num">{{ m.versions }}</span></small>
        </span>
      </button>
    </div>
    <UButton
      v-if="tiles.length < matches.length"
      variant="ghost"
      color="neutral"
      class="mt-2"
      block
      :label="`Show more · ${(matches.length - tiles.length).toLocaleString()} left`"
      @click="limit += PAGE"
    />
    <p
      v-if="term && !files.length && !tiles.length"
      class="side-note"
      role="status"
    >
      No matching files.
    </p>
    <details
      v-if="files.length"
      :open="othersOpen"
      @toggle="othersOpen = ($event.target as HTMLDetailsElement).open"
    >
      <summary class="cursor-default pb-1 text-xs text-muted select-none">
        Session files <span class="num">{{ files.length }}</span>
      </summary>
      <template v-if="othersOpen">
        <button
          v-for="a in files.slice(0, OTHERS_SHOWN)"
          :key="a.name"
          v-menu="() => reveal(a.path)"
          type="button"
          class="-mx-2 flex w-[calc(100%+1rem)] flex-col rounded-md px-2 py-1.5 text-left text-[13px] text-default hover:bg-elevated"
          :title="a.path"
          @click="show(a)"
        >
          <span class="truncate">{{ a.name }}</span>
          <small class="text-xs text-dimmed">{{ kind(a.name) }} · <span class="num">{{ size(a.size) }}</span> · {{ date.format(a.modified) }}</small>
        </button>
        <button
          v-if="files.length > OTHERS_SHOWN"
          type="button"
          class="side-note mt-1 flex items-center gap-1 hover:text-highlighted"
          @click="background(() => revealItemInDir(folderOf), report)"
        >
          And {{ (files.length - OTHERS_SHOWN).toLocaleString() }} more: show the folder in {{ fileManager }}<UIcon
            name="i-lucide-chevron-right"
            class="size-3.5"
          />
        </button>
      </template>
    </details>
    <p
      v-if="error"
      class="text-xs text-error"
    >
      {{ error }}
    </p>
    <p class="side-note flex items-center gap-1">
      <span
        v-if="!list.length && !loading && !error"
        class="etching parcel mr-2"
        aria-hidden="true"
      />
      <UIcon
        v-if="!made.length"
        name="i-mg-sparkle"
        class="deco artifact-glyph mr-1.5 size-7 shrink-0 text-dimmed"
      />
      <span
        v-if="loading && !list.length"
        class="flex-1"
        role="status"
      >Loading files…</span>
      <span
        v-else
        class="flex-1"
      >{{ made.length
        ? 'Pages, tables and files omp made in this session. Open one to view it.'
        : list.length ? 'omp hasn\'t made anything for you in this session yet.'
          : savedFile ? 'omp hasn\'t saved any files for this session yet.' : 'The session has no file yet.' }}</span>
      <UButton
        icon="i-lucide-refresh-cw"
        size="xs"
        variant="ghost"
        aria-label="Reload"
        :disabled="!savedFile"
        :loading="loading"
        @click="load"
      />
    </p>

    <UModal
      :open="!!shown"
      :title="shown?.artifact.name"
      :ui="{ content: 'max-w-4xl' }"
      @update:open="!$event && (shown = undefined)"
    >
      <template #body>
        <p
          v-if="!shown?.content"
          class="text-sm text-muted"
          role="status"
        >
          Loading file…
        </p>
        <template v-else>
          <template v-if="shown.content.kind === 'text'">
            <pre class="max-h-[70vh] overflow-auto text-xs break-all whitespace-pre-wrap">{{ shown.content.text }}</pre>
            <p
              v-if="shown.content.truncated"
              class="mt-2 text-xs text-muted"
            >
              Showing the first 512 kB.
            </p>
          </template>
          <img
            v-else-if="shown.content.kind === 'image'"
            :src="`data:${shown.content.mime};base64,${shown.content.base64}`"
            :alt="shown.artifact.name"
            class="max-h-[70vh] w-full object-contain"
          >
          <p
            v-else-if="shown.content.kind === 'binary'"
            class="text-sm text-muted"
          >
            A binary file of {{ size(shown.content.size) }}. Reveal it in {{ fileManager }} to open it.
          </p>
        </template>
      </template>
    </UModal>
  </div>
</template>

<style scoped>
/* As many columns as the view's width holds; it starts at two (app.vue, VIEW_START). */
.catalog { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
.tile { display: flex; flex-direction: column; min-width: 0; overflow: hidden; text-align: left; border: 1px solid var(--ui-border); border-radius: 10px; transition: border-color .15s ease-out; }
.tile:hover { border-color: var(--ui-border-accented); }
.tile:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; }
</style>
