<script setup lang="ts">
// The head of a run of work in a reply (plans/W18-fold.md): "Working" while the turn goes on,
// "Worked for …" once it is done, the lines its edits added and removed, and a strip of the
// kinds of step it holds with the number of rows folded. A click opens or folds the run.
import { clockText } from '~/utils/omp/agents'
import type { Item } from '~/utils/omp/transcript'
import { runSummary } from '~/utils/omp/work'
import { vMenu } from '~/utils/menus'

const props = defineProps<{ steps: Item[], working: boolean, open: boolean, folded: number }>()
const emit = defineEmits<{ toggle: [] }>()
const s = computed(() => runSummary(props.steps))
const head = computed(() => (props.working ? 'Working' : s.value.ms >= 1000 ? `Worked for ${clockText(s.value.ms)}` : 'Worked'))
</script>

<template>
  <button
    v-menu="() => [{ label: open ? 'Fold' : 'Open', onSelect: () => emit('toggle') }]"
    type="button"
    class="work"
    :aria-expanded="open"
    :aria-label="`${head}, ${s.rows} ${s.rows === 1 ? 'step' : 'steps'}${open ? '' : ', folded'}`"
    @click="emit('toggle')"
  >
    <span class="line">
      <span class="text-muted">{{ head }}</span>
      <span
        v-if="s.added"
        class="num text-success"
      >+{{ s.added }}</span>
      <span
        v-if="s.removed"
        class="num text-error"
      >−{{ s.removed }}</span>
      <UIcon
        name="i-lucide-chevron-right"
        class="chev"
        :class="{ open }"
      />
    </span>
    <span
      v-if="!open"
      class="line strip"
    >
      <UIcon
        v-for="icon in s.icons"
        :key="icon"
        :name="icon"
        class="size-4"
      />
      <span
        v-if="folded"
        class="num"
      >+{{ folded }}</span>
    </span>
  </button>
</template>

<style scoped>
.work { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: 2px 0; font-size: 13px; text-align: left; }
.line { display: inline-flex; align-items: center; gap: 6px; }
.strip { color: var(--ui-text-dimmed); }
.work:hover .strip, .work:hover .text-muted { color: var(--ui-text-toned); }
.chev { width: 14px; height: 14px; color: var(--ui-text-dimmed); transition: transform .15s var(--ease-out); }
.chev.open { transform: rotate(90deg); }
</style>
