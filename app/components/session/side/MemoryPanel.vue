<script setup lang="ts">
// The Memory view (plans/W9-memory.md §3.3): what omp remembers about this session's project.
// omp's own memory (mnemopi) is listed from its file, read-only by Rust, and changed through this
// session's omp; the other kinds show their files. Reference: opened when asked for.
import type { DropdownMenuItem } from '@nuxt/ui'
import type { MemoryHit, MemoryStatus, Session } from '~/composables/useSession'
import ConfirmModal from '~/components/ConfirmModal.vue'
import { errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { turnText } from '~/utils/omp/memory'
import { copyItem, vMenu } from '~/utils/menus'
import type { MemoryRow, SessionMeta } from '~/utils/omp/types'

const props = defineProps<{ session: Session }>()
const toast = useToast()
const overlay = useOverlay()
const ws = useWorkspaces()
const tabs = useTabs()

/** Rows drawn per group; the rest are counted. */
// ponytail: a cap, not virtual scrolling; omp keeps at most 1,000 unsummarised per project (§6).
const SHOWN = 100

const status = ref<MemoryStatus>()
const rows = ref<MemoryRow[]>([])
const files = ref<{ name: string, text: string }[]>([])
const loading = ref(false)
const error = ref('')
const backend = computed(() => status.value?.status.backend)

async function load(): Promise<void> {
  if (!props.session.caps.value.memory || props.session.handle.value === undefined) return
  loading.value = true
  try {
    let st = await props.session.memoryStatus()
    // A process that just started reports mnemopi as not yet running for a moment (§6).
    if (st.status.backend === 'mnemopi' && !st.status.active) {
      await new Promise(r => setTimeout(r, 600))
      st = await props.session.memoryStatus()
    }
    status.value = st
    const db = st.status.database
    rows.value = st.status.backend === 'mnemopi' && typeof db === 'string' ? await host.memoryList(db) : []
    files.value = st.status.backend === 'local' || st.status.backend === 'sharpshooter' ? (await props.session.memoryFiles()).files : []
    error.value = ''
  }
  catch (e) {
    error.value = errorText(e)
  }
  finally {
    loading.value = false
  }
}
// After every turn too: the model may have kept something.
watch([() => props.session.settled.value, () => props.session.caps.value.memory], () => void load(), { immediate: true })

const saved = computed(() => rows.value.filter(r => r.store === 'working' && r.source !== 'coding-agent-transcript'))
const summaries = computed(() => rows.value.filter(r => r.store === 'episodic'))
/** Kept turns, one group per session, newest first. */
const turns = computed(() => {
  const groups = new Map<string, MemoryRow[]>()
  for (const r of rows.value) {
    if (r.store !== 'working' || r.source !== 'coding-agent-transcript') continue
    const key = r.session ?? ''
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  return [...groups].map(([id, list]) => ({ id, rows: list, meta: ws.sessions.value.find(s => s.id === id) }))
})

const SOURCES: Record<string, string> = {
  'coding-agent-retain': 'kept by omp',
  'coding-agent-learn': 'learned by omp',
  'coding-agent-memory-command': 'kept by you',
  'coding-agent-transcript': 'a finished turn',
  'sleep_consolidation': 'omp\'s summary',
  'facts': 'derived by omp',
}
const when = (ts: string | null | undefined) => (ts ? new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '')
const sessionTitle = (m: SessionMeta | undefined) => m?.title ?? m?.lastPrompt ?? undefined
function openSession(m: SessionMeta): void {
  const w = ws.byPath(m.cwd)
  if (w) tabs.openSession({ cwd: m.cwd, workspaceId: w.id, file: m.file, extraDirs: w.prefs.extraDirs })
}

// Search: omp's own recall, so hits are ranked as the model would get them.
const query = ref('')
const debounced = refDebounced(query, 300)
const hits = ref<MemoryHit[]>()
watch(debounced, async (q) => {
  if (!q.trim()) return (hits.value = undefined)
  try {
    hits.value = (await props.session.memorySearch(q.trim())).items
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t search memory', description: errorText(e), color: 'error' })
  }
})

const openId = ref<string>()
const editing = ref<{ id: string, text: string }>()
const adding = ref<string>()
const busy = ref(false)

async function act(what: string, run: () => Promise<unknown>): Promise<void> {
  busy.value = true
  try {
    await run()
    await load()
    if (debounced.value.trim()) hits.value = (await props.session.memorySearch(debounced.value.trim())).items
  }
  catch (e) {
    toast.add({ title: `Couldn't ${what}`, description: errorText(e), color: 'error' })
  }
  finally {
    busy.value = false
  }
}
const DONE = new Set(['updated', 'deleted', 'invalidated'])
const refused = (status: string) => {
  if (!DONE.has(status)) throw new Error(status === 'not_editable' ? 'omp derived it from another memory; forget that one instead.' : 'omp no longer has it.')
}
const forget = (id: string) => act('forget it', async () => refused(await props.session.memoryForget(id)))
const update = () => act('change it', async () => {
  const e = editing.value!
  refused(await props.session.memoryUpdate(e.id, e.text.trim()))
  editing.value = undefined
})
const add = () => act('keep it', async () => {
  const r = await props.session.memorySave(adding.value!.trim())
  if (!r.stored) throw new Error(r.message ?? 'omp kept nothing.')
  adding.value = undefined
})

const report = ref<{ title: string, text: string }>()
async function run(verb: 'stats' | 'diagnose', title: string): Promise<void> {
  try {
    const text = await props.session.memoryRun(verb)
    // omp's report opens with its own `# Mnemopi Memory Stats`, which the box already names; its
    // other headings read as bold lines at the panel's size.
    const body = text.replace(/^#\s[^\r\n]*(?:\r?\n)+/, '').replace(/^#{1,6}\s+(.+)$/gm, '**$1**')
    report.value = { title, text: body || 'omp has no report for this kind of memory.' }
  }
  catch (e) {
    toast.add({ title: `Couldn't get ${title.toLowerCase()}`, description: errorText(e), color: 'error' })
  }
}
async function clear(): Promise<void> {
  const ok = await overlay.create(ConfirmModal, { destroyOnClose: true }).open({
    title: 'Clear this project\'s memory?',
    description: `omp forgets ${backend.value === 'mnemopi' ? `all ${rows.value.length} memories` : 'everything it kept'} about this project. Other projects keep theirs. This can't be undone.`,
    action: 'Clear',
  }).result
  if (ok) await act('clear memory', () => props.session.memoryRun('clear'))
}
const menu = computed((): DropdownMenuItem[][] => [[
  { label: 'Stats', icon: 'i-lucide-chart-column', onSelect: () => void run('stats', 'Stats') },
  { label: 'Check', icon: 'i-lucide-stethoscope', onSelect: () => void run('diagnose', 'Check') },
  { label: 'Tidy up now', icon: 'i-lucide-sparkles', onSelect: () => void act('tidy up', () => props.session.memoryRun('sync')) },
], [
  { label: 'Clear this project\'s memory…', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => void clear() },
]])
</script>

<template>
  <div class="side-pane">
    <p
      v-if="!session.caps.value.memory"
      class="side-note"
    >
      This omp version doesn't let ompi show its memory.
    </p>
    <p
      v-else-if="error"
      class="text-xs text-error"
    >
      {{ error }}
    </p>
    <template v-else-if="backend === 'off'">
      <p class="side-note">
        omp doesn't remember anything from one session to the next.
      </p>
      <UButton
        label="Turn on in Settings"
        size="sm"
        variant="soft"
        class="self-start"
        @click="openSettings('memory')"
      />
    </template>
    <template v-else-if="backend">
      <div class="kv">
        <span>{{ backend === 'mnemopi' ? `${rows.length} remembered` : backend === 'hindsight' ? 'On the Hindsight server' : `${files.length} file${files.length === 1 ? '' : 's'}` }} · this project</span>
        <UDropdownMenu
          :items="menu"
          :content="{ align: 'end' }"
        >
          <UButton
            icon="i-lucide-ellipsis"
            size="xs"
            variant="ghost"
            class="ms-auto -me-1"
            aria-label="Memory actions"
            :loading="loading || busy"
          />
        </UDropdownMenu>
      </div>

      <div
        v-if="report"
        class="report"
      >
        <div class="flex items-center">
          <span class="side-sec">{{ report.title }}</span>
          <UButton
            icon="i-lucide-x"
            size="xs"
            variant="ghost"
            class="ms-auto"
            aria-label="Close the report"
            @click="report = undefined"
          />
        </div>
        <OmpMarkdown
          :value="report.text"
          class="text-sm"
        />
      </div>

      <template v-if="backend === 'mnemopi'">
        <UInput
          v-model="query"
          icon="i-lucide-search"
          placeholder="Search memory"
          size="sm"
          aria-label="Search memory"
        />
        <div
          v-if="adding !== undefined"
          class="flex flex-col gap-2"
        >
          <UTextarea
            v-model="adding"
            autoresize
            autofocus
            :rows="2"
            placeholder="Something omp should know in later sessions"
            aria-label="Something to remember"
            @keydown.meta.enter="add"
            @keydown.esc="adding = undefined"
          />
          <div class="flex justify-end gap-2">
            <UButton
              label="Cancel"
              size="xs"
              variant="ghost"
              @click="adding = undefined"
            />
            <UButton
              label="Remember"
              size="xs"
              :loading="busy"
              :disabled="!adding.trim()"
              @click="add"
            />
          </div>
        </div>
        <UButton
          v-else
          label="Remember something…"
          icon="i-lucide-plus"
          size="sm"
          variant="ghost"
          class="-ms-2 self-start"
          @click="adding = ''"
        />

        <section v-if="hits">
          <div class="side-sec">
            {{ hits.length ? `${hits.length} found` : 'Nothing found' }}
          </div>
          <div class="flex flex-col">
            <div
              v-for="(h, i) in hits"
              :key="h.id ?? i"
              v-menu="() => [[...h.id && h.source !== 'facts' && !busy ? [{ label: 'Forget', color: 'error' as const, onSelect: () => forget(h.id!) }] : []], [copyItem('Copy text', turnText(h.content))]]"
              class="mem"
            >
              <span class="line-clamp-4 whitespace-pre-line">{{ turnText(h.content) }}</span>
              <small class="side-note">{{ when(h.timestamp) }}<template v-if="h.source"> · {{ SOURCES[h.source] ?? h.source }}</template></small>
              <UButton
                v-if="h.id && h.source !== 'facts'"
                label="Forget"
                size="xs"
                variant="ghost"
                color="error"
                class="-ms-2 self-start"
                :disabled="busy"
                @click="forget(h.id)"
              />
            </div>
          </div>
        </section>

        <template v-else>
          <p
            v-if="!rows.length && !loading"
            class="side-note"
          >
            Nothing kept yet. omp keeps what you or it choose to, and finished turns as you work.
          </p>
          <SideSection
            v-if="saved.length"
            title="Saved"
            :summary="String(saved.length)"
            open
          >
            <MemoryItem
              v-for="r in saved.slice(0, SHOWN)"
              :key="r.id"
              :row="r"
              :open="openId === r.id"
              :editing="editing?.id === r.id ? editing : undefined"
              :busy="busy"
              :source="SOURCES[r.source ?? ''] ?? r.source ?? ''"
              :when="when(r.timestamp)"
              @toggle="openId = openId === r.id ? undefined : r.id"
              @edit="editing = { id: r.id, text: r.content }"
              @cancel="editing = undefined"
              @save="text => { editing = { id: r.id, text }; update() }"
              @forget="forget(r.id)"
            />
            <p
              v-if="saved.length > SHOWN"
              class="side-note"
            >
              {{ saved.length - SHOWN }} more; search finds them.
            </p>
          </SideSection>
          <SideSection
            v-if="turns.length"
            title="From sessions"
            :summary="`${turns.length} session${turns.length === 1 ? '' : 's'}`"
          >
            <div
              v-for="g in turns.slice(0, SHOWN)"
              :key="g.id"
              class="mb-2"
            >
              <button
                v-if="g.meta"
                v-menu="() => [{ label: 'Open', icon: 'i-lucide-arrow-up-right', onSelect: () => openSession(g.meta!) }]"
                type="button"
                class="side-note flex w-full min-w-0 items-center gap-1 hover:text-highlighted"
                @click="openSession(g.meta)"
              >
                <span class="truncate">{{ sessionTitle(g.meta) }}</span>
                <UIcon
                  name="i-lucide-arrow-up-right"
                  class="size-3.5 shrink-0"
                />
              </button>
              <div
                v-else
                class="side-note"
              >
                {{ when(g.rows[0]?.timestamp) || 'A session' }}
              </div>
              <MemoryItem
                v-for="r in g.rows"
                :key="r.id"
                :row="r"
                :open="openId === r.id"
                :editing="editing?.id === r.id ? editing : undefined"
                :busy="busy"
                source="a finished turn"
                :when="when(r.timestamp)"
                @toggle="openId = openId === r.id ? undefined : r.id"
                @edit="editing = { id: r.id, text: r.content }"
                @cancel="editing = undefined"
                @save="text => { editing = { id: r.id, text }; update() }"
                @forget="forget(r.id)"
              />
            </div>
          </SideSection>
          <SideSection
            v-if="summaries.length"
            title="Older, summarised"
            :summary="String(summaries.length)"
          >
            <MemoryItem
              v-for="r in summaries.slice(0, SHOWN)"
              :key="r.id"
              :row="r"
              :open="openId === r.id"
              :busy="busy"
              source="omp's summary"
              :when="when(r.timestamp)"
              @toggle="openId = openId === r.id ? undefined : r.id"
              @forget="forget(r.id)"
            />
            <p
              v-if="summaries.length > SHOWN"
              class="side-note"
            >
              {{ summaries.length - SHOWN }} more; search finds them.
            </p>
          </SideSection>
        </template>
      </template>

      <template v-else-if="backend === 'hindsight'">
        <p class="side-note">
          {{ status?.status.message ?? 'omp sends whole sessions to the Hindsight server, which keeps and recalls them.' }}
        </p>
      </template>

      <template v-else>
        <p
          v-if="!files.length && !loading"
          class="side-note"
        >
          Nothing kept yet.
        </p>
        <section
          v-for="f in files"
          :key="f.name"
        >
          <div class="side-sec">
            {{ f.name }}
          </div>
          <OmpMarkdown
            :value="f.text"
            class="text-sm"
          />
        </section>
      </template>
    </template>
  </div>
</template>

<style scoped>
.kv { display: flex; align-items: center; gap: 6px; font-size: 13px; }
.report { padding: 8px 10px; border: 1px solid var(--ui-border); border-radius: 8px; font-size: 13px; }
.mem { display: flex; flex-direction: column; gap: 2px; padding: 6px 0; font-size: 13px; border-bottom: 1px solid var(--ui-border-muted); }
</style>
