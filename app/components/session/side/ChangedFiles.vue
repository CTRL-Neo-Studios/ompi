<script setup lang="ts">
// Files the agent changed on the current branch, newest first. Clicking one reveals the
// message that made its latest change.
import type { Session } from '~/composables/useSession'
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import type { ChangeKind, ChangedFile } from '~/utils/omp/insights'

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
const menuOf = (f: ChangedFile): MenuItems => [
  [{ label: 'Show the change', icon: 'i-lucide-message-square', onSelect: () => emit('reveal', f.entryId) }],
  [...(f.kind === 'deleted' ? [] : [revealItem(f.path)]), copyItem('Copy path', f.path)],
]
</script>

<template>
  <div class="flex flex-col">
    <button
      v-for="f in files"
      :key="f.path"
      v-menu="() => menuOf(f)"
      type="button"
      class="-mx-2 flex items-center gap-2 rounded-md px-2 py-0.5 text-left text-[13px] text-default hover:bg-elevated"
      :title="`${KIND[f.kind].label}: ${f.path}${f.from ? ` (from ${f.from})` : ''}. Show the message that changed it.`"
      @click="emit('reveal', f.entryId)"
    >
      <span
        class="min-w-0 flex-1 truncate"
        :class="{ 'line-through text-dimmed': f.kind === 'deleted' }"
      >{{ short(f.path) }}</span>
      <span
        v-if="f.kind !== 'modified'"
        class="shrink-0 text-xs"
        :class="KIND[f.kind].color"
      >{{ KIND[f.kind].label.toLowerCase() }}</span>
      <span class="num shrink-0 text-xs">
        <span class="text-success">+{{ f.adds }}</span>
        <span class="text-error"> −{{ f.dels }}</span>
      </span>
    </button>
    <p
      v-if="files.length > 1"
      class="side-note mt-1"
    >
      {{ files.length }} files · <span class="num">+{{ totals.adds }} −{{ totals.dels }}</span>
    </p>
    <div
      v-if="!files.length"
      class="flex items-center gap-2.5"
    >
      <UIcon
        name="i-mg-crosses"
        class="deco size-7 shrink-0 text-dimmed"
      />
      <p class="side-note">
        No files changed on this branch.
      </p>
    </div>
  </div>
</template>
