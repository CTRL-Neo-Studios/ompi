<script setup lang="ts">
// Files the agent changed on the current branch, newest first. Clicking one reveals the
// message that made its latest change.
import type { Session } from '~/composables/useSession'
import type { ChangeKind } from '~/utils/omp/insights'

const props = defineProps<{ session: Session }>()
const emit = defineEmits<{ reveal: [entryId: string] }>()

const KIND: Record<ChangeKind, { letter: string, color: string, label: string }> = {
  modified: { letter: 'M', color: 'text-warning', label: 'Modified' },
  created: { letter: 'A', color: 'text-success', label: 'Created' },
  deleted: { letter: 'D', color: 'text-error', label: 'Deleted' },
  moved: { letter: 'R', color: 'text-info', label: 'Moved' },
}

const roots = computed(() => [props.session.target.cwd, ...(props.session.target.extraDirs ?? [])])
function short(p: string): string {
  const root = roots.value.find(r => p.startsWith(`${r}/`))
  return root ? p.slice(root.length + 1) : p
}
const files = computed(() => props.session.changes.value)
const totals = computed(() => files.value.reduce((t, f) => ({ adds: t.adds + f.adds, dels: t.dels + f.dels }), { adds: 0, dels: 0 }))
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto py-1">
    <p
      v-if="files.length"
      class="px-3 pb-1 text-xs text-muted"
    >
      {{ files.length }} file{{ files.length > 1 ? 's' : '' }} ·
      <span class="text-success">+{{ totals.adds }}</span>
      <span class="text-error"> −{{ totals.dels }}</span>
    </p>
    <button
      v-for="f in files"
      :key="f.path"
      type="button"
      class="flex h-7 w-full items-center gap-2 px-3 text-left text-xs hover:bg-elevated"
      :title="`${KIND[f.kind].label}: ${f.path}${f.from ? ` (from ${f.from})` : ''}`"
      @click="emit('reveal', f.entryId)"
    >
      <span
        class="w-3 shrink-0 font-mono font-medium"
        :class="KIND[f.kind].color"
      >{{ KIND[f.kind].letter }}</span>
      <span
        class="min-w-0 flex-1 truncate"
        :class="{ 'line-through text-dimmed': f.kind === 'deleted' }"
      >{{ short(f.path) }}</span>
      <span class="shrink-0 font-mono tabular-nums">
        <span
          v-if="f.adds"
          class="text-success"
        >+{{ f.adds }}</span>
        <span
          v-if="f.dels"
          class="ms-1 text-error"
        >−{{ f.dels }}</span>
      </span>
    </button>
    <p
      v-if="!files.length"
      class="px-3 py-6 text-center text-sm text-muted"
    >
      No files changed on this branch.
    </p>
  </div>
</template>
