<script setup lang="ts">
// An agent's status as one small mark: the spinner while it works, a check when it finished,
// a cross when it failed, a dash when it was stopped or its end isn't known.
import type { AgentStatus } from '~/utils/omp/agents'

defineProps<{ status: AgentStatus }>()
const LABEL: Record<AgentStatus, string> = { pending: 'Waiting to start', running: 'Working', completed: 'Finished', failed: 'Failed', aborted: 'Stopped', ended: 'Ended with the session' }
</script>

<template>
  <span
    class="glyph"
    role="img"
    :aria-label="LABEL[status]"
    :title="LABEL[status]"
  >
    <i
      v-if="status === 'running'"
      class="spin work-flow"
    />
    <UIcon
      v-else
      :name="status === 'completed' ? 'i-lucide-check' : status === 'failed' ? 'i-lucide-x' : status === 'pending' ? 'i-lucide-dot' : 'i-lucide-minus'"
      :class="[status === 'completed' ? 'text-success' : status === 'failed' ? 'text-error' : 'text-dimmed', { 'work-queued': status === 'pending' }]"
    />
  </span>
</template>

<style scoped>
.glyph { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 12px; height: 12px; }
.glyph :deep(svg), .glyph > span { width: 12px; height: 12px; }
</style>
