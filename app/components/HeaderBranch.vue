<script setup lang="ts">
// The branch at the header's right (plans/W57-branch-dropdown.md, W57.D1 as the user settled
// it): its name, opening the same list as the Git view's head. Reference: it says what is
// checked out and moves nothing by itself. Shown for a repository only.
import GitBranches from '~/components/session/side/GitBranches.vue'
import type { Session } from '~/composables/useSession'
import { headName } from '~/utils/omp/git'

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
watch([() => props.session.settled.value, () => props.session.caps.value.git, () => props.session.handle.value], read, { immediate: true })
useEventListener(window, 'focus', read)
const name = computed(() => (status.value?.repo ? headName(status.value) : undefined))
</script>

<template>
  <UPopover
    v-if="name"
    v-model:open="open"
    :content="{ align: 'end', sideOffset: 6, onCloseAutoFocus: closeFocus }"
  >
    <button
      type="button"
      class="branch"
      :class="{ open }"
      :title="`${name}: the branches`"
    >
      <UIcon
        name="i-lucide-git-branch"
        class="size-3.5 shrink-0"
      />
      <span class="truncate">{{ name }}</span>
    </button>
    <template #content>
      <GitBranches
        :repo="repo"
        @done="chose = true; open = false"
      />
    </template>
  </UPopover>
</template>

<style scoped>
.branch { display: flex; flex-shrink: 0; max-width: 160px; align-items: center; gap: 5px; padding: 2px 6px; border-radius: 6px; font-size: 13px; white-space: nowrap; color: var(--ui-text-dimmed); }
.branch:hover, .branch.open { background: var(--ui-bg-elevated); color: var(--ui-text-highlighted); }
</style>
