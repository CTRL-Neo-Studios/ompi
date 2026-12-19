<script setup lang="ts">
// A project folder's name, the same wherever one is named: its whole path and words on hover, and
// one menu (plans/W66-multi-folder.md §3.1).
import type { Session } from '~/composables/useSession'
import { vMenu } from '~/utils/menus'
import { sameFolder } from '~/utils/paths'

const props = defineProps<{ session: Session, path: string }>()
const f = useFolders(props.session)
const at = computed(() => f.paths.value.findIndex(p => sameFolder(p) === sameFolder(props.path)))
const title = computed(() => [
  props.path,
  at.value === 0 && f.several.value ? 'Main folder' : '',
  f.folders.value[at.value]?.tags.join(', '),
].filter(Boolean).join('\n'))
</script>

<template>
  <span
    v-menu="() => f.menuOf(path)"
    class="inline-flex min-w-0 items-center gap-1.5"
    :title="title"
  >
    <UIcon
      :name="at === 0 ? 'i-lucide-folder-open' : 'i-lucide-folder'"
      class="size-3.5 shrink-0 text-dimmed"
    />
    <span class="truncate">{{ f.nameOf(path) }}</span>
  </span>
</template>
