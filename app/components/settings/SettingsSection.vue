<script setup lang="ts">
// One section of Settings: its name, a line on what it covers, actions on the right, then content.
defineProps<{ title: string, description?: string }>()
</script>

<template>
  <section class="flex flex-col gap-4">
    <header class="flex flex-wrap items-start gap-x-2 gap-y-3">
      <div class="min-w-0 flex-1 basis-64">
        <h2 class="text-lg font-semibold text-highlighted">
          {{ title }}
        </h2>
        <p
          v-if="description"
          class="mt-1 text-sm text-muted"
        >
          {{ description }}
        </p>
      </div>
      <slot name="actions" />
    </header>
    <slot />
  </section>
</template>
