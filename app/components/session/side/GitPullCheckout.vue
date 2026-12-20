<script setup lang="ts">
import type { ActOptions, Repo } from '~/composables/useRepo'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { checkoutPlan, checkoutPull, deleteLocalHead, deleteRemoteHead, localHeads, mergeBaseLocally, pullRemotes, pushResolution, reviewResolution, sameFinish } from '~/utils/omp/pull-finish'
import type { Finish, PullCheckout } from '~/utils/omp/pull-finish'
import type { PullTarget } from '~/utils/omp/pulls'
import { sameFolder } from '~/utils/paths'

const props = defineProps<{
  session: Session
  repo: Repo
  target: PullTarget
  state: Finish
  active: boolean
  toolbar: HTMLElement | null
  ready: boolean
  act: (what: string, fn: () => Promise<unknown>, options?: ActOptions) => Promise<boolean>
}>()
const emit = defineEmits<{ refresh: [] }>()
const { repo, target } = props
const { workspaceId } = props.session.target
const tabs = useTabs()
const ws = useWorkspaces()
const toast = useToast()
const panel = useTemplateRef<HTMLElement>('panel')
const mode = ref<'checkout' | 'resolve' | 'push' | 'cleanup'>()
const snapshot = shallowRef<Finish>()
const local = shallowRef<{ plan: PullCheckout, result: 'checked out' | 'conflict' | 'merged' | 'pushed' }>()
const preview = shallowRef<{ sha: string, stat: string }>()
const error = ref('')
const notice = ref('')
const loading = ref(false)
const acting = ref(false)
const worktree = ref(false)
const choices = shallowRef<string[]>([])
const selected = ref('')
const existing = shallowRef<string[]>([])
const stale = computed(() => !snapshot.value || !sameFinish(snapshot.value, props.state))
const busy = computed(() => acting.value || loading.value || !props.ready)
const p = computed(() => props.state.p)
const plan = computed(() => checkoutPlan(target, props.state, worktree.value, existing.value))
const source = computed(() => `${target.host}/${p.value.headRepository?.nameWithOwner ?? '(deleted repository)'}:${p.value.headRefName}`)
const matching = computed(() => local.value?.plan.head === p.value.headRefOid && local.value.plan.base === p.value.baseRefOid)
const remoteReason = computed(() => {
  if (!p.value.headRepository || !p.value.headRef) return 'The head branch is unavailable or already deleted.'
  if (!props.state.exactHead) return 'The remote head moved or is archived. It will not be deleted.'
  return 'GitHub does not allow this account to delete this branch, or the branch is protected.'
})

async function begin(action: NonNullable<typeof mode.value>) {
  if (busy.value) return
  mode.value = action
  const f = props.state
  snapshot.value = f
  preview.value = undefined
  worktree.value = action === 'resolve'
  choices.value = []
  selected.value = error.value = notice.value = ''
  loading.value = true
  try {
    if (action === 'cleanup') choices.value = await localHeads(repo.run, target, f)
    else {
      const { base, head, push } = await pullRemotes(repo.run, target, f)
      if (action === 'push' && local.value) {
        preview.value = await reviewResolution(repo.run, local.value.plan)
        choices.value = push
      }
      else {
        choices.value = base.length || action === 'resolve' || !f.exactHead ? base : head
        existing.value = (await repo.run.git(['for-each-ref', '--format=%(refname:strip=2)', 'refs/heads'])).trimEnd().split('\n')
      }
    }
    if (choices.value.length === 1) selected.value = choices.value[0]!
  }
  catch (e) {
    error.value = errorText(e)
  }
  finally {
    loading.value = false
    if (props.active) void nextTick(() => panel.value?.scrollIntoView({ block: 'center' }))
  }
}

async function showChanges(cwd: string) {
  const existing = tabs.tabs.value.find(t => t.kind === 'session' && !t.target.gitFolder && sameFolder(t.target.cwd) === sameFolder(cwd))
  if (existing) tabs.activate(existing.id)
  else {
    const w = ws.byId(workspaceId)
    tabs.openSession({ cwd, workspaceId, model: w?.prefs.model })
  }
  await nextTick()
  openGit(local.value?.result === 'conflict' ? 'conflicts' : 'changes')
}

async function checkout() {
  if (busy.value || stale.value || !selected.value || !snapshot.value) return
  const f = snapshot.value, checkout = plan.value, remote = selected.value
  const resolve = mode.value === 'resolve'
  const what = resolve ? 'merge the base in a new worktree' : `check out #${f.p.number}`
  acting.value = true
  try {
    await props.act(what, async () => {
      await checkoutPull(repo.run, target, f, remote, checkout, resolve)
      local.value = { plan: checkout, result: 'checked out' }
      mode.value = undefined
      if (resolve) local.value = { plan: checkout, result: await mergeBaseLocally(repo.run, checkout) }
    }, { files: checkout.cwd === target.root, live: `${resolve ? 'Updating' : 'Checking out'} #${f.p.number}` })
    if (!resolve || local.value?.plan !== checkout || local.value.result !== 'conflict') return
    if (props.active) await showChanges(checkout.cwd)
    else toast.add({ title: `#${f.p.number} stopped on conflicts`, description: checkout.cwd, color: 'warning', actions: [{ label: 'Open Changes', onClick: () => showChanges(checkout.cwd) }] })
  }
  finally {
    acting.value = false
  }
}

async function push() {
  if (busy.value || stale.value || !snapshot.value || !selected.value || !local.value || !preview.value) return
  const f = snapshot.value, { plan } = local.value, { sha } = preview.value, remote = selected.value
  acting.value = true
  try {
    if (await props.act(`push ${plan.branch} to ${source.value}`, () => pushResolution(repo.run, target, f, plan, sha, remote), { live: `Pushing ${plan.branch}` })) {
      local.value = { plan, result: 'pushed' }
      mode.value = undefined
    }
  }
  finally {
    acting.value = false
  }
}

async function remove(remote: boolean) {
  if (busy.value || stale.value || !snapshot.value || (!remote && !selected.value)) return
  const f = snapshot.value, name = selected.value
  const branch = remote ? source.value : `${target.root} · ${name}`
  const action = remote ? 'Delete on GitHub' : 'Delete locally'
  const outcome = `#${f.p.number} is ${f.p.state.toLowerCase()}.`
  acting.value = true
  try {
    if (!await repo.ask({ title: `${action}?`, description: `${outcome} ${branch} at ${f.p.headRefOid} will be removed ${remote ? 'for everyone. Local branches stay.' : 'from this repository only. The remote branch stays.'}`, action })) return
    const ok = await props.act(`delete ${branch} (${outcome})`, () => remote ? deleteRemoteHead(repo.run, target, f) : deleteLocalHead(repo.run, target, f, name), { live: `Deleting ${branch}` })
    notice.value = `${outcome} ${ok ? `Deleted ${branch}.` : 'Branch deletion was not confirmed. Refresh before trying again.'}`
    mode.value = undefined
  }
  finally {
    acting.value = false
  }
}
</script>

<template>
  <Teleport
    v-if="toolbar"
    :to="toolbar"
  >
    <UButton
      v-if="state.conflict && !state.closed"
      label="Resolve conflicts…"
      size="xs"
      :disabled="busy || !!mode"
      @click="begin('resolve')"
    />
    <UButton
      label="Check out…"
      size="xs"
      color="neutral"
      variant="outline"
      :disabled="busy || !!mode"
      @click="begin('checkout')"
    />
    <UButton
      v-if="state.closed && !state.queued && !p.autoMergeRequest"
      label="Clean up…"
      size="xs"
      color="neutral"
      variant="outline"
      :disabled="busy || !!mode"
      @click="begin('cleanup')"
    />
  </Teleport>
  <p
    v-if="notice"
    role="status"
    class="side-note wrap-anywhere"
  >
    {{ notice }}
  </p>
  <div
    v-if="local"
    class="tab-card flex flex-col gap-1 wrap-anywhere text-xs"
  >
    <p>{{ local.plan.branch }} · {{ local.plan.cwd }}</p>
    <p v-if="local.result === 'conflict'">
      Git stopped in the new worktree. Resolve the files and continue the merge there, then return here to review and push separately.
    </p>
    <p v-else-if="local.result === 'merged'">
      Merged locally. Nothing pushed.
    </p>
    <p v-else-if="local.result === 'pushed'">
      Pushed. Recheck GitHub for the updated head and checks.
    </p>
    <p v-else>
      Checked out {{ local.plan.head.slice(0, 12) }} on a new local branch without an upstream.
    </p>
    <div class="flex flex-wrap gap-1">
      <UButton
        v-if="local.plan.cwd !== target.root"
        label="Open Changes"
        size="xs"
        variant="outline"
        color="neutral"
        @click="showChanges(local.plan.cwd)"
      />
      <UButton
        v-if="local.result === 'pushed'"
        label="Recheck GitHub"
        size="xs"
        :disabled="busy"
        @click="emit('refresh')"
      />
      <template v-else-if="local.result !== 'checked out'">
        <p
          v-if="!matching"
          class="text-warning"
        >
          The head or base changed. Review the new revision instead of pushing this merge.
        </p>
        <p
          v-else-if="!state.canPush"
          class="text-warning"
        >
          No permission to push this merge to {{ source }}. Ask the author to update the head.
        </p>
        <UButton
          v-else
          label="Review and push…"
          size="xs"
          :disabled="busy || !!mode"
          @click="begin('push')"
        />
      </template>
    </div>
  </div>
  <div
    v-if="mode"
    ref="panel"
    class="tab-card flex flex-col gap-2 wrap-anywhere text-xs"
  >
    <p v-if="loading">
      Reading local branches and remotes…
    </p>
    <p
      v-else-if="stale"
      class="text-warning"
    >
      The request changed. Refresh and choose the action again.
    </p>
    <template v-else>
      <p
        v-if="error"
        role="alert"
        class="text-error"
      >
        {{ error }}
      </p>
      <p>@{{ state.viewer }} · {{ source }} · <code>{{ p.headRefOid.slice(0, 12) }}</code></p>
      <USelect
        v-if="choices.length > 1"
        v-model="selected"
        :items="choices"
        :disabled="busy"
        :placeholder="mode === 'cleanup' ? 'Choose a local branch' : 'Choose a remote'"
        :aria-label="mode === 'cleanup' ? 'Local branch' : 'Remote'"
        size="sm"
      />
      <template v-if="mode === 'cleanup'">
        <p>{{ state.reason }}. Branches stay unless you delete them separately.</p>
        <p
          v-if="!error && !choices.length"
          class="text-muted"
        >
          No unused local branch at this head with a verified upstream or checkout name. Switch away from it in every worktree before cleanup.
        </p>
        <template v-if="selected">
          <p>Local only · {{ target.root }} · {{ selected }}. Git will refuse an unmerged branch.</p>
          <UButton
            label="Delete locally…"
            size="xs"
            variant="outline"
            color="error"
            class="self-start"
            :disabled="busy"
            @click="remove(false)"
          />
        </template>
        <UButton
          v-if="state.canDelete"
          label="Delete head on GitHub…"
          size="xs"
          variant="outline"
          color="error"
          class="self-start"
          :disabled="busy"
          @click="remove(true)"
        />
        <p
          v-else
          class="text-muted"
        >
          {{ remoteReason }}
        </p>
      </template>
      <template v-else-if="!error && mode === 'push' && preview && local">
        <p>Push {{ local.plan.branch }} at <code>{{ preview.sha }}</code> to {{ source }} via {{ selected || 'a matching remote' }}. No force push.</p>
        <UButton
          label="Inspect merge commit"
          color="neutral"
          variant="link"
          size="xs"
          class="self-start"
          @click="openCommit(preview.sha, target)"
        />
        <pre class="max-h-48 overflow-auto text-xs">{{ preview.stat }}</pre>
        <p
          v-if="!choices.length"
          class="text-warning"
        >
          Configure a single-destination push remote for {{ source }} first.
        </p>
        <UButton
          label="Push to head branch"
          size="xs"
          class="self-end"
          :disabled="busy || !selected"
          @click="push"
        />
      </template>
      <template v-else-if="!error">
        <p
          v-if="!choices.length"
          class="text-warning"
        >
          No matching fetch remote in {{ target.root }}. Add a remote for {{ target.host }}/{{ target.slug }} first.
        </p>
        <template v-else>
          <UCheckbox
            v-if="mode === 'checkout'"
            v-model="worktree"
            label="In a new worktree"
            size="sm"
            :disabled="busy"
          />
          <p>Fetch via {{ selected || 'a matching remote' }}. Create local branch {{ plan.branch }} in {{ plan.cwd }} without changing any remote branch.</p>
          <p v-if="mode === 'resolve'">
            Merge {{ target.slug }}:{{ p.baseRefName }} at <code>{{ plan.base.slice(0, 12) }}</code> into this copy of the head. Resolve in Changes, then review and push separately.
          </p>
          <UButton
            :label="mode === 'resolve' ? 'Check out and merge base locally' : 'Check out'"
            size="xs"
            class="self-end"
            :disabled="busy || !selected"
            @click="checkout"
          />
        </template>
      </template>
    </template>
    <UButton
      label="Cancel"
      color="neutral"
      variant="ghost"
      size="xs"
      class="self-end"
      :disabled="acting || loading"
      @click="mode = undefined"
    />
  </div>
</template>
