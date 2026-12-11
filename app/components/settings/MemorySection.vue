<script setup lang="ts">
// Settings › Memory (plans/W9-memory.md §3.2): whether omp remembers from one session to the
// next, and how. The values are omp's own (`omp config`), so omp in the terminal shares them;
// running sessions get each change through the bridge, since omp doesn't reread its config.
import { errorText, logError } from '~/utils/background'
import { configArg } from '~/utils/omp/config'
import { host } from '~/utils/omp/host'
import type { OmpConfigEntry } from '~/utils/omp/types'

const toast = useToast()
const tabs = useTabs()

/** What recall by meaning downloads the first time (§6: a 234 MB runtime and a 210 MB model). */
const DOWNLOAD_MB = 440
/** Below this the download isn't complete. */
// ponytail: a size threshold for "downloaded"; omp's multilingual model is larger and still passes.
const READY_BYTES = 400 * 2 ** 20

const config = ref<Record<string, OmpConfigEntry>>()
const loadError = ref<string>()
onMounted(async () => {
  try {
    config.value = await host.ompConfigList()
  }
  catch (e) {
    loadError.value = errorText(e)
  }
})
/** A key's value as omp holds it (omp reports defaults too). */
function get<T>(key: string, fallback: T): T {
  return (config.value?.[key]?.value as T | undefined) ?? fallback
}

const backend = computed(() => get('memory.backend', 'off'))
const meaning = computed(() => backend.value === 'mnemopi' && !get('mnemopi.noEmbeddings', false))

/** A running session that can report and apply memory settings; Settings itself has none. */
const live = () => tabs.running().find(s => s.caps.value.memory)

const saving = ref(false)
/** Store `values` with `omp config set` (an empty string resets a key), then apply them to
 *  every running session. */
async function set(values: Record<string, unknown>): Promise<void> {
  saving.value = true
  try {
    for (const [key, v] of Object.entries(values)) {
      const entry = v === '' ? await host.ompConfigReset(key) : await host.ompConfigSet(key, configArg(config.value?.[key]?.type ?? 'string', v))
      if (config.value) config.value[key] = entry
    }
    await Promise.all(tabs.running().map(s => s.applyMemory(values)))
    await refresh()
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t change memory', description: errorText(e), color: 'error' })
  }
  finally {
    saving.value = false
  }
}

/** sharpshooter's model as omp resolves it, and where recall by meaning downloads to. */
const status = ref<{ model?: string, cacheDirs: string[] }>()
async function refresh(): Promise<void> {
  const s = live()
  status.value = s
    ? await s.memoryStatus().catch((e: unknown) => {
        logError(`Couldn't read the memory status: ${errorText(e)}`)
        return undefined
      })
    : undefined
  void watchDownload()
}
onMounted(refresh)

/** The download recall by meaning needs, started by one search in a running session so no
 *  turn waits on it without a word (§6). `bytes` grows while it runs. */
const download = ref<{ bytes: number, done: boolean, error?: string }>()
let timer: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => clearTimeout(timer))
async function watchDownload(): Promise<void> {
  clearTimeout(timer)
  const s = live()
  const dirs = status.value?.cacheDirs ?? []
  if (!meaning.value || !s || !dirs.length) return
  // Inside the try too: a failed size read must not end the poll unsaid.
  let bytes = 0
  try {
    bytes = await host.dirBytes(dirs)
    if (bytes >= READY_BYTES) {
      download.value = { bytes, done: true }
      return
    }
    const w = await s.warmMemory()
    download.value = { bytes, done: w.done, error: w.error }
    if (!w.done) timer = setTimeout(() => void watchDownload(), 1000)
  }
  catch (e) {
    download.value = { bytes, done: true, error: errorText(e) }
  }
}
watch(meaning, on => on && void watchDownload())

const mb = (b: number) => Math.round(b / 2 ** 20)
const downloadLine = computed(() => {
  const d = download.value
  if (!meaning.value) return undefined
  if (!live()) return `Downloads about ${DOWNLOAD_MB} MB the first time a session recalls.`
  if (!d) return undefined
  if (!d.done) return `Getting recall by meaning ready… ${mb(d.bytes)} of about ${DOWNLOAD_MB} MB`
  if (d.bytes >= READY_BYTES) return 'Ready.'
  return d.error ? `Couldn't download it: ${d.error}. Recall matches words until it can.` : 'Couldn\'t download it; omp may be offline. Recall matches words until it can.'
})

const SCOPES = [
  { value: 'per-project', label: 'This project only' },
  { value: 'per-project-tagged', label: 'This project, and what is kept for every project' },
  { value: 'global', label: 'Every project together' },
]
const KINDS = [
  { value: 'mnemopi', label: 'Memories', description: 'What you or omp choose to keep, and your finished turns, in a file per project on this computer. You can look through them, change and forget them.' },
  { value: 'sharpshooter', label: 'Decisions', description: 'Decisions you had to repeat or correct, which a small model picks out of your prompts and keeps in three files per project: architecture, product, style.' },
  { value: 'local', label: 'Session summaries', description: 'Summaries of sessions idle for 12 hours, written by a model when a session starts.' },
  { value: 'hindsight', label: 'Hindsight server', description: 'Whole sessions, sent to a Hindsight server, which keeps and recalls them.' },
]

/** The session shown last: its project's memory opens in its panel. */
const session = computed(() => tabs.recent.value.find(t => t.kind === 'session'))
function openMemory(): void {
  tabs.activate(session.value!.id)
  openView('memory')
}
</script>

<template>
  <SettingsSection
    title="Memory"
    description="What omp remembers from one session to the next. omp in the terminal uses these settings too."
  >
    <template
      v-if="session"
      #actions
    >
      <UButton
        label="Open this project's memory"
        size="sm"
        variant="ghost"
        trailing-icon="i-lucide-arrow-right"
        @click="openMemory"
      />
    </template>
    <p
      v-if="loadError"
      class="text-sm text-error"
    >
      {{ loadError }}
    </p>
    <template v-else-if="config">
      <div class="set-card">
        <SettingRow
          id="memory-on"
          label="Remember across sessions"
          :description="backend === 'off' ? 'Off: each session starts knowing only the project\'s files and what you tell it.' : 'On: what omp remembers is recalled into the first turn of each session, and the model can recall more as it works.'"
        >
          <USwitch
            :model-value="backend !== 'off'"
            :disabled="saving"
            aria-label="Remember across sessions"
            @update:model-value="v => set({ 'memory.backend': v ? 'mnemopi' : 'off' })"
          />
        </SettingRow>

        <template v-if="backend === 'mnemopi'">
          <SettingRow
            id="memory-kept"
            label="What is kept"
            description="What you or omp choose to keep, and your finished turns, word for word, in a file per project in omp's folder. A model reads those turns to pull facts out: the memory role."
          >
            <UButton
              label="Models"
              size="sm"
              variant="ghost"
              trailing-icon="i-lucide-arrow-right"
              @click="openSettings('models')"
            />
          </SettingRow>
          <SettingRow
            id="memory-recall"
            label="Recall at the start of a session"
            description="omp looks up what it remembers about your first message before it answers."
          >
            <USwitch
              :model-value="get('mnemopi.autoRecall', true)"
              :disabled="saving"
              aria-label="Recall at the start of a session"
              @update:model-value="v => set({ 'mnemopi.autoRecall': v })"
            />
          </SettingRow>
          <SettingRow
            id="memory-retain"
            label="Keep finished turns"
            description="Every fourth message, what you asked and what omp answered. Off, only what you or omp choose to keep."
          >
            <USwitch
              :model-value="get('mnemopi.autoRetain', true)"
              :disabled="saving"
              aria-label="Keep finished turns"
              @update:model-value="v => set({ 'mnemopi.autoRetain': v })"
            />
          </SettingRow>
          <SettingRow
            id="memory-scope"
            label="Across projects"
            description="Which projects' memories a session recalls."
          >
            <USelect
              :model-value="get('mnemopi.scoping', 'per-project')"
              :items="SCOPES"
              :disabled="saving"
              class="w-72"
              aria-label="Across projects"
              @update:model-value="v => set({ 'mnemopi.scoping': v })"
            />
          </SettingRow>
          <SettingRow
            id="memory-meaning"
            label="Recall by meaning"
            :description="`Finds memories that say the same thing in other words. Downloads about ${DOWNLOAD_MB} MB the first time; off, recall matches words.`"
          >
            <USwitch
              :model-value="!get('mnemopi.noEmbeddings', false)"
              :disabled="saving"
              aria-label="Recall by meaning"
              @update:model-value="v => set({ 'mnemopi.noEmbeddings': !v })"
            />
          </SettingRow>
          <p
            v-if="downloadLine"
            class="py-3 text-sm text-muted"
            role="status"
          >
            {{ downloadLine }}
          </p>
        </template>
      </div>

      <template v-if="backend !== 'off'">
        <h3 class="mt-2 text-sm font-medium text-highlighted">
          Other ways to remember
        </h3>
        <div class="set-card">
          <SettingRow
            id="memory-kind"
            label="What omp keeps"
            stacked
          >
            <URadioGroup
              :model-value="backend"
              :items="KINDS"
              :disabled="saving"
              aria-label="What omp keeps"
              @update:model-value="v => set({ 'memory.backend': v })"
            />
          </SettingRow>
          <SettingRow
            v-if="backend === 'sharpshooter'"
            id="memory-sharpshooter-model"
            label="Model that picks out decisions"
            :description="status?.model === 'unavailable' ? 'omp has no model it can use for this, so nothing is kept until you pick one.' : status?.model ? `Uses ${status.model}.` : 'Empty: omp\'s small-model role.'"
          >
            <ModelSelect
              :model-value="get<string>('sharpshooter.model', '') || undefined"
              empty-label="Small-model role"
              empty-description="omp's smol role"
              @update:model-value="v => set({ 'sharpshooter.model': v ?? '' })"
            />
          </SettingRow>
          <template v-if="backend === 'hindsight'">
            <SettingRow
              id="memory-hindsight-url"
              label="Server address"
            >
              <UInput
                :model-value="get('hindsight.apiUrl', '')"
                :disabled="saving"
                class="w-72"
                aria-label="Hindsight server address"
                @change="(e: Event) => set({ 'hindsight.apiUrl': (e.target as HTMLInputElement).value.trim() })"
              />
            </SettingRow>
            <SettingRow
              id="memory-hindsight-token"
              label="Token"
              description="If the server asks for one. Stored by omp; not shown again."
            >
              <UInput
                type="password"
                placeholder="Unchanged"
                :disabled="saving"
                class="w-72"
                aria-label="Hindsight token"
                @change="(e: Event) => { const t = (e.target as HTMLInputElement); const v = t.value.trim(); t.value = ''; if (v) void set({ 'hindsight.apiToken': v }) }"
              />
            </SettingRow>
          </template>
        </div>
      </template>
    </template>
    <USkeleton
      v-else
      class="h-40 w-full"
    />
  </SettingsSection>
</template>
