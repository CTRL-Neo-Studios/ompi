<script setup lang="ts">
// A setting as a row (UI-POLISH D1): what it is and what it does on the left, its control on the
// right. `stacked` puts a wide control under the text instead. `id` lets search land on the row.
defineProps<{ label: string, description?: string, id?: string, stacked?: boolean }>()
</script>

<template>
  <div
    :id="id ? `setting-${id}` : undefined"
    class="set-row"
    :class="{ stacked }"
  >
    <div class="min-w-0 flex-1">
      <div class="text-sm font-medium text-highlighted">
        {{ label }}
      </div>
      <p
        v-if="description"
        class="mt-0.5 text-sm text-muted"
      >
        {{ description }}
      </p>
    </div>
    <div class="set-control">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.set-row { display: flex; align-items: center; gap: 24px; padding: 14px 0; scroll-margin-top: calc(var(--ui-header-height) + 24px); }
.set-row.stacked { flex-direction: column; align-items: stretch; gap: 12px; }
.set-control { display: flex; flex: none; align-items: center; gap: 8px; }
.stacked .set-control { flex: auto; }
/* Search lands here: the row glows once. */
.set-row:target, .set-row.flash { animation: set-flash 1.2s var(--ease-out); }
@keyframes set-flash { 0%, 30% { box-shadow: -16px 0 0 0 var(--ui-bg-accented), 16px 0 0 0 var(--ui-bg-accented); background: var(--ui-bg-accented); } }
@media (prefers-reduced-motion: reduce) { .set-row.flash { animation: none; } }
</style>
