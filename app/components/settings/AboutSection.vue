<script setup lang="ts">
// Settings › About: ompi's version, and which omp it runs. Several can be installed at once (bun,
// Homebrew, npm, a local build); the choice here is kept by ompi and used for new sessions.
import { getVersion } from '@tauri-apps/api/app'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import type { UpdatePhase } from '~/composables/useUpdater'
import { background, errorText } from '~/utils/background'
import { copyDetails, logFile } from '~/utils/details'
import { host } from '~/utils/omp/host'
import type { OmpCandidate } from '~/utils/omp/types'
import { UPDATE_CHANNELS, updateChannel } from '~/utils/settings'
import type { UpdateChannel } from '~/utils/settings'

const ws = useWorkspaces()
const toast = useToast()
const version = ref<string>()
onMounted(async () => {
  version.value = await getVersion().catch(() => undefined)
})

// ompi's log (plans/W26-error-handling.md W26.D3): kept on this computer, a few MB at most.
const logPath = ref<string>()
onMounted(async () => {
  logPath.value = (await logFile().catch(() => undefined))?.path
})
const report = useReport()
function copy() {
  background(async () => {
    await copyDetails()
    toast.add({ title: 'Details copied', description: 'ompi\'s version and the last lines of its log.', icon: 'i-lucide-clipboard-check' })
  }, report('copy the details'))
}

const updater = useUpdater()
const updateNote = computed(() => {
  const next = updater.found.value?.version
  const arrived = updater.percent.value === undefined ? '' : `, ${updater.percent.value}%`
  const notes: Record<UpdatePhase, string | undefined> = {
    idle: undefined,
    checking: 'Checking for updates…',
    current: 'Up to date.',
    available: `Version ${next} is available. Installing restarts ompi and stops running turns.`,
    installing: `Downloading ${next}${arrived}. ompi restarts when it's done.`,
    failed: `Couldn't update: ${updater.error.value}`,
    unsupported: 'This is a debug build, which doesn\'t update itself.',
  }
  return notes[updater.phase.value]
})
const updateFound = computed(() => updater.phase.value === 'available' || updater.phase.value === 'installing')

// Which releases to follow. Picking one checks again, so the note says what that channel offers.
const { settings, update } = useSettings()
const channels = computed(() => UPDATE_CHANNELS.map(c => ({
  ...c,
  label: c.value === 'auto' ? `${c.label} (${updateChannel('auto', version.value)})` : c.label,
})))
async function pickChannel(channel: UpdateChannel) {
  await update('updates', { channel })
  if (updater.phase.value !== 'unsupported' && updater.phase.value !== 'installing') await updater.check()
}

const AUTO = '·path'
const candidates = ref<OmpCandidate[]>()
const looking = ref(false)
async function look() {
  looking.value = true
  try {
    candidates.value = await host.ompCandidates()
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t look for omp', description: errorText(e), color: 'error' })
  }
  finally {
    looking.value = false
  }
}
onMounted(look)

const items = computed(() => {
  const first = candidates.value?.find(c => c.automatic)
  return [
    { label: 'Automatic', value: AUTO, description: first ? `${first.source} · ${first.version ?? 'unknown version'}` : 'none found' },
    ...(candidates.value ?? []).map(c => ({ label: `${c.source} · ${c.version ?? 'unknown version'}`, value: c.path, description: c.path })),
  ]
})
const selected = computed(() => (ws.omp.value?.pickedBy === 'chosen' ? ws.omp.value.path : AUTO))
const setup = useOmpSetup()
const updating = computed(() => setup.running.value && !setup.need.value)
/** A newer omp that `omp update` can fetch. */
const newer = ref<string>()
const switching = ref(false)
const checkingOmp = ref(false)
const ompNote = ref<string>()
watch(ws.omp, () => {
  checkingOmp.value = false
  ompNote.value = undefined
  newer.value = undefined
})
async function updateOmp() {
  ompNote.value = 'Updating omp…'
  await setup.start('update')
  // A new version clears the note itself.
  const end = setup.state.value
  if (ompNote.value) ompNote.value = end.phase === 'failed' ? `Couldn’t update omp: ${end.text}` : undefined
}

async function checkOmp() {
  const install = ws.omp.value
  checkingOmp.value = true
  ompNote.value = 'Checking for omp updates…'
  try {
    const result = await host.ompCheckUpdate()
    if (install !== ws.omp.value) return
    if (result.kind === 'managed') {
      const status = result.latest === install?.version ? 'omp is up to date.' : `Latest stable omp: ${result.latest}.`
      ompNote.value = `${status} Updates are managed by ${result.manager}.`
    }
    else if (result.kind === 'available') {
      newer.value = result.version
      ompNote.value = `omp ${result.version} is available. Open sessions keep the omp they started with.`
    }
    else ompNote.value = 'omp is up to date.'
  }
  catch (e) {
    if (install === ws.omp.value) ompNote.value = `Couldn’t check for omp updates: ${errorText(e)}`
  }
  finally {
    if (install === ws.omp.value) checkingOmp.value = false
  }
}

async function choose(v: string) {
  if (v === selected.value) return
  switching.value = true
  try {
    await host.ompChoose(v === AUTO ? null : v)
    await ws.recheck()
    toast.add({ title: 'omp switched', description: 'New sessions use it. Open sessions keep the omp they started with.', icon: 'i-lucide-terminal' })
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t switch omp', description: errorText(e), color: 'error' })
  }
  finally {
    switching.value = false
  }
}
</script>

<template>
  <SettingsSection
    title="About"
    description="ompi runs your installed omp, so it uses your logins, config, MCP servers and sessions."
  >
    <template #actions>
      <UButton
        label="Check again"
        icon="i-lucide-refresh-cw"
        size="sm"
        variant="ghost"
        :loading="ws.loading.value || looking"
        @click="ws.recheck(); look()"
      />
    </template>
    <OmpSetup v-if="setup.need.value" />
    <UAlert
      v-else-if="ws.ompError.value"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      title="omp isn't available"
      :description="ws.ompError.value"
    />
    <div class="set-card">
      <SettingRow
        id="ompi-version"
        label="ompi"
        :description="updateNote"
      >
        <span class="flex items-center gap-2 text-sm text-muted">
          <UIcon
            name="i-mg-star"
            class="deco size-4 shrink-0 text-dimmed"
          />
          <span class="num">{{ version ?? '—' }}</span>
        </span>
        <UButton
          v-if="updateFound"
          label="Install and restart"
          icon="i-lucide-download"
          size="sm"
          :loading="updater.phase.value === 'installing'"
          @click="updater.install()"
        />
        <UButton
          v-else-if="updater.phase.value !== 'unsupported'"
          label="Check for updates"
          size="sm"
          color="neutral"
          variant="outline"
          :loading="updater.phase.value === 'checking'"
          @click="updater.check()"
        />
      </SettingRow>
      <SettingRow
        id="update-channel"
        label="Update channel"
        description="Which releases ompi offers to install. Alpha and beta come sooner and are less tested."
      >
        <USelect
          :model-value="settings.updates.channel"
          :items="channels"
          class="w-60"
          @update:model-value="v => pickChannel(v as UpdateChannel)"
        />
      </SettingRow>
      <SettingRow
        id="omp-binary"
        label="omp to run"
        :description="ws.omp.value?.pickedBy === 'env'
          ? 'Set by OMPI_OMP_PATH, which overrides this choice while it is set.'
          : 'If several are installed (bun, Homebrew, npm, the installer), pick one. New sessions use it.'"
      >
        <USelect
          :model-value="selected"
          :items="items"
          :loading="looking || switching"
          :disabled="ws.omp.value?.pickedBy === 'env'"
          :ui="{ content: 'min-w-96' }"
          class="w-60"
          @update:model-value="v => choose(String(v))"
        />
      </SettingRow>
      <template v-if="ws.omp.value">
        <SettingRow
          id="omp-version"
          label="Version"
          :description="ompNote"
        >
          <span class="num text-sm text-muted">{{ ws.omp.value.version }}</span>
          <UButton
            v-if="updating"
            label="Stop"
            size="sm"
            color="neutral"
            variant="outline"
            @click="background(setup.stop, report('stop'))"
          />
          <UButton
            v-else-if="newer"
            label="Update omp"
            icon="i-lucide-download"
            size="sm"
            :disabled="switching"
            @click="updateOmp"
          />
          <UButton
            v-else-if="ws.omp.value.supported"
            label="Check for omp updates"
            size="sm"
            color="neutral"
            variant="outline"
            :loading="checkingOmp"
            :disabled="switching || ws.loading.value"
            @click="checkOmp"
          />
        </SettingRow>
        <SettingRow
          id="omp-path"
          label="Running"
        >
          <span
            class="max-w-72 truncate font-mono text-xs text-muted"
            :title="ws.omp.value.path"
          >{{ ws.omp.value.path }}</span>
        </SettingRow>
        <SettingRow
          v-if="ws.omp.value.terminalLine"
          id="omp-terminal"
          label="omp in a terminal"
          description="A terminal doesn’t find omp yet. Run this in one, then open a new terminal."
        >
          <CopyLine
            :text="ws.omp.value.terminalLine"
            class="w-72"
          />
        </SettingRow>
        <SettingRow
          id="omp-data"
          label="Data folder"
          description="Where omp keeps sessions, logins and settings."
        >
          <span
            class="max-w-72 truncate font-mono text-xs text-muted"
            :title="ws.omp.value.agentDir"
          >{{ ws.omp.value.agentDir }}</span>
        </SettingRow>
      </template>
      <SettingRow
        v-if="logPath"
        id="ompi-log"
        label="Log"
        description="What ompi notes as it runs, kept on this computer. Copy details puts its last lines on the clipboard with ompi's version, for a report."
      >
        <UButton
          label="Show log"
          size="sm"
          color="neutral"
          variant="ghost"
          @click="background(() => revealItemInDir(logPath!), report('show the log'))"
        />
        <UButton
          label="Copy details"
          icon="i-lucide-clipboard"
          size="sm"
          color="neutral"
          variant="outline"
          @click="copy"
        />
      </SettingRow>
    </div>
  </SettingsSection>
</template>
