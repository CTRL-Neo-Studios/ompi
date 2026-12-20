<script setup lang="ts">
import type { Session } from '~/composables/useSession'
import type { GitLocation, PullTarget } from '~/utils/omp/pulls'
import type { IssueState, PullState } from '~/utils/omp/repo'
import type { DiffWhere } from '~/composables/useUi'

const props = defineProps<{ session: Session, name: string, location: GitLocation, active: boolean }>()
const emit = defineEmits<{
  look: [look: { title: string, state?: PullState | IssueState }]
  needs: [on: boolean]
  created: [number: number, target: PullTarget, missing?: string[][]]
  recovered: []
}>()
const { arg, target } = props.location
const repo = useBoundRepo(props.session, props.location, props.name)
const kind = props.name.split('/')[1]
const where = arg.slice(0, arg.indexOf('/')) as DiffWhere
const dirty = ref(false)
watchEffect(() => {
  if (dirty.value || props.location.missing?.length) props.session.gitDrafts.add(props.name)
  else props.session.gitDrafts.delete(props.name)
})
</script>

<template>
  <UAlert
    v-if="session.gitFailures.has(name)"
    color="error"
    variant="subtle"
    class="shrink-0"
    :description="session.gitFailures.get(name)"
    close
    @update:open="session.gitFailures.delete(name)"
  />
  <GitPullNew
    v-if="kind === 'pull' && arg === 'new'"
    :session="session"
    :repo="repo"
    :target="target!"
    :active="active"
    @dirty="dirty = $event"
    @created="(n, to, missing) => emit('created', n, to, missing)"
  />
  <GitPull
    v-else-if="kind === 'pull'"
    :session="session"
    :repo="repo"
    :target="target!"
    :number="Number(arg)"
    :active="active"
    :missing="location.missing"
    @dirty="dirty = $event"
    @look="emit('look', $event)"
    @needs="emit('needs', $event)"
    @recovered="emit('recovered')"
  />
  <GitCommit
    v-else-if="kind === 'commit'"
    :session="session"
    :repo="repo"
    :target="target"
    :sha="arg"
    :active="active"
    @look="emit('look', $event)"
  />
  <GitIssue
    v-else-if="kind === 'issue'"
    :repo="repo"
    :target="target!"
    :number="Number(arg)"
    :active="active"
    @look="emit('look', $event)"
    @needs="emit('needs', $event)"
  />
  <GitDiffTab
    v-else
    :session="session"
    :bound="repo"
    :where="where"
    :path="arg.slice(arg.indexOf('/') + 1)"
    :active="active"
  />
</template>
