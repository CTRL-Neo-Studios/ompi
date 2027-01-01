<script setup lang="ts">
// Browse one folder at a time. Only a search (or choosing a move destination) needs descendants.
import type { DropdownMenuItem } from '@nuxt/ui'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import type { Session } from '~/composables/useSession'
import { background, errorText } from '~/utils/background'
import { vMenu } from '~/utils/menus'
import { KIND_LABEL } from '~/utils/omp/artifacts'
import { artifactCatalog, below, catalogPage } from '~/utils/omp/artifact-catalog'
import type { ArtifactAction, ArtifactCatalog, Organize } from '~/utils/omp/artifact-catalog'
import { host } from '~/utils/omp/host'
import type { Artifact, ArtifactContent } from '~/utils/omp/host'
import { baseName, inside, parentOf } from '~/utils/paths'

const props = defineProps<{
  session: Session
  active: boolean
  location?: { folder: string, seq: number }
  organize: Organize
}>()
/** Open an artifact on the stage (`ArtifactStage`). */
const emit = defineEmits<{ open: [artifact: { name: string, path: string }] }>()
const report = useReport()()

const pane = ref<HTMLElement>()
const current = ref<HTMLElement>()
const grid = ref<HTMLElement>()
const ui = useUi()
const folder = ref('')
const parents = computed(() => {
  const items: DropdownMenuItem[] = []
  for (let path = parentOf(folder.value); path; path = parentOf(path)) {
    items.unshift({ label: baseName(path), onSelect: () => browse(path) })
  }
  return items
})
const query = ref('')
const term = computed(() => query.value.trim().toLowerCase())
const searching = computed(() => !!term.value)
const listing = shallowRef<ArtifactCatalog>()
const results = shallowRef<ArtifactCatalog>()
const loading = ref(false)
const error = ref('')
const missing = ref('')
const request = shallowRef<ArtifactAction>()
const PAGE = 60
const limit = ref(PAGE)
const page = computed(() => {
  const catalog = searching.value ? results.value : listing.value
  return catalog ? catalogPage(catalog, term.value, limit.value) : { folders: [], tiles: [], left: 0 }
})
const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

// A path and setup entries can both exist in memory before the first message is saved.
const savedFile = computed(() => props.session.entries.value.some(e => e.type === 'message') || props.session.partial.value
  ? props.session.sessionFile.value
  : undefined)
const otherFiles = shallowRef<Artifact[]>()
const othersOpen = ref(false)
const otherError = ref('')
const otherQuery = ref('')
const shown = shallowRef<{ artifact: Artifact, content?: ArtifactContent }>()
const OTHERS_SHOWN = 200
const files = computed(() => {
  const all = otherFiles.value ?? []
  const q = otherQuery.value.trim().toLowerCase()
  return q ? all.filter(a => `${a.name} ${kind(a.name)}`.toLowerCase().includes(q)) : all
})

function browse(path: string) {
  missing.value = ''
  query.value = ''
  folder.value = path
}
watch(savedFile, () => {
  browse('')
  listing.value = results.value = undefined
  limit.value = PAGE
  request.value = shown.value = undefined
  othersOpen.value = false
  otherFiles.value = undefined
  otherQuery.value = otherError.value = error.value = ''
})
watch(() => props.location?.seq, () => {
  if (props.location) browse(props.location.folder)
}, { immediate: true })

// The containing tab keeps its scroll position across file opens. Search has its own page limit.
let unfilteredTop = 0
let unfilteredLimit = PAGE
watch(term, async (q, was) => {
  const body = pane.value?.parentElement
  if (!was) {
    unfilteredTop = body?.scrollTop ?? 0
    unfilteredLimit = limit.value
  }
  if (!q) results.value = undefined
  limit.value = q ? PAGE : unfilteredLimit
  await nextTick()
  if (body) body.scrollTop = q ? 0 : unfilteredTop
})
watch(folder, async () => {
  const navigating = pane.value?.contains(document.activeElement)
  listing.value = undefined
  limit.value = unfilteredLimit = PAGE
  unfilteredTop = 0
  await nextTick()
  const body = pane.value?.parentElement
  if (body) body.scrollTop = 0
  if (navigating) current.value?.focus({ preventScroll: true })
})

let loadGen = 0
async function load() {
  const gen = ++loadGen
  const file = savedFile.value
  if (!props.active || !file) {
    request.value = shown.value = undefined
    loading.value = false
    return
  }
  const search = searching.value
  const path = search ? '' : folder.value
  loading.value = true
  error.value = ''
  try {
    const loaded = await host.artifactFolder(file, path, search)
    if (gen !== loadGen) return
    const catalog = artifactCatalog(loaded)
    if (search) results.value = catalog
    else listing.value = catalog
  }
  catch (e) {
    if (gen !== loadGen) return
    const message = errorText(e)
    if (path && message.startsWith('Folder not found:')) {
      missing.value ||= path
      folder.value = parentOf(path)
    }
    else error.value = message
  }
  finally {
    if (gen === loadGen) loading.value = false
  }
}

const settled = computed(() => props.active && props.session.settled.value)
watch([() => props.active, savedFile, folder, searching, settled], ([active, file, path, search, done], [wasActive, previous, oldPath, wasSearch]) => {
  if (active !== wasActive || file !== previous || path !== oldPath || search !== wasSearch || done) void load()
}, { immediate: true })

// A long session has thousands of unrelated tool outputs. Fetch only when expanded at the root.
const showOthers = computed(() => props.active && !folder.value && !searching.value && othersOpen.value)
let otherGen = 0
async function loadOthers() {
  const gen = ++otherGen
  const file = savedFile.value
  if (!showOthers.value || !file) return
  otherError.value = ''
  try {
    const all = await host.artifacts(file)
    if (gen !== otherGen) return
    otherFiles.value = all.filter(a => !a.name.startsWith('local/artifacts/'))
    const previous = shown.value?.artifact
    if (previous) {
      const current = otherFiles.value.find(f => f.name === previous.name)
      if (!current) shown.value = undefined
      else if (current.modified !== previous.modified || current.size !== previous.size) void show(current)
    }
  }
  catch (e) {
    if (gen === otherGen) otherError.value = errorText(e)
  }
}
watch([showOthers, savedFile, settled], ([open, file, done], [wasOpen, previous]) => {
  if (open !== wasOpen || file !== previous || done) void loadOthers()
})
onBeforeUnmount(() => {
  loadGen++
  otherGen++
  shown.value = undefined
})

function askHere() {
  const url = `local://artifacts/${folder.value ? `${folder.value}/` : ''}`
  ui.stageWide.value = false
  ui.composerInsert.value = { text: `Create an artifact in “${url}”: `, append: true, seq: (ui.composerInsert.value?.seq ?? 0) + 1 }
}

function organized(destination: string) {
  const { action, name } = request.value!
  request.value = undefined
  if (action === 'create') return browse(destination)
  // A search can rename the folder we will return to, or one of its ancestors.
  const rest = inside(name, folder.value)
  if (rest !== undefined) folder.value = rest ? below(destination, rest) : destination
  else void load()
}

// A preview can be a whole image. Keep only the visible rows and one nearby, and count
// outstanding IPC calls even if the user scrolls, filters or changes sessions meanwhile.
const previews = shallowReactive(new Map<string, ArtifactContent | undefined>())
const pending = new Set<string>()
const reading = new Set<string>()
let previewGen = 0
function pump(): void {
  const file = savedFile.value
  if (!file) return
  for (const name of pending) {
    if (reading.size >= 3) break
    if (reading.has(name)) continue
    pending.delete(name)
    reading.add(name)
    void readPreview(file, name, previewGen)
  }
}
async function readPreview(file: string, name: string, gen: number): Promise<void> {
  // An unreadable preview keeps its icon. Opening the file reports the actual error.
  const content = await host.artifactPreview(file, name).catch(() => undefined)
  if (gen === previewGen && previews.has(name)) {
    pending.delete(name)
    previews.set(name, content)
  }
  reading.delete(name)
  pump()
}

watchPostEffect((cleanup) => {
  if (!props.active || !grid.value) return
  const items = page.value.tiles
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
    previewGen++
    observer.disconnect()
    pending.clear()
    previews.clear()
  })
})

const reveal = (path: string): DropdownMenuItem => ({ label: `Show in ${fileManager}`, icon: 'i-lucide-folder-search', onSelect: () => background(() => revealItemInDir(path), report) })
function actions(name: string, path?: string): DropdownMenuItem[][] {
  const move = { label: 'Move to…', icon: 'i-lucide-folder-input', onSelect: () => (request.value = { action: 'move' as const, name }) }
  if (path) return [[move], [reveal(path)]]
  return [
    [move, { label: 'Rename…', icon: 'i-lucide-pencil', onSelect: () => { request.value = { action: 'rename', name } } }],
    [{ label: 'Remove empty folder', icon: 'i-lucide-trash-2', color: 'error', onSelect: () => { request.value = { action: 'remove', name } } }],
  ]
}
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
    <div class="catalog-bar sticky top-0 z-10 flex flex-col gap-1 bg-default py-1">
      <div class="flex items-center gap-1">
        <nav
          aria-label="Artifact folders"
          class="flex min-w-0 flex-1 items-center gap-1 text-[13px]"
        >
          <button
            v-if="folder"
            type="button"
            class="shrink-0 rounded text-muted hover:text-highlighted focus-visible:outline-2"
            @click="browse('')"
          >
            Artifacts
          </button>
          <UIcon
            v-if="folder"
            name="i-lucide-chevron-right"
            class="size-3 shrink-0 text-dimmed"
          />
          <template v-if="parents.length">
            <button
              v-if="parents.length === 1"
              type="button"
              class="middle truncate rounded text-muted hover:text-highlighted focus-visible:outline-2"
              @click="browse(parentOf(folder))"
            >
              {{ parents[0]!.label }}
            </button>
            <UDropdownMenu :items="parents">
              <UButton
                :class="{ collapsed: parents.length === 1 }"
                icon="i-lucide-ellipsis"
                size="xs"
                color="neutral"
                variant="ghost"
                aria-label="Parent folders"
              />
            </UDropdownMenu>
            <UIcon
              name="i-lucide-chevron-right"
              class="size-3 shrink-0 text-dimmed"
            />
          </template>
          <strong
            ref="current"
            aria-current="location"
            tabindex="-1"
            class="truncate rounded text-highlighted focus-visible:outline-2"
            :title="folder || 'Artifacts'"
          >{{ baseName(folder) || 'Artifacts' }}</strong>
        </nav>
        <UButton
          icon="i-lucide-folder-plus"
          title="New folder…"
          aria-label="New folder…"
          size="xs"
          color="neutral"
          variant="ghost"
          :disabled="!savedFile"
          @click="request = { action: 'create', name: folder }"
        >
          <span :class="{ 'create-label': folder }">New folder…</span>
        </UButton>
        <UButton
          icon="i-lucide-refresh-cw"
          size="xs"
          variant="ghost"
          color="neutral"
          aria-label="Reload"
          :disabled="!savedFile"
          :loading="loading"
          @click="load(); loadOthers()"
        />
      </div>
      <UInput
        v-if="savedFile"
        v-model="query"
        icon="i-lucide-search"
        placeholder="Search all artifacts"
        aria-label="Search all artifacts"
        size="sm"
        class="w-full"
        @keydown.esc.stop.prevent="query = ''"
      >
        <template
          v-if="query"
          #trailing
        >
          <UButton
            icon="i-lucide-x"
            variant="link"
            color="neutral"
            size="xs"
            aria-label="Clear search"
            @click="query = ''"
          />
        </template>
      </UInput>
    </div>

    <p
      v-if="!savedFile"
      class="side-note"
    >
      Send a message to save this conversation before creating a folder.
    </p>
    <p
      v-if="missing"
      class="side-note wrap-anywhere"
      role="status"
    >
      {{ missing }} is no longer here. Showing {{ folder || 'Artifacts' }}.
    </p>
    <p
      v-if="error"
      role="alert"
      class="text-xs wrap-anywhere text-error"
    >
      {{ error }}
      <UButton
        label="Retry"
        variant="link"
        size="xs"
        @click="load"
      />
    </p>
    <div
      v-if="page.folders.length"
      class="flex flex-col"
    >
      <div
        v-for="path in page.folders"
        :key="path"
        v-menu="() => actions(path)"
        class="flex items-center rounded-md hover:bg-elevated"
      >
        <button
          type="button"
          class="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-1.5 text-left text-[13px] focus-visible:outline-2"
          :title="path"
          @click="browse(path)"
        >
          <UIcon
            name="i-lucide-folder"
            class="size-4 shrink-0 text-muted"
          />
          <span class="min-w-0 flex-1">
            <span class="block truncate">{{ baseName(path) }}</span>
            <small
              v-if="searching"
              class="block text-xs wrap-anywhere text-muted"
            >{{ path }}</small>
          </span>
          <UIcon
            name="i-lucide-chevron-right"
            class="size-3.5 shrink-0 text-dimmed"
          />
        </button>
        <UDropdownMenu
          :items="actions(path)"
          :content="{ align: 'end' }"
        >
          <UButton
            icon="i-lucide-ellipsis"
            size="xs"
            variant="ghost"
            color="neutral"
            :aria-label="`Actions for ${path}`"
          />
        </UDropdownMenu>
      </div>
    </div>
    <div
      v-if="page.tiles.length"
      ref="grid"
      class="catalog"
    >
      <div
        v-for="(m, i) in page.tiles"
        :key="m.a.name"
        v-menu="() => actions(m.name, m.a.path)"
        class="relative min-w-0"
        :data-index="i"
      >
        <button
          type="button"
          class="tile h-full w-full"
          :title="`${m.a.path}\nVersion ${m.versions} · Changed ${date.format(m.changed)}`"
          @click="emit('open', { name: m.name, path: m.a.path })"
        >
          <ArtifactThumbnail
            :name="m.a.name"
            :previews="previews"
          />
          <span class="flex min-w-0 flex-col px-2.5 pt-1.5 pb-2">
            <span class="truncate pr-5 text-[13px] text-default">{{ m.title }}</span>
            <small
              class="text-xs text-muted"
              :class="searching ? 'wrap-anywhere' : 'truncate'"
            >{{ searching ? m.name : baseName(m.name) }}</small>
            <small class="truncate text-xs text-dimmed">{{ KIND_LABEL[m.type] }} · Version <span class="num">{{ m.versions }}</span></small>
          </span>
        </button>
        <UDropdownMenu
          :items="actions(m.name, m.a.path)"
          :content="{ align: 'end' }"
        >
          <UButton
            class="absolute top-[100px] right-1"
            icon="i-lucide-ellipsis"
            size="xs"
            variant="ghost"
            color="neutral"
            :aria-label="`Actions for ${m.name}`"
          />
        </UDropdownMenu>
      </div>
    </div>
    <UButton
      v-if="page.left"
      variant="ghost"
      color="neutral"
      block
      :label="`Show more · ${page.left.toLocaleString()} left`"
      @click="limit += PAGE"
    />
    <div
      v-if="savedFile && !error && !page.folders.length && !page.tiles.length"
      class="flex flex-col items-start gap-2"
    >
      <p
        class="side-note"
        role="status"
      >
        {{ loading ? 'Loading artifacts…' : searching ? 'No matching artifacts.' : folder ? 'This folder is empty.' : 'No artifacts yet.' }}
      </p>
      <UButton
        v-if="!loading && !searching"
        size="sm"
        variant="soft"
        label="Ask omp to create here…"
        @click="askHere"
      />
    </div>
    <details
      v-if="savedFile && !folder && !searching"
      :open="othersOpen"
      @toggle="othersOpen = ($event.target as HTMLDetailsElement).open"
    >
      <summary class="cursor-default pb-1 text-xs text-muted select-none">
        Other files <span class="num">{{ otherFiles?.length }}</span>
      </summary>
      <template v-if="othersOpen">
        <UInput
          v-if="otherQuery || (otherFiles?.length ?? 0) >= 12"
          v-model="otherQuery"
          type="search"
          size="sm"
          class="mb-1 w-full"
          placeholder="Filter other files"
          aria-label="Filter other files"
          @keydown.esc.stop.prevent="otherQuery = ''"
        />
        <p
          v-if="otherError"
          role="alert"
          class="text-xs text-error"
        >
          {{ otherError }}
          <UButton
            size="xs"
            variant="link"
            label="Retry"
            @click="loadOthers"
          />
        </p>
        <p
          v-else-if="!files.length"
          role="status"
          class="side-note"
        >
          {{ otherFiles ? 'No other files.' : 'Loading files…' }}
        </p>
        <button
          v-for="a in files.slice(0, OTHERS_SHOWN)"
          :key="a.name"
          v-menu="() => [reveal(a.path)]"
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
    <ArtifactOrganizer
      v-if="request && savedFile"
      :file="savedFile"
      :request="request"
      :organize="organize"
      @refresh="load"
      @close="request = undefined"
      @done="organized"
    />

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
.catalog-bar { container-type: inline-size; }
.middle { display: none; }
@container (width < 380px) {
  .create-label { display: none; }
}
@media (width > 780px) {
  @container (width >= 380px) {
    .middle { display: block; }
    .collapsed { display: none; }
  }
}
/* As many columns as the view's width holds; it starts at two (app.vue, VIEW_START). */
.catalog { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
.tile { display: flex; flex-direction: column; min-width: 0; overflow: hidden; text-align: left; border: 1px solid var(--ui-border); border-radius: 10px; transition: border-color .15s ease-out; }
.tile:hover { border-color: var(--ui-border-accented); }
.tile:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; }
</style>
