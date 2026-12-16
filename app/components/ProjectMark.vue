<script setup lang="ts">
import { NO_PROJECT } from '~/composables/useWorkspaces'
import type { Workspace } from '~/composables/useWorkspaces'

const props = defineProps<{ project: Workspace }>()
// Keep the same mark when a project is renamed or moves up the list.
const colors = ['text-primary', 'text-info', 'text-success', 'text-secondary']
const color = computed(() => colors[props.project.id.charCodeAt(props.project.id.length - 1) % colors.length])
</script>

<template>
  <span
    class="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-current/10 text-sm leading-none font-semibold"
    :class="project.id === NO_PROJECT ? 'text-muted' : color"
    aria-hidden="true"
  >
    <UIcon
      v-if="project.id === NO_PROJECT"
      name="i-lucide-message-square-dashed"
      class="size-4"
    />
    <template v-else>{{ String.fromCodePoint(project.name.codePointAt(0)!) }}</template>
  </span>
</template>
