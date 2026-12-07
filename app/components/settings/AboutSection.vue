<script setup lang="ts">
// Settings › About: ompi's version, and which omp it runs. Several can be installed at once (bun,
// Homebrew, npm, a local build); the choice here is kept by ompi and used for new sessions.
import { getVersion } from '@tauri-apps/api/app'
import { errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'
import type { OmpCandidate } from '~/utils/omp/types'

const ws = useWorkspaces()
const toast = useToast()
const version = ref<string>()
onMounted(async () => {
  version.value = await getVersion().catch(() => undefined)
})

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
  const first = candidates.value?.find(c => c.onPath)
  return [
    { label: 'First on PATH', value: AUTO, description: first ? `${first.source} · ${first.version ?? 'unknown version'}` : 'none found' },
    ...(candidates.value ?? []).map(c => ({ label: `${c.source} · ${c.version ?? 'unknown version'}`, value: c.path, description: c.path })),
  ]
})
const selected = computed(() => (ws.omp.value?.pickedBy === 'chosen' ? ws.omp.value.path : AUTO))
const switching = ref(false)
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
    <UAlert
      v-if="ws.ompError.value"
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
      >
        <span class="flex items-center gap-2 text-sm text-muted">
          <UIcon
            name="i-mg-star"
            class="deco size-4 shrink-0 text-dimmed"
          />
          <span class="num">{{ version ?? '—' }}</span>
        </span>
      </SettingRow>
      <SettingRow
        id="omp-binary"
        label="omp to run"
        :description="ws.omp.value?.pickedBy === 'env'
          ? 'Set by OMPI_OMP_PATH, which overrides this choice while it is set.'
          : 'If several are installed (bun, Homebrew, npm), pick one. New sessions use it.'"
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
          :description="ws.omp.value.supported ? undefined : `Too old: ompi needs ${ws.omp.value.minVersion} or later. Run omp update.`"
        >
          <span class="num text-sm text-muted">{{ ws.omp.value.version }}</span>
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
    </div>
  </SettingsSection>
</template>
