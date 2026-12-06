<script setup lang="ts">
// An artifact beside the chat (plans/ARTIFACTS.md §3.4): the right sidebar widened into a stage.
// Its versions step from the first write to the file on disk; each kind shows rendered or as
// source. A page runs in a sandboxed frame (§4): no access to the app, no network unless the
// user allows a host for that artifact, and it reports its errors and blocked loads here.
import type { DropdownMenuItem } from '@nuxt/ui'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { ask, save } from '@tauri-apps/plugin-dialog'
import { openPath, openUrl, revealItemInDir } from '@tauri-apps/plugin-opener'
import type { Session } from '~/composables/useSession'
import { background, errorText } from '~/utils/background'
import { KIND_LABEL, blockedHost, kindOf, pageMessage, parseTable, sourceBlock, titleOf } from '~/utils/omp/artifacts'
import { host } from '~/utils/omp/host'
import type { ArtifactContent, ArtifactVersion } from '~/utils/omp/host'

const props = defineProps<{ session: Session, name: string, path: string }>()
const emit = defineEmits<{ close: [] }>()
const toast = useToast()
const report = (description: string) => toast.add({ title: 'Artifact', description, color: 'error' })

const kind = computed(() => kindOf(props.name))
const versions = ref<ArtifactVersion[]>([])
/** The version shown; -1 until the list arrives. */
const index = ref(-1)
const content = shallowRef<ArtifactContent>()
const error = ref('')
// Versions written by tool calls never change; the last one may be the file on disk, which can.
const cache = new Map<number, ArtifactContent>()

async function loadVersions(): Promise<void> {
  const file = props.session.sessionFile.value
  if (!file) return
  try {
    const h = (await host.artifactHistory(file)).find(a => a.name === props.name)
    if (!h) {
      error.value = 'This artifact is no longer in the session\'s folder.'
      return
    }
    const latest = index.value < 0 || index.value === versions.value.length - 1
    cache.delete(versions.value.length - 1)
    versions.value = h.versions
    error.value = ''
    // On the newest version, follow new ones; on an older one, stay put. When the index stays,
    // nothing else reloads it, and the file on disk may have changed.
    const before = index.value
    if (latest) index.value = h.versions.length - 1
    if (index.value === before) void loadContent()
  }
  catch (e) {
    error.value = errorText(e)
  }
}

async function loadContent(): Promise<void> {
  const file = props.session.sessionFile.value
  const i = index.value
  if (!file || i < 0) return
  const hit = cache.get(i)
  if (hit) {
    content.value = hit
    return
  }
  try {
    const c = await host.artifactVersion(file, props.name, i)
    cache.set(i, c)
    if (index.value === i) content.value = c
  }
  catch (e) {
    error.value = errorText(e)
  }
}

watch(() => props.name, () => {
  cache.clear()
  versions.value = []
  index.value = -1
  content.value = undefined
  void loadVersions()
}, { immediate: true })
watch(index, () => void loadContent())
// New versions land as turns finish.
watch(() => props.session.settled.value, () => void loadVersions())

function reload(): void {
  cache.clear()
  reloads.value++
  void loadVersions()
}

/** Code is only ever source. */
const hasPreview = computed(() => kind.value !== 'code')
const mode = ref<'preview' | 'source'>('preview')
const showSource = computed(() => !hasPreview.value || mode.value === 'source')

// Pages are served on the `artifact:` scheme under a token good for one load (Rust `pages.rs`),
// so every new version, allowed host or reload asks for a new one. The frame exists only while
// this session is in front, so one page runs at a time.
const tabs = useTabs()
const front = computed(() => tabs.activeSession.value === props.session)
const livePage = computed(() => kind.value === 'page' && !showSource.value && front.value && index.value >= 0)
/** Hosts the user let each page load from, by session file and artifact (D3). */
const allowedHosts = useLocalStorage<Record<string, string[]>>('ompi:artifact-hosts', {})
const hostsKey = computed(() => `${props.session.sessionFile.value}#${props.name}`)
const hosts = computed(() => allowedHosts.value[hostsKey.value] ?? [])
const reloads = ref(0)
const pageUrl = ref<string>()
const frame = useTemplateRef<HTMLIFrameElement>('frame')
/** What the page reported: its errors, and the hosts it tried to load from. */
const pageErrors = ref<string[]>([])
const blocked = ref<string[]>([])
const showErrors = ref(false)
watch([livePage, index, hosts, reloads], async () => {
  pageUrl.value = undefined
  pageErrors.value = []
  blocked.value = []
  const file = props.session.sessionFile.value
  const i = index.value
  if (!livePage.value || !file) return
  try {
    const url = await host.artifactPage(file, props.name, i, hosts.value)
    if (livePage.value && index.value === i) pageUrl.value = url
  }
  catch (e) {
    error.value = errorText(e)
  }
}, { immediate: true })

const noteError = (text: string) => (pageErrors.value = [...pageErrors.value, text].slice(-50))
// The frame's origin is "null", so its messages are known by their window, nothing else.
useEventListener(window, 'message', (e: MessageEvent) => {
  if (!frame.value || e.source !== frame.value.contentWindow) return
  const m = pageMessage(e.data)
  if (m?.kind === 'error') noteError(m.text)
  else if (m?.kind === 'link') background(() => openLink(m.url), report)
  else if (m?.kind === 'blocked') {
    const h = blockedHost(m.url)
    if (!h) noteError(`Blocked ${m.url || 'a load'} (${m.directive})`)
    else if (!blocked.value.includes(h)) blocked.value = [...blocked.value, h]
  }
})
// A page trying to navigate its frame away is stopped by the app's own CSP, and reported here.
useEventListener(document, 'securitypolicyviolation', (e: SecurityPolicyViolationEvent) => {
  if (pageUrl.value && e.effectiveDirective === 'frame-src') noteError(`The page tried to open ${e.blockedURI}`)
})
async function openLink(url: string): Promise<void> {
  if (await ask(`Open ${url} in your browser?`, { title: 'The page wants to open a link', kind: 'info', okLabel: 'Open', cancelLabel: 'Cancel' })) await openUrl(url)
}
function allow(): void {
  allowedHosts.value = { ...allowedHosts.value, [hostsKey.value]: [...hosts.value, ...blocked.value] }
}

const text = computed(() => (content.value?.kind === 'text' ? content.value.text : ''))
const image = computed(() => {
  const c = content.value
  if (c?.kind === 'image') return `data:${c.mime};base64,${c.base64}`
  // An SVG as an image: its scripts never run.
  return c?.kind === 'text' && /\.svg$/i.test(props.name) ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(c.text)}` : undefined
})

// Tables: the first row is the header; a click on a column sorts by it, then reverses.
const MAX_ROWS = 5000
const table = computed(() => (kind.value === 'table' && content.value?.kind === 'text' ? parseTable(text.value, /\.tsv$/i.test(props.name) ? '\t' : ',') : []))
const sort = ref<{ col: number, dir: 1 | -1 }>()
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const rows = computed(() => {
  const body = table.value.slice(1)
  const s = sort.value
  const sorted = s ? [...body].sort((a, b) => s.dir * collator.compare(a[s.col] ?? '', b[s.col] ?? '')) : body
  return sorted.slice(0, MAX_ROWS)
})
function sortBy(col: number): void {
  sort.value = sort.value?.col === col ? { col, dir: sort.value.dir === 1 ? -1 : 1 } : { col, dir: 1 }
}

const version = computed(() => versions.value[index.value])
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const versionLine = computed(() => {
  const v = version.value
  if (!v) return ''
  // A file no write or edit made has only its disk version: nothing "changed" it.
  const how = v.tool === 'disk' ? (versions.value.length > 1 ? 'Changed on disk' : 'On disk') : v.tool === 'write' ? 'Written' : 'Edited'
  return `${how}${v.agent && v.agent !== 'Main' ? ` by ${v.agent}` : ''} · ${when(v.at)}`
})

async function saveAs(): Promise<void> {
  const file = props.session.sessionFile.value
  const dest = await save({ defaultPath: props.name, title: 'Save artifact' })
  if (!file || !dest) return
  await host.artifactSave(file, props.name, index.value, dest)
  toast.add({ title: 'Saved', description: dest, icon: 'i-lucide-check' })
}

const menu = computed<DropdownMenuItem[][]>(() => [
  [
    { label: 'Copy', icon: 'i-lucide-copy', disabled: content.value?.kind !== 'text', onSelect: () => background(() => writeText(text.value), report) },
    { label: 'Save as…', icon: 'i-lucide-download', disabled: index.value < 0, onSelect: () => background(saveAs, report) },
  ],
  [
    { label: 'Reveal in Finder', icon: 'i-lucide-folder-search', onSelect: () => background(() => revealItemInDir(props.path), report) },
    { label: 'Open in default app', icon: 'i-lucide-external-link', onSelect: () => background(() => openPath(props.path), report) },
    { label: 'Reload', icon: 'i-lucide-refresh-cw', onSelect: reload },
  ],
])
</script>

<template>
  <section
    class="stage"
    :aria-label="titleOf(name)"
  >
    <header class="flex items-center gap-1.5 px-2 pb-2">
      <UButton
        icon="i-lucide-arrow-left"
        size="xs"
        variant="ghost"
        aria-label="Back to the details"
        title="Back to the details"
        @click="emit('close')"
      />
      <div class="min-w-0 flex-1">
        <h2 class="truncate text-sm font-medium text-highlighted">
          {{ titleOf(name) }}
        </h2>
        <p class="truncate text-xs text-dimmed">
          {{ KIND_LABEL[kind] }}<template v-if="versionLine">
            · {{ versionLine }}
          </template>
        </p>
      </div>
      <div
        v-if="versions.length > 1"
        class="flex items-center"
      >
        <UButton
          icon="i-lucide-chevron-left"
          size="xs"
          variant="ghost"
          aria-label="Previous version"
          :disabled="index <= 0"
          @click="index--"
        />
        <span class="num px-0.5 text-xs text-muted">{{ index + 1 }} of {{ versions.length }}</span>
        <UButton
          icon="i-lucide-chevron-right"
          size="xs"
          variant="ghost"
          aria-label="Next version"
          :disabled="index >= versions.length - 1"
          @click="index++"
        />
      </div>
      <UButton
        v-if="pageErrors.length"
        icon="i-lucide-triangle-alert"
        size="xs"
        color="warning"
        variant="soft"
        :label="String(pageErrors.length)"
        :aria-label="`${pageErrors.length} ${pageErrors.length === 1 ? 'error' : 'errors'} in the page`"
        :aria-expanded="showErrors"
        @click="showErrors = !showErrors"
      />
      <UFieldGroup
        v-if="hasPreview"
        size="xs"
      >
        <UButton
          label="Preview"
          :variant="mode === 'preview' ? 'soft' : 'ghost'"
          @click="mode = 'preview'"
        />
        <UButton
          label="Source"
          :variant="mode === 'source' ? 'soft' : 'ghost'"
          @click="mode = 'source'"
        />
      </UFieldGroup>
      <UDropdownMenu
        :items="menu"
        :content="{ align: 'end' }"
      >
        <UButton
          icon="i-lucide-ellipsis"
          size="xs"
          variant="ghost"
          aria-label="Artifact actions"
        />
      </UDropdownMenu>
    </header>

    <div
      v-if="blocked.length && livePage"
      class="mx-2 mb-2 flex items-center gap-2 rounded-md bg-elevated px-3 py-2 text-xs text-muted"
    >
      <UIcon
        name="i-lucide-globe-lock"
        class="size-4 shrink-0"
      />
      <span class="min-w-0 flex-1">Pages have no network. This one tried to load from <b class="text-default">{{ blocked.join(', ') }}</b>.</span>
      <UButton
        label="Allow"
        size="xs"
        color="neutral"
        variant="outline"
        @click="allow"
      />
    </div>
    <ul
      v-if="showErrors && pageErrors.length"
      class="mx-2 mb-2 max-h-40 overflow-y-auto rounded-md bg-elevated px-3 py-2 font-mono text-xs text-muted"
    >
      <li
        v-for="(e, i) in pageErrors"
        :key="i"
        class="py-0.5 break-words whitespace-pre-wrap"
      >
        {{ e }}
      </li>
    </ul>

    <!-- The page in its sandboxed frame. Never add `allow-same-origin`: it would let the page
         reach this document, and with it the app's invoke key (plans/ARTIFACTS.md §4). -->
    <div
      v-if="kind === 'page' && !showSource && !error"
      class="min-h-0 flex-1 px-2 pb-2"
    >
      <iframe
        v-if="pageUrl"
        ref="frame"
        :key="pageUrl"
        :src="pageUrl"
        sandbox="allow-scripts"
        referrerpolicy="no-referrer"
        :title="titleOf(name)"
        class="page"
      />
      <USkeleton
        v-else
        class="h-32 w-full"
      />
    </div>
    <div
      v-else
      v-fade-edges
      class="min-h-0 flex-1 overflow-y-auto px-4 pb-4"
    >
      <p
        v-if="error"
        class="text-sm text-error"
      >
        {{ error }}
      </p>
      <USkeleton
        v-else-if="!content"
        class="h-32 w-full"
      />
      <p
        v-else-if="content.kind === 'binary'"
        class="text-sm text-muted"
      >
        A binary file. Reveal it in Finder or open it in its app.
      </p>
      <template v-else>
        <img
          v-if="kind === 'image' && !showSource && image"
          :src="image"
          :alt="titleOf(name)"
          class="mx-auto max-w-full"
        >
        <table
          v-else-if="kind === 'table' && !showSource"
          class="tbl"
        >
          <thead>
            <tr>
              <th
                v-for="(h, c) in table[0]"
                :key="c"
                :aria-sort="sort?.col === c ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined"
              >
                <button
                  type="button"
                  @click="sortBy(c)"
                >
                  {{ h }}
                  <UIcon
                    v-if="sort?.col === c"
                    :name="sort.dir === 1 ? 'i-lucide-arrow-up' : 'i-lucide-arrow-down'"
                    class="size-3"
                  />
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(r, i) in rows"
              :key="i"
            >
              <td
                v-for="(cell, c) in r"
                :key="c"
              >
                {{ cell }}
              </td>
            </tr>
          </tbody>
        </table>
        <OmpMarkdown
          v-else-if="kind === 'document' && !showSource"
          :value="text"
        />
        <OmpMarkdown
          v-else
          :value="sourceBlock(name, text)"
        />
        <p
          v-if="kind === 'table' && !showSource && table.length - 1 > MAX_ROWS"
          class="mt-2 text-xs text-muted"
        >
          Showing the first <span class="num">{{ MAX_ROWS.toLocaleString() }}</span> of <span class="num">{{ (table.length - 1).toLocaleString() }}</span> rows.
        </p>
        <p
          v-if="content.kind === 'text' && content.truncated"
          class="mt-2 text-xs text-muted"
        >
          Showing the first 512 kB. Save it or open it in its app for the rest.
        </p>
      </template>
    </div>
  </section>
</template>

<style scoped>
.stage { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.tbl { width: 100%; border-collapse: collapse; font-size: 13px; }
.tbl th, .tbl td { padding: 5px 8px; border-bottom: 1px solid var(--ui-border-muted); text-align: left; vertical-align: top; white-space: pre-wrap; color: var(--ui-text); }
.tbl th { position: sticky; top: 0; background: var(--ground); font-weight: 500; color: var(--ui-text-highlighted); }
.tbl th button { display: inline-flex; align-items: center; gap: 4px; }
.tbl tbody tr:hover { background: var(--ui-bg-elevated); }
/* Pages are written for a white page; the frame gives them one in every theme. */
.page { display: block; width: 100%; height: 100%; border: 0; border-radius: 8px; background: #fff; }
</style>
