<script setup lang="ts">
// The Git view can target a different repository than the session's working folder.
import GitBranches from '~/components/session/side/GitBranches.vue'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { headName } from '~/utils/omp/git'
import { sameFolder } from '~/utils/paths'

const props = defineProps<{ session: Session }>()
const { repo, status, readers } = sessionRepo(props.session)
const open = ref(false)
// A choice can put the focus somewhere (Commit…'s summary): the closing list leaves it there.
let chose = false
function closeFocus(e: Event): void {
  if (chose) e.preventDefault()
  chose = false
}
// While the Git view is open it reads the repository; otherwise this does, when it may have moved.
function read(): void {
  if (readers.size || !props.session.caps.value.git || props.session.handle.value === undefined) return
  void repo.refresh().catch(() => {})
}
watch([props.session.settled, () => props.session.caps.value.git, props.session.handle, props.session.gitFolder], read, { immediate: true })
useEventListener(window, 'focus', read)
const root = repo.root
const name = computed(() => (status.value?.repo ? headName(status.value) : undefined))

// The project's other repositories, to switch to without the Git view (plans/W66 §3.5).
const F = useFolders(props.session)
const toast = useToast()
watch(open, o => void (o && F.several.value && F.read()))
const repos = computed(() => (F.several.value ? F.repos.value : []))
const isShown = (path: string) => sameFolder(path) === sameFolder(props.session.gitFolder.value ?? props.session.target.cwd)
async function choose(path: string): Promise<void> {
  try {
    await props.session.setGitFolder(sameFolder(path) === sameFolder(props.session.target.cwd) ? undefined : path)
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t show that repository', description: errorText(e), color: 'error' })
  }
}
</script>

<template>
  <UPopover
    v-if="root && name"
    v-model:open="open"
    :content="{ align: 'end', sideOffset: 6, onCloseAutoFocus: closeFocus }"
  >
    <button
      type="button"
      class="branch"
      :class="{ open }"
      :aria-label="`Branches and actions for ${root}, currently ${name}`"
      :title="`${root} · ${name}`"
    >
      <span class="truncate">{{ F.nameOf(root) }}</span>
      <span class="flex min-w-0 items-center gap-1">
        <UIcon
          name="i-lucide-git-branch"
          class="size-3.5 shrink-0 text-dimmed"
        />
        <span class="truncate font-medium text-default">{{ name }}</span>
      </span>
    </button>
    <template #content>
      <div
        v-if="repos.length > 1"
        class="flex flex-col gap-0.5 border-b border-default p-2 pb-1.5"
        role="radiogroup"
        aria-label="Repositories"
      >
        <button
          v-for="s in repos"
          :key="s.path"
          type="button"
          role="radio"
          class="repo"
          :aria-checked="isShown(s.path)"
          :title="s.repo!.root"
          @click="choose(s.path)"
        >
          <UIcon
            :name="isShown(s.path) ? 'i-lucide-check' : 'i-lucide-folder-git-2'"
            class="size-3.5 shrink-0"
            :class="isShown(s.path) ? 'text-primary' : 'text-dimmed'"
          />
          <span class="truncate text-default">{{ s.name }}</span>
          <span class="truncate text-dimmed">{{ s.repo!.branch ?? 'detached' }}</span>
          <span
            v-if="s.repo!.files.length"
            class="ms-auto shrink-0 text-xs text-dimmed"
          >{{ s.repo!.files.length }} changed</span>
        </button>
      </div>
      <GitBranches
        :repo="repo"
        @done="chose = true; open = false"
      />
    </template>
  </UPopover>
</template>

<style scoped>
.branch { display: grid; grid-template-columns: repeat(2, minmax(0, max-content)); flex-shrink: 0; max-width: clamp(7.5rem, 32cqi, 17rem); align-items: center; gap: 5px; padding: 2px 6px; border-radius: 6px; font-size: 13px; white-space: nowrap; color: var(--ui-text-muted); }
.branch:hover, .branch.open { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
.repo { display: flex; min-width: 0; align-items: center; gap: 8px; padding: 4px 6px; border-radius: 6px; font-size: 13px; text-align: start; }
.repo:hover, .repo:focus-visible { background: var(--ui-bg-elevated); }
@container (width < 34rem) {
  .branch { grid-template-columns: minmax(0, max-content); justify-items: start; gap: 0; max-width: 21cqi; font-size: 12px; line-height: 15px; }
  .branch > span { max-width: 100%; }
}
</style>
