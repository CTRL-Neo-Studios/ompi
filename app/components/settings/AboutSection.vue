<script setup lang="ts">
// Settings › About: ompi's version and the omp it runs.
import { getVersion } from '@tauri-apps/api/app'

const ws = useWorkspaces()
const version = ref<string>()
onMounted(async () => {
  version.value = await getVersion().catch(() => undefined)
})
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
        :loading="ws.loading.value"
        @click="ws.recheck()"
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
        <span class="num text-sm text-muted">{{ version ?? '—' }}</span>
      </SettingRow>
      <template v-if="ws.omp.value">
        <SettingRow
          id="omp-version"
          label="omp"
          :description="ws.omp.value.supported ? undefined : `Too old: ompi needs ${ws.omp.value.minVersion} or later. Run omp update.`"
        >
          <span class="num text-sm text-muted">{{ ws.omp.value.version }}</span>
        </SettingRow>
        <SettingRow
          id="omp-binary"
          label="Binary"
          description="To use another, start ompi with OMPI_OMP_PATH=/path/to/omp."
        >
          <span class="max-w-72 truncate font-mono text-xs text-muted">{{ ws.omp.value.path }}</span>
        </SettingRow>
        <SettingRow
          id="omp-data"
          label="Data folder"
          description="Where omp keeps sessions, logins and settings."
        >
          <span class="max-w-72 truncate font-mono text-xs text-muted">{{ ws.omp.value.agentDir }}</span>
        </SettingRow>
      </template>
    </div>
  </SettingsSection>
</template>
