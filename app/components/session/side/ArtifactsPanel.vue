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
import { KIND_ICON, KIND_LABEL, artifactOfListing, kindOf, titleOf } from '~/utils/omp/artifacts'
import { host } from '~/utils/omp/host'
import type { Artifact, ArtifactContent, ArtifactHistory } from '~/utils/omp/host'
import { readTable } from '~/utils/omp/table'

const props = defineProps<{ session: Session }>()
/** Open an artifact on the stage (`ArtifactStage`). */
const emit = defineEmits<{ open: [artifact: { name: string, path: string }] }>()
const report = useReport()()

const list = ref<Artifact[]>([])
const history = ref<ArtifactHistory[]>([])
const loading = ref(false)
const error = ref('')

// A path and setup entries can both exist in memory before the first message is saved.
const savedFile = computed(() => props.session.entries.value.some(e => e.type === 'message') || props.session.partial.value
  ? props.session.sessionFile.value
  : undefined)
let loadGen = 0
async function load(): Promise<void> {
  const file = savedFile.value
  const gen = ++loadGen
  if (!file) {
    list.value = []
    history.value = []
    previews.value = {}
    error.value = ''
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
    if (versions.length) void loadPreviews(file, gen)
    else previews.value = {}
  }
  catch (e) {
    if (gen === loadGen) error.value = errorText(e)
  }
  finally {
    if (gen === loadGen) loading.value = false
  }
}

// A tile's preview: a table's first rows, a text's first lines, the picture itself. A page shows
// its icon: drawing it would run it.
type Preview = { kind: 'image', src: string } | { kind: 'rows', rows: string[][] } | { kind: 'lines', text: string }
const ROWS = 5
const COLS = 4
const LINES = 9
function previewOf(name: string, c: ArtifactContent | undefined): Preview | undefined {
  const kind = kindOf(name)
  if (c?.kind === 'image') return { kind: 'image', src: `data:${c.mime};base64,${c.base64}` }
  if (c?.kind !== 'text' || kind === 'page') return
  // An SVG as an image: its scripts never run.
  if (kind === 'image') return c.truncated ? undefined : { kind: 'image', src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(c.text)}` }
  // Cut short, the text ends mid-line: that line is left out.
  const cut = c.text.lastIndexOf('\n')
  const text = c.truncated && cut > 0 ? c.text.slice(0, cut) : c.text
  if (kind === 'table') return { kind: 'rows', rows: readTable(text, /\.tsv$/i.test(name) ? '\t' : ',').rows.slice(0, ROWS).map(r => r.slice(0, COLS)) }
  return { kind: 'lines', text: text.split('\n', LINES).join('\n') }
}
/** Previews by artifact and the version they show: a new version is read again, the rest kept. */
const previews = shallowRef<Record<string, Preview>>({})
const previewKey = (name: string, at: number) => `${name}@${at}`
// ponytail: the start of every artifact is read when the list loads, one call each; read only
// the tiles in view if a session ever holds hundreds.
async function loadPreviews(file: string, gen: number): Promise<void> {
  const next: Record<string, Preview> = {}
  await Promise.all(made.value.map(async (m) => {
    const key = previewKey(m.name, m.at)
    const p = previews.value[key] ?? previewOf(m.name, await host.artifactPreview(file, m.a.name).catch(() => undefined))
    if (p) next[key] = p
  }))
  if (gen === loadGen) previews.value = next
}

const made = computed(() => history.value.flatMap((h) => {
  const a = list.value.find(f => f.name === `local/artifacts/${h.name}`)
  if (!a) return []
  const at = h.versions.at(-1)?.at ?? a.modified
  return [{ a, name: h.name, title: titleOf(h.name), kind: KIND_LABEL[kindOf(h.name)], icon: KIND_ICON[kindOf(h.name)], versions: h.versions.length, at, preview: previews.value[previewKey(h.name, at)] }]
}))
watch([savedFile, () => props.session.settled.value], ([file, settled], [previous]) => {
  if (file !== previous || settled) void load()
}, { immediate: true })
onBeforeUnmount(() => loadGen++)

const others = computed(() => list.value.filter(f => !artifactOfListing(f.name)))
/** The other files are reference, and a long session has thousands (a subagent run's outputs):
 *  they render only while their list is open, and only the newest OTHERS_SHOWN (plans/W13 O8). */
const OTHERS_SHOWN = 200
const othersOpen = ref(false)
const reveal = (path: string): MenuItems => [[{ label: `Show in ${fileManager}`, icon: 'i-lucide-folder-search', onSelect: () => background(() => revealItemInDir(path), report) }]]
const folderOf = computed(() => (props.session.sessionFile.value ?? '').replace(/\.jsonl$/, ''))

const open = ref(false)
const shown = ref<{ artifact: Artifact, content: ArtifactContent }>()
async function show(a: Artifact): Promise<void> {
  const file = props.session.sessionFile.value
  if (!file) return
  shown.value = { artifact: a, content: await host.readArtifact(file, a.name) }
  open.value = true
}

function size(n: number): string {
  return n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} kB` : `${(n / 1024 ** 2).toFixed(1)} MB`
}
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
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
  <div class="side-pane">
    <div
      v-if="made.length"
      class="catalog"
    >
      <button
        v-for="m in made"
        :key="m.a.name"
        v-menu="() => reveal(m.a.path)"
        type="button"
        class="tile"
        :title="`${m.a.path}\nChanged ${when(m.at)}`"
        @click="emit('open', { name: m.name, path: m.a.path })"
      >
        <span
          class="preview"
          aria-hidden="true"
        >
          <img
            v-if="m.preview?.kind === 'image'"
            :src="m.preview.src"
            alt=""
          >
          <span
            v-else-if="m.preview?.kind === 'rows'"
            class="rows"
          >
            <span
              v-for="(r, i) in m.preview.rows"
              :key="i"
            >
              <span
                v-for="(c, j) in r"
                :key="j"
              >{{ c }}</span>
            </span>
          </span>
          <span
            v-else-if="m.preview?.kind === 'lines'"
            class="lines"
          >{{ m.preview.text }}</span>
          <UIcon
            v-else
            :name="m.icon"
            class="size-7 text-dimmed"
          />
        </span>
        <span class="flex min-w-0 flex-col px-2.5 pt-1.5 pb-2">
          <span class="truncate text-[13px] text-default">{{ m.title }}</span>
          <small class="truncate text-xs text-dimmed">{{ m.kind }} · <span class="num">{{ m.versions }}</span> {{ m.versions === 1 ? 'version' : 'versions' }}</small>
        </span>
      </button>
    </div>
    <details
      v-if="others.length"
      @toggle="othersOpen = ($event.target as HTMLDetailsElement).open"
    >
      <summary class="cursor-default pb-1 text-xs text-muted select-none">
        Session files <span class="num">{{ others.length }}</span>
      </summary>
      <template v-if="othersOpen">
        <button
          v-for="a in others.slice(0, OTHERS_SHOWN)"
          :key="a.name"
          v-menu="() => reveal(a.path)"
          type="button"
          class="-mx-2 flex w-[calc(100%+1rem)] flex-col rounded-md px-2 py-1.5 text-left text-[13px] text-default hover:bg-elevated"
          :title="a.path"
          @click="background(() => show(a), report)"
        >
          <span class="truncate">{{ a.name }}</span>
          <small class="text-xs text-dimmed">{{ kind(a.name) }} · <span class="num">{{ size(a.size) }}</span> · {{ when(a.modified) }}</small>
        </button>
        <button
          v-if="others.length > OTHERS_SHOWN"
          type="button"
          class="side-note mt-1 flex items-center gap-1 hover:text-highlighted"
          @click="background(() => revealItemInDir(folderOf), report)"
        >
          And {{ (others.length - OTHERS_SHOWN).toLocaleString() }} more: show the folder in {{ fileManager }}<UIcon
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
      <span class="flex-1">{{ made.length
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
      v-model:open="open"
      :title="shown?.artifact.name"
      :ui="{ content: 'max-w-4xl' }"
    >
      <template #body>
        <template v-if="shown">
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
.preview { display: grid; place-items: center; height: 96px; overflow: hidden; background: var(--ui-bg-elevated); border-bottom: 1px solid var(--ui-border); }
.preview img { width: 100%; height: 100%; object-fit: cover; }
/* The start of a text or a table, small, fading out where the tile cuts it. */
.lines, .rows { place-self: stretch; padding: 8px 10px; overflow: hidden; font-size: 9px; line-height: 1.5; color: var(--ui-text-muted); -webkit-mask-image: linear-gradient(#000 65%, transparent); mask-image: linear-gradient(#000 65%, transparent); }
.lines { white-space: pre; }
.rows { display: flex; flex-direction: column; }
.rows > span { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 6px; padding: 1px 0; border-bottom: 1px solid var(--ui-border); }
.rows > span > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rows > span:first-child { font-weight: 600; color: var(--ui-text); }
</style>
