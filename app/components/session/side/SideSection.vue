<script setup lang="ts">
// A section of the Session view (plans/W12-focus.md §3.3): its name and a short summary, open or
// folded to that one line. `open` is what it should be now: live work open, finished or reference
// folded. When that changes (a to-do list finishing) the section follows; between changes, the
// user's click wins. `actions` is a menu at the end of that line.
const props = defineProps<{ title: string, summary?: string, open?: boolean }>()
const shown = ref(props.open ?? false)
watch(() => props.open, v => (shown.value = v ?? false))
</script>

<template>
  <section class="relative">
    <button
      type="button"
      class="side-sec fold"
      :class="{ 'pe-8': $slots.actions }"
      :aria-expanded="shown"
      @click="shown = !shown"
    >
      <span class="min-w-0 truncate">{{ title }}</span>
      <span
        v-if="summary"
        class="num max-w-[55%] truncate text-xs text-dimmed"
        :title="summary"
      >{{ summary }}</span>
      <UIcon
        name="i-lucide-chevron-right"
        class="chev"
        :class="{ open: shown }"
      />
    </button>
    <div
      v-if="$slots.actions"
      class="absolute end-0 top-0 flex h-[30px] items-center"
    >
      <slot name="actions" />
    </div>
    <slot v-if="shown" />
  </section>
</template>

<style scoped>
.fold { display: flex; align-items: center; gap: 6px; width: 100%; min-height: 30px; margin-bottom: 0; text-align: left; font-size: 13px; color: var(--ui-text); transition: color .15s ease-out; }
.fold > :first-child { margin-right: auto; font-weight: 500; }
.fold[aria-expanded="true"] { margin-bottom: 6px; color: var(--ui-text-highlighted); }
.fold:hover { color: var(--ui-text-highlighted); }
.fold:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; border-radius: 4px; }
.chev { flex: none; width: 14px; height: 14px; color: var(--ui-text-dimmed); }
.chev.open { rotate: 90deg; }
@media (prefers-reduced-motion: no-preference) { .chev { transition: rotate .15s var(--ease-out); } }
</style>
