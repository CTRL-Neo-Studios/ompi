<script setup lang="ts">
import type { Session } from '~/composables/useSession'
import { baseName } from '~/utils/paths'

const props = defineProps<{ session: Session, active: boolean }>()
const { repo } = sessionRepo(props.session)
const { stops, showing, folder, probe, open, error } = repo.conflicts
const notices = computed(() => [...stops.values()])
function refresh() {
  if (props.active && !repo.busy.value) void probe()
}
watch([() => props.active, props.session.settled, props.session.caps, folder, props.session.lastGit], refresh, { immediate: true })
useEventListener(window, 'focus', refresh)
watch([() => props.active, folder], () => {
  showing.value = undefined
})
</script>

<template>
  <UAlert
    v-for="{ list, folder: at, stash } in notices"
    :key="at"
    color="warning"
    variant="subtle"
    icon="i-lucide-git-merge"
    :title="`${baseName(list.root)} · ${stash ? 'Restoring stashed changes' : list.operation === 'unmerged-index' ? 'Unmerged files' : `Git paused: ${list.operation}`}`"
    :description="list.files.length ? `${list.files.length} ${list.files.length === 1 ? 'file needs' : 'files need'} a decision.` : 'Review the staged changes before continuing.'"
    :actions="[{ label: list.files.length ? 'Resolve conflicts' : `Review ${list.operation}`, disabled: repo.busy.value, onClick: () => open(undefined, at) }]"
  />
  <UAlert
    v-if="error"
    color="error"
    :description="error"
    close
    @update:open="error = ''"
  />
  <LazyGitConflicts
    v-if="showing || notices.length || [...session.gitDrafts].some(k => k.startsWith('/merge/'))"
    :repo="repo"
  />
</template>
