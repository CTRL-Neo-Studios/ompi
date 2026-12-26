<script setup lang="ts">
// The ways omp may compact by itself, in the order it tries them (`compaction.methodOrder`,
// plans/W82-keys-and-context.md §5). One left out of the list isn't tried; one has to stay.
import { METHODS } from '~/utils/omp/room'

const props = defineProps<{ order: string[], disabled?: boolean }>()
const emit = defineEmits<{ change: [order: string[]] }>()

const off = computed(() => Object.keys(METHODS).filter(m => !props.order.includes(m)))
function up(i: number) {
  const next = [...props.order]
  next.splice(i - 1, 2, next[i]!, next[i - 1]!)
  emit('change', next)
}
const toggle = (m: string, on: boolean) => emit('change', on ? [...props.order, m] : props.order.filter(o => o !== m))
</script>

<template>
  <ol class="flex w-full flex-col">
    <li
      v-for="(m, i) in [...order, ...off]"
      :key="m"
      class="flex items-center gap-3 border-t border-default py-1.5 first:border-t-0"
    >
      <span class="num w-4 shrink-0 text-xs text-dimmed">{{ i < order.length ? i + 1 : '' }}</span>
      <span class="min-w-0 flex-1 text-sm">
        <span :class="i < order.length ? 'text-default' : 'text-dimmed'">{{ METHODS[m]?.label ?? m }}</span>
        <span class="block text-xs text-muted">{{ METHODS[m]?.description }}</span>
      </span>
      <UButton
        v-if="i && i < order.length"
        icon="i-lucide-arrow-up"
        size="xs"
        color="neutral"
        variant="ghost"
        :disabled="disabled"
        :aria-label="`Try ${METHODS[m]?.label ?? m} sooner`"
        @click="up(i)"
      />
      <USwitch
        :model-value="i < order.length"
        size="sm"
        :disabled="disabled || (order.length === 1 && !i)"
        :aria-label="`Use ${METHODS[m]?.label ?? m}`"
        @update:model-value="on => toggle(m, on)"
      />
    </li>
  </ol>
</template>
