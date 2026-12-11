<script setup lang="ts">
// One memory in the Memory view: its text in a few lines, opening to all of it, when and by whom
// it was kept, and Edit and Forget. omp's summaries can be retired, not edited.
import type { MemoryRow } from '~/utils/omp/types'
import { turnText } from '~/utils/omp/memory'
import { copyItem, vMenu } from '~/utils/menus'

const props = defineProps<{ row: MemoryRow, open: boolean, editing?: { text: string }, busy: boolean, source: string, when: string }>()
const emit = defineEmits<{ toggle: [], edit: [], cancel: [], save: [text: string], forget: [] }>()
const draft = ref('')
watch(() => props.editing, e => e && (draft.value = e.text), { immediate: true })
const summary = computed(() => props.row.store === 'episodic')
const text = computed(() => turnText(props.row.content))
</script>

<template>
  <div
    v-menu="() => [[...summary || busy ? [] : [{ label: 'Edit', onSelect: () => { if (!open) emit('toggle'); emit('edit') } }], ...busy ? [] : [{ label: summary ? 'Retire' : 'Forget', color: 'error' as const, onSelect: () => emit('forget') }]], [copyItem('Copy text', text)]]"
    class="mem"
  >
    <button
      type="button"
      class="text-start"
      :aria-expanded="open"
      @click="emit('toggle')"
    >
      <span
        class="whitespace-pre-line"
        :class="{ 'line-clamp-3': !open }"
      >{{ text }}</span>
    </button>
    <small class="side-note">{{ when }}<template v-if="source"> · {{ source }}</template></small>
    <template v-if="open">
      <div
        v-if="editing"
        class="flex flex-col gap-2 pt-1"
      >
        <UTextarea
          v-model="draft"
          autoresize
          autofocus
          :rows="2"
          aria-label="The memory's text"
          @keydown.meta.enter="draft.trim() && emit('save', draft)"
          @keydown.esc="emit('cancel')"
        />
        <div class="flex justify-end gap-2">
          <UButton
            label="Cancel"
            size="xs"
            variant="ghost"
            @click="emit('cancel')"
          />
          <UButton
            label="Save"
            size="xs"
            :loading="busy"
            :disabled="!draft.trim()"
            @click="emit('save', draft)"
          />
        </div>
      </div>
      <div
        v-else
        class="-ms-2 flex gap-1"
      >
        <UButton
          v-if="!summary"
          label="Edit"
          size="xs"
          variant="ghost"
          :disabled="busy"
          @click="emit('edit')"
        />
        <UButton
          :label="summary ? 'Retire' : 'Forget'"
          size="xs"
          variant="ghost"
          color="error"
          :disabled="busy"
          @click="emit('forget')"
        />
      </div>
    </template>
  </div>
</template>

<style scoped>
.mem { display: flex; flex-direction: column; gap: 2px; padding: 6px 0; font-size: 13px; }
.mem + .mem { border-top: 1px solid var(--ui-border-muted); }
</style>
