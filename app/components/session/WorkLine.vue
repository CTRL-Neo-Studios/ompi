<script setup lang="ts">
// An earlier part of a run that is still going (plans/W32-work-rows.md §3.3): its thought on
// one line, and at the line's end what it led to, as the icons of its calls and the lines they
// changed. A click opens the part: its steps, whole. `full` shows every line of the thought
// (the newest one, where only thoughts show).
import { copyItem, vMenu } from '~/utils/menus'
import { thoughtLine } from '~/utils/omp/work'

defineProps<{ thought: string, icons: string[], added: number, removed: number, full?: boolean }>()
const emit = defineEmits<{ open: [] }>()
</script>

<template>
  <button
    v-menu="() => [[{ label: 'Open', onSelect: () => emit('open') }], [copyItem('Copy thought', thought)]]"
    type="button"
    class="wrow thought-row"
    :class="full ? 'all' : 'one'"
    aria-expanded="false"
    @click="emit('open')"
  >
    <UIcon
      name="i-lucide-brain"
      class="ico"
    />
    <span class="sr-only">Thought: </span>
    <span class="s">{{ thoughtLine(thought) }}</span>
    <span
      v-if="icons.length"
      class="mini"
      aria-hidden="true"
    >
      <UIcon
        v-for="icon in icons"
        :key="icon"
        :name="icon"
      />
    </span>
    <span
      v-if="added"
      class="num shrink-0 text-success"
    >+{{ added }}</span>
    <span
      v-if="removed"
      class="num shrink-0 text-error"
    >−{{ removed }}</span>
  </button>
</template>
