<script setup lang="ts">
import { clockText } from '~/utils/omp/agents'
import type { Item } from '~/utils/omp/transcript'
import { workHeader } from '~/utils/omp/work'
import { vMenu } from '~/utils/menus'

const props = defineProps<{ steps: Item[], working: boolean, open: boolean }>()
const emit = defineEmits<{ toggle: [] }>()
const summary = computed(() => workHeader(props.steps))
const head = computed(() => props.working ? 'Working' : summary.value.ms >= 1000 ? `Worked for ${clockText(summary.value.ms)}` : 'Worked')
</script>

<template>
  <button
    v-menu="() => [{ label: open ? 'Fold' : 'Open', onSelect: () => emit('toggle') }]"
    type="button"
    class="work flex min-h-6 items-center gap-1.5 self-start rounded text-[13px] text-muted hover:text-highlighted focus-visible:outline-2 focus-visible:outline-offset-2"
    :aria-expanded="open"
    @click="emit('toggle')"
  >
    {{ head }}
    <span class="num text-dimmed">· {{ summary.rows }} steps</span>
    <UIcon
      name="i-lucide-chevron-right"
      class="size-3.5 text-dimmed motion-safe:transition-transform"
      :class="{ 'rotate-90': open }"
    />
  </button>
</template>
