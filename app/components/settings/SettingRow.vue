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
.set-row { display: flex; align-items: center; gap: 20px; padding: 14px 0; scroll-margin-block: 20px; }
.set-row.stacked { flex-direction: column; align-items: stretch; gap: 12px; }
.set-control { display: flex; max-width: 100%; flex: none; align-items: center; gap: 8px; }
.stacked .set-control { flex: auto; }
@container preferences (width < 520px) {
  .set-row:not(:has(.set-control > [role="switch"]:only-child)) { flex-direction: column; align-items: stretch; gap: 8px; }
  .set-control { flex-wrap: wrap; }
  .set-control > :deep(*) { max-width: 100%; }
  .set-control :deep(.seg) { flex-wrap: wrap; }
}
</style>
