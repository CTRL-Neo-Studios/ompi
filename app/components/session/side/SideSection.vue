<script setup lang="ts">
// A section of the Session view (plans/W12-focus.md §3.3): its name and a short summary, open or
// folded to that one line. `open` is what it should be now: live work open, finished or reference
// folded. When that changes (a to-do list finishing) the section follows; between changes, the
// user's click wins.
const props = defineProps<{ title: string, summary?: string, open?: boolean }>()
const shown = ref(props.open ?? false)
watch(() => props.open, v => (shown.value = v ?? false))
</script>

<template>
  <section>
    <button
      type="button"
      class="side-sec fold"
      :aria-expanded="shown"
      @click="shown = !shown"
    >
      <span>{{ title }}</span>
      <span
        v-if="summary"
        class="num"
      >· {{ summary }}</span>
      <UIcon
        name="i-lucide-chevron-right"
        class="chev"
        :class="{ open: shown }"
      />
    </button>
    <slot v-if="shown" />
  </section>
</template>

<style scoped>
.fold { display: flex; align-items: center; gap: 4px; width: 100%; text-align: left; transition: color .15s ease-out; }
.fold:hover { color: var(--ui-text-highlighted); }
.fold:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; border-radius: 4px; }
.chev { width: 12px; height: 12px; opacity: 0; transition: opacity .15s ease-out, rotate .15s var(--ease-out); }
.fold:hover .chev, .fold:focus-visible .chev, .chev:not(.open) { opacity: 1; }
.chev.open { rotate: 90deg; }
</style>
