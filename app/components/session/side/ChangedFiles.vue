<script setup lang="ts">
// Files the agent changed on the current branch, newest first, in the Git view, folded until
// asked for. Clicking one reveals the message that made its latest change; its menu also picks it
// in the Git view, or throws its changes away (plans/W10-git.md §3.3).
import ConfirmModal from '~/components/ConfirmModal.vue'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { discardQuestion } from '~/utils/omp/git'
import type { ChangeKind, ChangedFile } from '~/utils/omp/insights'
import { inside, sameFolder } from '~/utils/paths'

const props = defineProps<{ session: Session }>()
const emit = defineEmits<{ reveal: [entryId: string] }>()
const overlay = useOverlay()
const toast = useToast()

const KIND: Record<ChangeKind, { letter: string, color: string, label: string }> = {
  modified: { letter: 'M', color: 'text-warning', label: 'Modified' },
  created: { letter: 'A', color: 'text-success', label: 'Created' },
  deleted: { letter: 'D', color: 'text-error', label: 'Deleted' },
  moved: { letter: 'R', color: 'text-info', label: 'Moved' },
}

const files = computed(() => props.session.changes.value)
// Each file under the folder that holds it, the main folder first; one folder lists them as
// before (plans/W66-multi-folder.md §3.4).
const F = useFolders(props.session)
const groups = computed(() => {
  const by = new Map<string, { root?: string, rows: { f: ChangedFile, rest: string }[] }>()
  for (const f of files.value) {
    const p = F.place(f.path)
    const key = p.root ? sameFolder(p.root) : ''
    const g = by.get(key) ?? by.set(key, { root: p.root, rows: [] }).get(key)!
    g.rows.push({ f, rest: p.rest || f.path })
  }
  const at = (root?: string) => (root ? F.paths.value.findIndex(x => sameFolder(x) === sameFolder(root)) : Infinity)
  return [...by.values()].sort((a, b) => at(a.root) - at(b.root))
})
const folded = ref(new Set<string>())
function fold(key: string): void {
  const next = new Set(folded.value)
  if (!next.delete(key)) next.add(key)
  folded.value = next
}
const totals = computed(() => files.value.reduce((t, f) => ({ adds: t.adds + f.adds, dels: t.dels + f.dels }), { adds: 0, dels: 0 }))
/** Throw away what git has as this file's unstaged change: omp's edits, and any made since. */
async function discard(f: ChangedFile): Promise<void> {
  try {
    await gitToFile(props.session, f.path)
    const s = await props.session.gitStatus()
    const rel = s.repo ? inside(s.root, f.path) : undefined
    const file = s.repo && rel ? s.unstaged.find(u => sameFolder(u.path) === sameFolder(rel)) : undefined
    if (!file) {
      toast.add({ title: 'Nothing to throw away', description: s.repo ? 'git has no unstaged change to this file: it is staged, committed, or as it was.' : 'This folder isn\'t in a git repository.' })
      return
    }
    if (await overlay.create(ConfirmModal, { destroyOnClose: true }).open(discardQuestion(file)).result) await props.session.gitDiscard([file.path])
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t throw the changes away', description: errorText(e), color: 'error' })
  }
}
const menuOf = (f: ChangedFile): MenuItems => [
  [{ label: 'Show the change', icon: 'i-lucide-message-square', onSelect: () => emit('reveal', f.entryId) }],
  ...(props.session.caps.value.git
    ? [[
        { label: 'Show in Git', icon: 'i-lucide-git-compare', onSelect: () => void showFileInGit(props.session, f.path).catch((e: unknown) => toast.add({ title: 'Couldn\'t show that repository', description: errorText(e), color: 'error' })) },
        { label: 'Show history', icon: 'i-lucide-history', onSelect: () => openGit(`history:${f.path}`) },
        { label: 'Throw away this file\'s changes…', icon: 'i-lucide-undo-2', color: 'error' as const, onSelect: () => void discard(f) },
      ]]
    : []),
  [...(f.kind === 'deleted' ? [] : [revealItem(f.path)]), copyItem('Copy path', f.path)],
]
</script>

<template>
  <div class="flex flex-col">
    <template
      v-for="g in groups"
      :key="g.root ?? ''"
    >
      <button
        v-if="groups.length > 1"
        type="button"
        class="-mx-2 mt-1 flex items-center gap-1.5 rounded-md px-2 py-0.5 text-left text-xs text-muted first:mt-0 hover:text-highlighted"
        :aria-expanded="!folded.has(g.root ?? '')"
        @click="fold(g.root ?? '')"
      >
        <UIcon
          name="i-lucide-chevron-right"
          class="size-3 shrink-0 transition-transform"
          :class="{ 'rotate-90': !folded.has(g.root ?? '') }"
        />
        <FolderName
          v-if="g.root"
          :session="session"
          :path="g.root"
        />
        <span v-else>Elsewhere</span>
        <span class="num text-dimmed">{{ g.rows.length }}</span>
      </button>
      <template v-if="!folded.has(g.root ?? '')">
        <button
          v-for="{ f, rest } in g.rows"
          :key="f.path"
          v-menu="() => menuOf(f)"
          type="button"
          class="-mx-2 flex items-center gap-2 rounded-md px-2 py-0.5 text-left text-[13px] text-default hover:bg-elevated"
          :class="{ 'ps-6': groups.length > 1 }"
          :title="`${KIND[f.kind].label}: ${f.path}${f.from ? ` (from ${f.from})` : ''}. Show the message that changed it.`"
          @click="emit('reveal', f.entryId)"
        >
          <span
            class="min-w-0 flex-1 truncate"
            :class="{ 'line-through text-dimmed': f.kind === 'deleted' }"
          >{{ rest }}</span>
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
      </template>
    </template>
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
