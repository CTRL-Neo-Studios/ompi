<script setup lang="ts">
// The project's folders in the Session view, each with its state: the main mark, its words, and
// for a repository its branch, its changed files and how far it is from its upstream; "not found"
// for a missing one (plans/W66-multi-folder.md §3.6). Read when shown and when the window comes
// back to the front, never while folded.
import type { Session } from '~/composables/useSession'

const props = defineProps<{ session: Session }>()
const F = useFolders(props.session)
const toast = useToast()
const read = () => void F.read()
onMounted(read)
useEventListener(window, 'focus', read)
const rows = computed(() => F.states.value ?? F.folders.value.map((f, i) => ({ path: f.path, name: F.names.value[i]!, main: i === 0, tags: f.tags, missing: false, repo: undefined })))
const showInGit = (path: string) => F.showInGit(path).catch((e: unknown) => toast.add({ title: 'Couldn\'t show that repository', description: String(e), color: 'error' }))
</script>

<template>
  <div
    v-for="s in rows"
    :key="s.path"
    class="py-0.5 text-[13px]"
  >
    <div class="flex min-w-0 items-center gap-2">
      <FolderName
        :session="session"
        :path="s.path"
        class="text-default"
      />
      <span
        v-if="s.main && F.several.value"
        class="shrink-0 text-xs text-dimmed"
      >Main</span>
      <span
        v-if="s.missing"
        class="ms-auto shrink-0 text-xs text-warning"
      >not found</span>
      <button
        v-else-if="s.repo"
        type="button"
        class="ms-auto flex min-w-0 items-center gap-1 text-xs text-dimmed hover:text-highlighted"
        :title="`Show ${s.repo.root} in Git`"
        @click="showInGit(s.path)"
      >
        <UIcon
          name="i-lucide-git-branch"
          class="size-3 shrink-0"
        />
        <span class="truncate">{{ s.repo.branch ?? 'detached' }}</span>
        <span
          v-if="s.repo.files.length"
          class="shrink-0"
        >· {{ s.repo.files.length }} changed</span>
        <span
          v-if="s.repo.ahead || s.repo.behind"
          class="num shrink-0"
        >· {{ [s.repo.ahead && `↑${s.repo.ahead}`, s.repo.behind && `↓${s.repo.behind}`].filter(Boolean).join(' ') }}</span>
      </button>
    </div>
    <p
      v-if="s.tags.length"
      class="truncate ps-5 text-xs text-dimmed"
      :title="s.tags.join(', ')"
    >
      {{ s.tags.join(', ') }}
    </p>
  </div>
</template>
