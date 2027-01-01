<script setup lang="ts">
import { openPath } from '@tauri-apps/plugin-opener'
import { host } from '~/utils/omp/host'

const props = defineProps<{ file: string, id: string }>()
const report = useReport()('open the full output')
function openLog() {
  void host.sessionLog(props.file, props.id).then(path => openPath(path)).catch(report)
}
</script>

<template>
  <button
    type="button"
    class="rounded-md bg-elevated px-2 py-0.5 text-xs text-muted transition-colors hover:bg-accented hover:text-highlighted focus-visible:outline-2 focus-visible:outline-offset-2"
    @click="openLog"
  >
    Open the full output
  </button>
</template>
