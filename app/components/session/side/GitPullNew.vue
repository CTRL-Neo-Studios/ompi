<script setup lang="ts">
import LabelModal from '~/components/LabelModal.vue'
import type { Repo } from '~/composables/useRepo'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { pullChoices } from '~/utils/omp/pull-author'
import type { PullChoices } from '~/utils/omp/pull-author'
import { comparePull, fetchTips, pullTemplates, pushRemotes, submitPull } from '~/utils/omp/pull-create'
import type { Comparison, CreateAttempt, FetchTip, PullMetadata, PullSource, PullTemplate, PushRemote } from '~/utils/omp/pull-create'
import { pullRunner } from '~/utils/omp/pulls'
import type { PullTarget } from '~/utils/omp/pulls'

const props = defineProps<{ session: Session, repo: Repo, target: PullTarget, active: boolean }>()
const emit = defineEmits<{ dirty: [on: boolean], created: [n: number, target: PullTarget, missing?: string[][]] }>()
const { repo, target } = props
const overlay = useOverlay()
const into = ref(target.slug)
const base = ref('')
const published = ref(false)
const from = ref(target.slug)
const head = ref('')
const local = ref('')
const remote = ref('')
const remotes = shallowRef<PushRemote[]>([])
const locals = computed(() => repo.refs.value.branches.filter(b => b.kind === 'local').map(b => b.name))
const pushTo = computed(() => remotes.value.find(r => r.name === remote.value))
const destination = computed(() => ({ ...target, slug: into.value }))
const run = computed(() => into.value === target.slug ? repo.run : pullRunner(sessionRepo(props.session).repo.run, destination.value))
const info = computed(() => {
  const gh = repo.github.value
  return gh && 'info' in gh ? gh.info : undefined
})
const repos = computed(() => [...new Set([target.slug, into.value, from.value, ...remotes.value.map(r => r.slug), ...(info.value?.parent ? [info.value.parent.nameWithOwner] : [])])])
const source = computed((): PullSource | undefined => {
  const branch = published.value ? head.value : local.value
  const slug = published.value ? from.value : pushTo.value?.slug
  if (branch && base.value && slug) return { target: destination.value, base: base.value, from: slug, head: branch, remote: published.value ? undefined : remote.value }
  return undefined
})
const ready = ref(false)
const loading = ref(false)
const problem = ref('')
const sending = ref(false)
const receipt = shallowRef<CreateAttempt>()
const locked = computed(() => sending.value || !!receipt.value || repo.busy.value)
const edited = ref(false)
const completed = ref(false)
watch(() => !completed.value && (edited.value || sending.value), on => emit('dirty', on), { flush: 'sync' })

async function load() {
  if (loading.value || receipt.value || sending.value || completed.value) return
  loading.value = true
  problem.value = ''
  try {
    if (repo.github.value && !info.value) await repo.loadGithub()
    else await repo.ready()
    const gh = repo.github.value
    if (!gh || 'trouble' in gh) throw new Error(gh?.trouble ?? 'Sign in to GitHub and refresh.')
    await repo.loadRefs()
    remotes.value = await pushRemotes(repo.run, target.host)
    if (!ready.value) {
      const current = repo.cur.value
      local.value = current?.name ?? ''
      head.value = local.value
      base.value = gh.info.defaultBranchRef?.name ?? ''
      const tracking = remotes.value.find(r => current?.upstream === `${r.name}/${local.value}`)
      const matches = remotes.value.filter(r => r.slug.toLowerCase() === target.slug.toLowerCase())
      remote.value = tracking?.name ?? (matches.length === 1 ? matches[0]!.name : '')
      published.value = !remotes.value.length
      ready.value = true
    }
    if (!pushTo.value) remote.value = ''
  }
  catch (e) { problem.value = errorText(e) }
  finally { loading.value = false }
}
watch(() => props.active, on => on && void load(), { immediate: true })

async function newBranch() {
  const name = await overlay.create(LabelModal, { destroyOnClose: true }).open({ title: 'New branch', description: `Create and switch to a branch from HEAD in ${target.root}.`, action: 'Create' }).result as string | undefined
  if (!name) return
  if (await repo.act(`make the branch ${name}`, () => repo.run.git(['switch', '-c', name]), { files: true })) {
    local.value = name
    published.value = false
    edited.value = true
    await load()
  }
}

const title = ref('')
const body = ref('')
let wroteTitle = false
let wroteBody = false
const preview = ref(false)
const draft = ref(false)
const edits = ref(false)
const comparison = shallowRef<Comparison>()
const checking = ref(false)
const compareError = ref('')
const existing = ref<number>()
const missing = shallowRef<FetchTip[]>()
const revision = computed(() => comparison.value?.revision)
watch([source, ready, loading, problem], async ([s, initialized, refreshing, trouble], _, onCleanup) => {
  let current = true
  onCleanup(() => (current = false))
  existing.value = missing.value = comparison.value = undefined
  compareError.value = ''
  checking.value = false
  if (!s || !initialized || refreshing || trouble) return
  checking.value = true
  try {
    const result = await comparePull(run.value, s)
    if (!current) return
    comparison.value = result.comparison
    existing.value = result.existing
    missing.value = result.missing
    if (result.comparison) {
      if (!wroteTitle) title.value = result.comparison.suggestion.title
      if (!wroteBody) body.value = result.comparison.suggestion.body
    }
  }
  catch (e) { if (current) compareError.value = errorText(e) }
  finally { if (current) checking.value = false }
})
async function fetchMissing() {
  const tips = missing.value
  if (!tips || locked.value) return
  if (await repo.act('fetch comparison commits', () => fetchTips(repo.run, target.host, tips), { live: 'Fetching comparison commits' })) await load()
}

const choices = shallowRef<PullChoices>()
const templates = shallowRef<PullTemplate[]>([])
const templateError = ref('')
const selectedTemplate = ref<number>()
const detailsOpen = ref(false)
const issue = ref('')
const linking = ref(false)
const issueError = ref('')
const options = reactive(new Map<string, PullMetadata>())
const metadata = computed(() => options.get(into.value)!)
watch([into, ready], ([slug, initialized], _, onCleanup) => {
  if (!initialized) return
  if (!options.has(slug)) options.set(slug, { reviewers: [], labels: [], assignees: [] })
  let current = true
  onCleanup(() => (current = false))
  issueError.value = ''
  selectedTemplate.value = undefined
  templates.value = []
  templateError.value = ''
  void pullTemplates(run.value, slug).then((list) => {
    if (current) templates.value = list
  }, (e) => {
    if (current) templateError.value = errorText(e)
  })
}, { immediate: true, flush: 'sync' })
let choiceRequest = 0
async function loadChoices() {
  const request = ++choiceRequest
  choices.value = undefined
  if (!detailsOpen.value) return
  const list = await pullChoices(run.value, into.value)
  if (request === choiceRequest) choices.value = list
}
watch([into, detailsOpen], loadChoices)
const reviewers = computed(() => [...(choices.value?.people.filter(u => u !== revision.value?.viewer) ?? []), ...(choices.value?.teams ?? [])])
function writeTitle(value: string) {
  wroteTitle = edited.value = true
  title.value = value
}
function writeBody(value: string) {
  wroteBody = edited.value = true
  body.value = value
}
function insertTemplate() {
  if (selectedTemplate.value == null) return
  const template = templates.value[selectedTemplate.value]
  if (template) writeBody(wroteBody && body.value ? `${body.value}\n\n${template.body}` : template.body)
}
async function linkIssue(close: boolean) {
  const slug = into.value
  const n = issue.value
  if (linking.value || !/^[1-9]\d*$/.test(n)) return
  linking.value = true
  issueError.value = ''
  try {
    const result = JSON.parse(await run.value.gh(['api', `repos/{owner}/{repo}/issues/${n}`]))
    if (slug !== into.value || n !== issue.value) return
    if (result.pull_request || String(result.number) !== n) throw new Error('Choose an issue, not a pull request.')
    writeBody(`${body.value ? `${body.value}\n\n` : ''}${close ? 'Closes' : 'Refs'} ${slug}#${n}`)
    issue.value = ''
  }
  catch (e) { if (slug === into.value && n === issue.value) issueError.value = errorText(e) }
  finally { linking.value = false }
}

const action = computed(() => {
  if (receipt.value) return receipt.value.number ? `Check #${receipt.value.number} details` : 'Check GitHub for this request'
  if (revision.value?.push) return draft.value ? 'Publish branch and create draft' : 'Publish branch and create pull request'
  return draft.value ? 'Create draft' : 'Create pull request'
})
const failure = ref('')
async function create() {
  if (sending.value || completed.value || repo.busy.value) return
  let attempt = receipt.value
  if (!attempt) {
    const r = revision.value
    if (!r || r.source !== source.value || !title.value.trim() || loading.value || linking.value || issue.value) return
    const m = metadata.value
    attempt = { revision: r, draft: { title: title.value.trim(), body: body.value, draft: draft.value, edits: edits.value,
      labels: [...m.labels], reviewers: [...m.reviewers], assignees: [...m.assignees], milestone: m.milestone } }
  }
  const a = attempt
  const { source: s, push, viewer, head: sha } = a.revision
  const runner = run.value
  sending.value = true
  failure.value = ''
  try {
    if (!receipt.value && push && !(await repo.ask({
      title: `Publish ${s.head} and create ${a.draft.draft ? 'a draft' : 'a pull request'}?`,
      description: `@${viewer} on ${s.target.host}\nPush ${sha} to ${s.remote} · ${s.from}:${s.head}\nInto ${s.target.slug}:${s.base}`,
      action: 'Publish and create', safe: true,
    }))) return
    const ok = await repo.act(`open a pull request for ${s.head}`, async () => {
      try {
        const result = await submitPull(runner, a)
        completed.value = true
        edited.value = false
        emit('created', result.number, s.target, result.missing)
      }
      catch (e) {
        receipt.value = a.sent ? a : undefined
        const published = a.pushed ? `Published ${s.from}:${s.head}. ` : ''
        const state = a.number ? `Created #${a.number}. Could not verify its details. ` : a.sent ? 'Creation is uncertain. Check GitHub before retrying. ' : ''
        failure.value = `${published}${state}${errorText(e)}`
        edited.value = true
        throw new Error(failure.value, { cause: e })
      }
    }, { live: receipt.value ? 'Checking pull request' : push ? `Publishing ${s.head}` : 'Creating pull request' })
    if (ok) await repo.loadBranchPull()
  }
  finally {
    sending.value = false
    if (failure.value && !receipt.value) await load()
  }
}
</script>

<template>
  <div class="new-pane flex flex-col gap-2 wrap-anywhere">
    <div class="flex items-center justify-between gap-2">
      <p class="text-sm font-semibold text-highlighted">
        New pull request
      </p>
      <UButton
        aria-label="Refresh comparison and remotes"
        icon="i-lucide-refresh-cw"
        size="xs"
        color="neutral"
        variant="ghost"
        :loading="loading"
        :disabled="locked"
        @click="load"
      />
    </div>
    <p
      v-if="problem"
      class="text-xs text-error"
      role="alert"
    >
      {{ problem }}
    </p>
    <USkeleton
      v-if="!ready && !problem"
      class="h-24 w-full"
    />
    <template v-if="ready">
      <div class="flex flex-wrap items-center justify-between gap-1">
        <span class="text-xs font-medium">From · {{ target.host }}</span>
        <USwitch
          v-model="published"
          size="xs"
          label="Published branch"
          :disabled="locked"
          @update:model-value="edited = true"
        />
      </div>
      <GitPullBranch
        v-if="published"
        v-model:slug="from"
        v-model:branch="head"
        :run="run"
        :host="target.host"
        :repos="repos"
        :disabled="locked"
        label="Source"
        @edited="edited = true"
      />
      <template v-else>
        <USelectMenu
          v-model="local"
          :items="locals"
          size="sm"
          placeholder="Choose a local branch"
          aria-label="Local branch"
          :disabled="locked"
          @update:model-value="edited = true"
        />
        <USelectMenu
          v-model="remote"
          :items="remotes.map(r => ({ label: `${r.name} · ${r.slug}`, value: r.name }))"
          value-key="value"
          size="sm"
          placeholder="Choose a push remote"
          aria-label="Push remote"
          :disabled="locked"
          @update:model-value="edited = true"
        />
        <p
          v-if="!remotes.length"
          class="side-note"
        >
          Add a remote with a single GitHub push URL or use an already published branch.
        </p>
        <p
          v-else-if="!remote"
          class="side-note"
        >
          Choose where to publish. For a fork, choose its remote, not upstream.
        </p>
        <p
          v-if="!repo.cur.value"
          class="side-note"
        >
          Detached HEAD. Make a branch here, or choose an existing branch above.
        </p>
        <p
          v-else-if="local === info?.defaultBranchRef?.name"
          class="side-note"
        >
          Working on the default branch? Make a branch for your changes.
        </p>
        <UButton
          label="New branch…"
          size="xs"
          variant="link"
          class="self-start"
          :disabled="locked"
          @click="newBranch"
        />
      </template>
      <span class="text-xs font-medium">Into</span>
      <GitPullBranch
        v-model:slug="into"
        v-model:branch="base"
        :run="run"
        :host="target.host"
        :repos="repos"
        :disabled="locked"
        label="Destination"
        @edited="edited = true"
      />
      <USkeleton
        v-if="checking"
        class="h-16 w-full"
      />
      <p
        v-if="compareError"
        class="text-xs text-warning"
        role="status"
      >
        {{ compareError }}
      </p>
      <UButton
        v-if="existing"
        :label="`Open #${existing}`"
        variant="soft"
        size="sm"
        @click="openPull(existing, destination)"
      />
      <template v-if="missing">
        <p class="side-note">
          Missing local commits: {{ missing.map(t => `${t.slug} ${t.sha.slice(0, 8)}`).join(', ') }}. Fetch just these commits without changing branches.
        </p>
        <UButton
          label="Fetch comparison"
          size="sm"
          variant="soft"
          :disabled="locked"
          @click="fetchMissing"
        />
      </template>
      <GitPullComparison
        v-if="comparison"
        :run="run"
        :comparison="comparison"
      />
      <UInput
        :model-value="title"
        size="sm"
        aria-label="Title"
        placeholder="Title"
        :disabled="locked"
        @update:model-value="writeTitle(String($event))"
      />
      <div class="flex gap-1">
        <UButton
          label="Write"
          size="xs"
          :variant="preview ? 'ghost' : 'soft'"
          :aria-pressed="!preview"
          @click="preview = false"
        />
        <UButton
          label="Preview"
          size="xs"
          :variant="preview ? 'soft' : 'ghost'"
          :aria-pressed="preview"
          @click="preview = true"
        />
      </div>
      <template v-if="preview">
        <GitPullMarkdown
          v-if="body"
          :value="body"
        />
        <p
          v-else
          class="side-note"
        >
          No description yet.
        </p>
      </template>
      <template v-else>
        <div
          v-if="templates.length"
          class="flex flex-wrap gap-1"
        >
          <USelectMenu
            v-model="selectedTemplate"
            :items="templates.map((t, i) => ({ label: t.filename || `Template ${i + 1}`, value: i }))"
            value-key="value"
            placeholder="Repository template"
            aria-label="Repository template"
            size="sm"
            class="min-w-0 flex-1"
            :disabled="locked"
          />
          <UButton
            label="Insert"
            size="xs"
            variant="outline"
            :disabled="locked || selectedTemplate == null"
            @click="insertTemplate"
          />
        </div>
        <p
          v-if="templateError"
          class="side-note"
        >
          Templates unavailable: {{ templateError }}
        </p>
        <UTextarea
          :model-value="body"
          placeholder="Description (Markdown)"
          aria-label="Description"
          size="sm"
          :rows="6"
          autoresize
          :maxrows="16"
          :disabled="locked"
          @update:model-value="writeBody(String($event))"
        />
        <div class="flex flex-wrap items-center gap-1">
          <UInput
            v-model="issue"
            placeholder="Issue #"
            aria-label="Issue number"
            inputmode="numeric"
            size="sm"
            class="min-w-20 flex-1"
            :disabled="locked"
            :loading="linking"
            @update:model-value="edited = true; issueError = ''"
          />
          <UButton
            label="Link"
            size="xs"
            variant="outline"
            :disabled="locked || linking || !/^[1-9]\d*$/.test(issue)"
            @click="linkIssue(false)"
          />
          <UButton
            label="Closes"
            size="xs"
            variant="outline"
            :disabled="locked || linking || !/^[1-9]\d*$/.test(issue)"
            @click="linkIssue(true)"
          />
        </div>
        <p
          v-if="issue"
          class="side-note"
        >
          Link adds a reference. “Closes” asks GitHub to close {{ into }}#{{ issue }} on merge into its default branch.
        </p>
      </template>
      <p
        v-if="issueError"
        role="alert"
        class="text-xs text-error"
      >
        {{ issueError }}
      </p>
      <p
        v-if="issue && preview"
        class="side-note"
      >
        Return to Write to link the issue or clear its number before creating.
      </p>
      <details @toggle="detailsOpen = ($event.target as HTMLDetailsElement).open">
        <summary class="cursor-pointer text-xs font-medium">
          Reviewers and details
        </summary>
        <p
          v-if="revision && !revision.canManage"
          class="side-note"
        >
          You need triage or write access to set details in {{ into }}.
        </p>
        <div
          v-else-if="choices"
          class="mt-2 flex flex-col gap-2"
        >
          <USelectMenu
            v-model="metadata.reviewers"
            :items="reviewers"
            multiple
            size="sm"
            placeholder="Reviewers and teams"
            aria-label="Reviewers and teams"
            :disabled="locked || !revision?.canReview"
            @update:model-value="edited = true"
          />
          <p
            v-if="revision && !revision.canReview"
            class="side-note"
          >
            Requesting review needs write access.
          </p>
          <USelectMenu
            v-model="metadata.assignees"
            :items="choices.people"
            multiple
            size="sm"
            placeholder="Assignees"
            aria-label="Assignees"
            :disabled="locked || !revision"
            @update:model-value="edited = true"
          />
          <USelectMenu
            v-model="metadata.labels"
            :items="choices.labels.map(l => l.name)"
            multiple
            size="sm"
            placeholder="Labels"
            aria-label="Labels"
            :disabled="locked || !revision"
            @update:model-value="edited = true"
          />
          <USelectMenu
            v-model="metadata.milestone"
            :items="choices.milestones.map(m => ({ label: m.title, value: m.number }))"
            value-key="value"
            clear
            size="sm"
            placeholder="Milestone"
            aria-label="Milestone"
            :disabled="locked || !revision"
            @update:model-value="edited = true"
          />
          <p
            v-for="e in choices.errors"
            :key="e"
            class="text-xs text-warning"
          >
            {{ e }}
          </p>
          <UButton
            v-if="choices.errors.length"
            label="Reload choices"
            size="xs"
            variant="link"
            @click="loadChoices"
          />
        </div>
        <USkeleton
          v-else
          class="h-12 w-full"
        />
      </details>
      <USwitch
        v-model="draft"
        label="Draft"
        size="xs"
        :disabled="locked"
        @update:model-value="edited = true"
      />
      <USwitch
        v-if="revision?.allowEdits"
        v-model="edits"
        label="Allow edits by maintainers"
        size="xs"
        :disabled="locked"
        @update:model-value="edited = true"
      />
      <p
        v-if="revision"
        class="side-note"
      >
        @{{ revision.viewer }} on {{ target.host }} · {{ revision.push ? `Push to ${revision.source.remote} · ` : '' }}{{ revision.source.from }}:{{ revision.source.head }}
        <code :title="revision.head">{{ revision.head.slice(0, 12) }}</code> → {{ into }}:{{ base }} <code :title="revision.base">{{ revision.base.slice(0, 12) }}</code>
      </p>
      <p
        v-if="failure"
        class="text-xs text-error"
        role="alert"
      >
        {{ failure }}
      </p>
      <UButton
        size="sm"
        class="self-end whitespace-normal"
        :label="action"
        :loading="sending"
        :disabled="completed || repo.busy.value || sending || (!receipt && (!revision || !title.trim() || loading || linking || !!issue))"
        @click="create"
      />
    </template>
  </div>
</template>

<style scoped>
.new-pane { min-height: 0; flex: 1; overflow-y: auto; padding: 0 14px 16px; }
.new-pane > * { flex-shrink: 0; }
</style>
