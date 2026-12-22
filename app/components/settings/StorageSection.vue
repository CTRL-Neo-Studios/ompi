<script setup lang="ts">
// Settings › Storage (plans/W50-sessions.md §3.6): what omp's sessions and saved files take, what
// `omp gc` would clean up, and when. The settings are omp's own (`gc.*`), so omp in the terminal
// shares them.
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import ConfirmModal from '~/components/ConfirmModal.vue'
import { errorText } from '~/utils/background'
import { configArg } from '~/utils/omp/config'
import { host } from '~/utils/omp/host'
import type { OmpConfigEntry, StorageReport } from '~/utils/omp/types'
import { fileManager } from '~/utils/platform'
import { sizeText } from '~/utils/sessions'
import { gcLines } from '~/utils/storage'
import type { GcReport } from '~/utils/storage'

const toast = useToast()
const overlay = useOverlay()
const ws = useWorkspaces()

const report = ref<StorageReport>()
const config = ref<Record<string, OmpConfigEntry>>()
const loadError = ref<string>()
async function load(): Promise<void> {
  try {
    const [r, c] = await Promise.all([host.storageReport(), host.ompConfigList()])
    report.value = r
    config.value = c
  }
  catch (e) {
    loadError.value = errorText(e)
  }
}
onMounted(load)

function get<T>(key: string, fallback: T): T {
  return (config.value?.[key]?.value as T | undefined) ?? fallback
}
async function set(key: string, v: unknown): Promise<void> {
  try {
    const entry = await host.ompConfigSet(key, configArg(config.value?.[key]?.type ?? 'string', v))
    if (config.value) config.value[key] = entry
    report.value = await host.storageReport()
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t change it', description: errorText(e), color: 'error' })
  }
}

// Unsent messages (plans/W77-composer-drafts-and-tray.md §3): ompi's own, not omp's.
const drafts = useDrafts()
const draftsBytes = ref(0)
watch(drafts.count, async () => (draftsBytes.value = await host.draftsBytes().catch(() => 0)), { immediate: true })
async function deleteDrafts(): Promise<void> {
  const go = await overlay.create(ConfirmModal, { destroyOnClose: true }).open({
    title: 'Delete every saved draft?',
    description: 'Unsent messages of closed tabs and sessions can’t come back. What is in an open composer stays there, and is saved again when you change it.',
    action: 'Delete drafts',
  }).result
  if (!go) return
  await drafts.clear().catch((e: unknown) => toast.add({ title: 'Couldn\'t delete the drafts', description: errorText(e), color: 'error' }))
}

const plan = computed(() => (report.value ? gcLines(report.value.gc as GcReport, false) : []))
const nothing = computed(() => plan.value.length === 1 && plan.value[0] === 'Nothing to clean up.')
const cleaning = ref(false)
async function clean(): Promise<void> {
  const go = await overlay.create(ConfirmModal, { destroyOnClose: true }).open({
    title: 'Clean up omp\'s storage?',
    description: `${plan.value.join(' ')} omp in the terminal and running sessions keep working; sessions in use or unfinished stay.`,
    action: 'Clean up',
    safe: true,
  }).result
  if (!go) return
  cleaning.value = true
  try {
    const done = await host.storageClean()
    toast.add({ title: 'Cleaned up', description: gcLines(done as GcReport, true).join(' ') })
    await Promise.all([load(), ws.refresh()])
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t clean up', description: errorText(e), color: 'error' })
  }
  finally {
    cleaning.value = false
  }
}
</script>

<template>
  <SettingsSection
    title="Storage"
    description="What omp keeps on this computer: every session, and the images and files they use. omp in the terminal uses these settings too."
  >
    <div class="set-card">
      <SettingRow
        id="storage-drafts"
        label="Unsent messages"
        description="What you typed and didn’t send, so it survives a closed tab or a restart. Plain text and pictures in ompi’s own folder on this computer."
      >
        <div class="flex items-center gap-2">
          <span class="num text-sm text-muted">{{ drafts.count.value ? `${drafts.count.value} · ${sizeText(draftsBytes)}` : 'None' }}</span>
          <UButton
            v-if="drafts.count.value"
            label="Delete…"
            size="xs"
            variant="ghost"
            @click="deleteDrafts"
          />
        </div>
      </SettingRow>
    </div>
    <p
      v-if="loadError"
      class="text-sm text-error"
    >
      {{ loadError }}
    </p>
    <template v-else-if="report && config">
      <div class="set-card">
        <SettingRow
          id="storage-sessions"
          label="Sessions"
          :description="`${ws.sessions.value.length} sessions.`"
        >
          <span class="num text-sm text-muted">{{ sizeText(report.sessionsBytes) }}</span>
        </SettingRow>
        <SettingRow
          id="storage-blobs"
          label="Saved images and files"
          description="What sessions pasted or read, kept once however many sessions use it."
        >
          <span class="num text-sm text-muted">{{ sizeText(report.blobsBytes) }}</span>
        </SettingRow>
        <SettingRow
          id="storage-archive"
          label="Archived sessions"
          :description="report.archiveBytes ? 'Old sessions omp compressed. ompi doesn\'t list them; omp can still resume one by its file.' : 'None yet. Cleaning up archives old sessions here, out of the list.'"
        >
          <div class="flex items-center gap-2">
            <span class="num text-sm text-muted">{{ report.archiveBytes ? sizeText(report.archiveBytes) : '—' }}</span>
            <UButton
              v-if="report.archiveBytes"
              :label="`Show in ${fileManager}`"
              size="xs"
              variant="ghost"
              @click="revealItemInDir(report.archiveDir)"
            />
          </div>
        </SettingRow>
      </div>

      <h3 class="mt-2 text-sm font-medium text-highlighted">
        Cleaning up
      </h3>
      <div class="set-card">
        <SettingRow
          id="storage-clean"
          label="Clean up now"
          :description="plan.join(' ')"
        >
          <UButton
            label="Clean up"
            size="sm"
            variant="soft"
            :loading="cleaning"
            :disabled="nothing"
            @click="clean"
          />
        </SettingRow>
        <SettingRow
          id="storage-archive-old"
          label="Archive old sessions"
          description="Compress sessions nobody has opened for a while and take them out of the list. The newest ones stay, and so do unfinished ones."
        >
          <USwitch
            :model-value="get('gc.archive', true)"
            aria-label="Archive old sessions"
            @update:model-value="v => set('gc.archive', v)"
          />
        </SettingRow>
        <template v-if="get('gc.archive', true)">
          <SettingRow
            id="storage-archive-days"
            label="After days unused"
          >
            <UInputNumber
              :model-value="get('gc.coldArchiveAfterDays', 30)"
              :min="1"
              size="sm"
              class="w-28"
              @update:model-value="v => v && set('gc.coldArchiveAfterDays', v)"
            />
          </SettingRow>
          <SettingRow
            id="storage-keep-per-project"
            label="Keep the newest in each project"
          >
            <UInputNumber
              :model-value="get('gc.retainNewestPerCwd', 10)"
              :min="0"
              size="sm"
              class="w-28"
              @update:model-value="v => v !== null && set('gc.retainNewestPerCwd', v)"
            />
          </SettingRow>
        </template>
        <SettingRow
          id="storage-blobs-clean"
          label="Delete unused saved files"
          description="Images and files no session uses any more."
        >
          <USwitch
            :model-value="get('gc.blobs', true)"
            aria-label="Delete unused saved files"
            @update:model-value="v => set('gc.blobs', v)"
          />
        </SettingRow>
      </div>
    </template>
    <USkeleton
      v-else
      class="h-40 w-full"
    />
  </SettingsSection>
</template>
