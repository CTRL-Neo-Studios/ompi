<script setup lang="ts">
// Messages waiting to go later, in the popover of their part of the live line (plans/W42 §3.8,
// plans/W77 §4).
import type { Session } from '~/composables/useSession'

defineProps<{ session: Session }>()

function when(at: number): string {
  const d = new Date(at)
  return d.toLocaleString([], { weekday: d.toDateString() === new Date().toDateString() ? undefined : 'short', hour: 'numeric', minute: '2-digit' })
}
</script>

<template>
  <ul
    class="flex max-h-72 w-96 max-w-[90vw] flex-col gap-0.5 overflow-y-auto p-1.5 text-sm"
    aria-label="Messages going later"
  >
    <li
      v-for="p in session.scheduled.value"
      :key="p.id"
      class="flex items-center gap-2 rounded-md px-2 py-1"
    >
      <UIcon
        name="i-lucide-clock"
        class="size-4 shrink-0 text-muted"
      />
      <span
        class="min-w-0 flex-1 truncate"
        :title="p.text"
      >{{ p.text }}</span>
      <span class="num text-xs text-dimmed">{{ when(p.dueAt) }}</span>
      <UButton
        label="Cancel"
        size="xs"
        variant="ghost"
        color="neutral"
        @click="session.cancelScheduled(p.id)"
      />
    </li>
  </ul>
</template>
