<script setup lang="ts">
import { useDocumentVisibility } from '@vueuse/core'
import type { ActOptions, Repo } from '~/composables/useRepo'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { finishPull, readFinish, sameFinish } from '~/utils/omp/pull-finish'
import type { Finish, FinishAction, MergeMethod } from '~/utils/omp/pull-finish'
import type { PullTarget } from '~/utils/omp/pulls'
import type { Pull } from '~/utils/omp/repo'

const props = defineProps<{
  session: Session
  repo: Repo
  target: PullTarget
  pull: Pull
  active: boolean
  toolbar: HTMLElement | null
  act: (what: string, fn: () => Promise<unknown>, options?: ActOptions) => Promise<boolean>
}>()
const emit = defineEmits<{ dirty: [value: boolean], refresh: [] }>()
const { repo, target } = props
const state = shallowRef<Finish>()
const error = ref('')
const loading = ref(false)
const sending = ref(false)
const busy = computed(() => repo.busy.value || sending.value)
const visibility = useDocumentVisibility()
const visible = computed(() => props.active && visibility.value === 'visible')
const message = ref('')
watch([visible, () => props.pull], async ([show, pull], _, cleanup) => {
  if (!show) return
  let stale = false
  cleanup(() => (stale = true))
  loading.value = true
  try {
    const result = await readFinish(repo.run, target, pull)
    if (stale) return
    if (state.value && !sameFinish(state.value, result)) message.value = ''
    state.value = result
    error.value = ''
  }
  catch (e) {
    if (!stale) error.value = errorText(e)
  }
  finally {
    if (!stale) loading.value = false
  }
}, { immediate: true })
const ready = computed(() => !!state.value && !loading.value && !error.value && !busy.value)
const pending = computed(() => state.value && (state.value.pending || state.value.status === 'PENDING' || state.value.status === 'EXPECTED'))
watch(() => visible.value && pending.value, (on, _, cleanup) => {
  if (!on) return
  const timer = setInterval(() => {
    if (ready.value) emit('refresh')
  }, 30_000)
  cleanup(() => clearInterval(timer))
})

const labels = { merge: 'Merge now', auto: 'Enable auto-merge', queue: 'Join merge queue', cancel: 'Cancel auto-merge', leave: 'Leave queue', update: 'Update branch' }
const live = { merge: 'Merging', auto: 'Enabling auto-merge on', queue: 'Queuing', cancel: 'Cancelling auto-merge on', leave: 'Removing from queue:', update: 'Updating' }
const methods = { MERGE: 'Merge commit', SQUASH: 'Squash into one commit', REBASE: 'Rebase' }
const draft = shallowRef<{ action: FinishAction, snapshot: Finish }>()
const method = ref<MergeMethod>()
const title = ref('')
const body = ref('')
const panel = useTemplateRef<HTMLElement>('panel')
const options = computed(() => {
  const d = draft.value
  if (!d) return []
  const list = d.action === 'update' ? d.snapshot.updates : (d.action === 'merge' || (d.action === 'auto' && !d.snapshot.queue)) ? d.snapshot.methods : []
  return list.map(value => ({ value, label: methods[value] }))
})
const commit = computed(() => options.value.length && draft.value?.action !== 'update' && method.value !== 'REBASE')
const stale = computed(() => {
  const d = draft.value, f = state.value
  if (!d || !f) return true
  if (!sameFinish(d.snapshot, f)) return true
  if (d.action === 'update') return method.value ? !f.updates.includes(method.value) : !f.updates.length
  return d.action !== f.primary || (!!method.value && !f.methods.includes(method.value))
})
const canSubmit = computed(() => ready.value && !stale.value && (!options.value.length || !!method.value) && (!commit.value || !!title.value.trim()))
const reapply = computed(() => {
  const action = draft.value?.action, f = state.value
  if (!action || !f) return undefined
  if (action === 'update' && f.updates.length) return action
  if (action === f.primary) return action
  if (!f.queue && (action === 'auto' || action === 'merge') && (f.primary === 'auto' || f.primary === 'merge')) return f.primary
  return undefined
})
watch(draft, d => emit('dirty', !!d && (d.action === 'merge' || (d.action === 'auto' && !d.snapshot.queue))))
function begin(action: FinishAction, keepText = false) {
  const snapshot = state.value
  if (!snapshot || !ready.value) return
  message.value = ''
  draft.value = { action, snapshot }
  if (!keepText) {
    title.value = `${props.pull.title} (#${props.pull.number})`
    body.value = ''
  }
  if (!keepText || !options.value.some(o => o.value === method.value)) {
    method.value = action === 'update' && options.value[0]?.value === 'REBASE' ? undefined : options.value[0]?.value
  }
  void nextTick(() => panel.value?.scrollIntoView({ block: 'center' }))
}
async function submit() {
  const d = draft.value
  if (!d || !canSubmit.value) return
  sending.value = true
  const n = `#${d.snapshot.p.number}`
  try {
    const ok = await props.act(`${labels[d.action].toLowerCase()} · ${n}`, async () => {
      message.value = await finishPull(repo.run, target, d.snapshot, d.action, method.value, title.value, body.value)
    }, { live: `${live[d.action]} ${n}` })
    if (ok) draft.value = undefined
  }
  finally {
    sending.value = false
  }
}
const summary = computed(() => {
  const f = state.value
  if (!f) return 'Unknown'
  const issues = [f.failed && `${f.failed} failed`, f.pending && `${f.pending} pending`, f.unresolved && `${f.unresolved} unresolved`].filter(Boolean)
  if (issues.length) return issues.join(' · ')
  if (!f.checks.length) return 'None reported'
  return `${f.checks.length} · ${f.status?.toLowerCase() ?? 'unknown'}`
})
const colors = { pass: 'text-success', fail: 'text-error', skip: 'text-dimmed', pending: 'text-warning' }
const review = computed(() => state.value?.p.reviewDecision?.toLowerCase().replaceAll('_', ' '))
</script>

<template>
  <Teleport
    v-if="toolbar && state"
    :to="toolbar"
  >
    <UButton
      v-if="state.primary"
      :label="`${labels[state.primary]}…`"
      icon="i-lucide-git-merge"
      size="xs"
      :disabled="!ready || !!draft"
      @click="begin(state.primary)"
    />
    <UButton
      v-if="state.updates.length"
      label="Update branch…"
      size="xs"
      color="neutral"
      variant="outline"
      :disabled="!ready || !!draft"
      @click="begin('update')"
    />
  </Teleport>
  <p
    v-if="error"
    role="alert"
    class="side-note wrap-anywhere text-error"
  >
    Checks and merge permissions unknown. {{ error }}
    <UButton
      label="Refresh"
      size="xs"
      variant="link"
      :disabled="loading || busy"
      @click="emit('refresh')"
    />
  </p>
  <p
    v-else-if="!state"
    class="side-note"
  >
    Reading checks and merge rules…
  </p>
  <p
    v-else-if="!state.closed && state.reason"
    class="side-note wrap-anywhere"
    :class="{ 'text-warning': state.conflict || state.failed }"
  >
    {{ state.reason }}
  </p>
  <p
    v-if="message"
    class="side-note"
    role="status"
  >
    {{ message }}
  </p>
  <form
    v-if="draft"
    ref="panel"
    class="tab-card flex flex-col gap-2 wrap-anywhere text-xs"
    @submit.prevent="submit"
  >
    <strong>{{ labels[draft.action] }} · @{{ draft.snapshot.viewer }}</strong>
    <p>{{ target.host }}/{{ target.slug }}#{{ draft.snapshot.p.number }}</p>
    <p>
      {{ draft.snapshot.p.headRepository?.nameWithOwner }}:{{ draft.snapshot.p.headRefName }}
      <code>{{ draft.snapshot.p.headRefOid }}</code>
      {{ draft.action === 'update' ? '←' : '→' }} {{ draft.snapshot.p.baseRefName }}
      <code>{{ draft.snapshot.p.baseRefOid.slice(0, 12) }}</code>
    </p>
    <URadioGroup
      v-if="options.length"
      v-model="method"
      :items="options"
      :legend="draft.action === 'update' ? 'Update on GitHub by' : 'Merge method'"
      size="sm"
      :disabled="busy"
    />
    <p v-if="draft.action === 'update'">
      Updates the head branch on GitHub, not this checkout.
      <span
        v-if="method === 'REBASE'"
        class="text-warning"
      >Rebase rewrites its commits. Other checkouts may diverge.</span>
    </p>
    <template v-else-if="draft.action !== 'leave' && draft.action !== 'cancel'">
      <p v-if="draft.action === 'auto'">
        GitHub will {{ draft.snapshot.queue ? 'queue' : 'merge' }} this request when requirements are met.
      </p>
      <p v-if="draft.snapshot.queue">
        The queue controls the merge method ({{ draft.snapshot.p.mergeQueue?.configuration?.mergeMethod?.toLowerCase() ?? 'repository setting' }}). Joining does not mean merged.
      </p>
      <template v-if="commit">
        <UInput
          v-model="title"
          aria-label="Commit title"
          size="sm"
          :disabled="busy"
          required
        />
        <UTextarea
          v-model="body"
          aria-label="Commit body"
          placeholder="Commit body (optional)"
          size="sm"
          :rows="3"
          :maxrows="12"
          autoresize
          :disabled="busy"
        />
      </template>
      <p
        v-if="state?.failed"
        class="text-warning"
      >
        Failed checks: {{ state.failed }}. Review the details before continuing.
      </p>
      <p class="text-muted">
        {{ draft.snapshot.deleteOnMerge ? 'GitHub is set to delete eligible head branches after merge.' : 'No branch deletion requested.' }} Local branches stay.
      </p>
    </template>
    <p
      v-if="stale"
      class="text-warning"
    >
      The revision or merge options changed. Review the new head and base before continuing.
      <UButton
        v-if="reapply"
        :label="`Use current revision · ${labels[reapply]}`"
        size="xs"
        variant="link"
        :disabled="!ready"
        @click="begin(reapply, true)"
      />
    </p>
    <div class="flex flex-wrap justify-end gap-1">
      <UButton
        label="Cancel"
        size="xs"
        variant="ghost"
        color="neutral"
        :disabled="busy"
        @click="draft = undefined"
      />
      <UButton
        type="submit"
        :label="labels[draft.action]"
        size="xs"
        :disabled="!canSubmit"
        :loading="sending"
      />
    </div>
  </form>
  <GitPullCheckout
    v-if="state"
    :repo="repo"
    :session="session"
    :target="target"
    :state="state"
    :active="active"
    :toolbar="toolbar"
    :ready="ready && !draft"
    :act="act"
    @refresh="emit('refresh')"
  />
  <SideSection
    v-if="state"
    title="Checks"
    :summary="error ? 'Unknown' : summary"
  >
    <div class="tab-card flex flex-col gap-1.5 wrap-anywhere text-xs">
      <p
        v-if="error"
        class="text-warning"
      >
        Last known results · refresh before relying on them.
      </p>
      <p>
        {{ state.p.baseRefName }} · {{ state.incomplete ? 'branch rules unknown' : state.protected ? 'protected' : 'no branch rules reported' }} · {{ state.p.mergeStateStatus.toLowerCase().replaceAll('_', ' ') }}
      </p>
      <p
        v-if="state.ruleNames.length"
        class="text-muted"
      >
        {{ state.ruleNames.join(' · ').toLowerCase().replaceAll('_', ' ') }}
      </p>
      <p>
        Reviews: {{ review || 'no decision' }}<span v-if="state.approvals"> · approvals required: {{ state.approvals }}</span><span v-if="state.owners"> · code owner review required</span>
      </p>
      <p>{{ state.unresolved }} unresolved conversations{{ state.resolve ? ' · resolution required' : '' }}</p>
      <p v-if="!state.closed && state.p.mergeStateStatus === 'BEHIND' && !state.updates.length">
        GitHub does not allow this account to update the branch now.
      </p>
      <p
        v-if="!state.checks.length"
        class="text-muted"
      >
        No checks reported for {{ state.p.headRefOid.slice(0, 12) }}.
      </p>
      <div
        v-for="(check, i) in state.checks"
        :key="i"
        class="flex items-baseline gap-2"
      >
        <span :class="colors[check.state]">{{ check.state }}</span>
        <span class="min-w-0 grow">{{ check.name }}<span
          v-if="check.required"
          class="text-muted"
        > · required</span></span>
        <a
          v-if="check.url"
          :href="check.url"
          :aria-label="`Details for ${check.name}`"
          class="text-primary hover:underline"
        >Details</a>
      </div>
      <UButton
        label="Refresh checks"
        icon="i-lucide-refresh-cw"
        size="xs"
        color="neutral"
        variant="ghost"
        class="self-start"
        :disabled="loading || busy"
        @click="emit('refresh')"
      />
    </div>
  </SideSection>
</template>
