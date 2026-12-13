<script setup lang="ts">
// A new pull request, written in a tab of its own (plans/W47-pull-requests.md §3.3): from the
// current branch, into the default one; the title and description written from the branch's
// commits; Draft; reviewers and labels. Create publishes the branch if GitHub doesn't have it
// all, creates the request, and the tab becomes the request's (`created`).
import { z } from 'zod'
import type { Session } from '~/composables/useSession'
import { draftPull, onRemote, remoteOf } from '~/utils/omp/repo'

const props = defineProps<{ session: Session }>()
const emit = defineEmits<{ created: [n: number], dirty: [on: boolean] }>()
const { repo } = sessionRepo(props.session)

const info = computed(() => {
  const g = repo.github.value
  return g && 'info' in g ? g.info : undefined
})
const trouble = computed(() => {
  const g = repo.github.value
  return g && 'trouble' in g ? g.trouble : undefined
})
const cur = computed(() => repo.cur.value)
const needsPush = computed(() => !!cur.value && (!cur.value.upstream || cur.value.gone || cur.value.ahead > 0))
/** Why there can't be one from here, in words; nothing when there can. */
const cannot = computed(() => {
  if (!cur.value) return 'Not on a branch: check one out first.'
  if (info.value?.defaultBranchRef?.name === cur.value.name) return `${cur.value.name} is the default branch: make a branch for the change first.`
  if (repo.branchPull.value?.state === 'OPEN') return `${cur.value.name} already has an open pull request, #${repo.branchPull.value.number}.`
  return undefined
})

const remote = ref('origin')
const form = reactive({ base: '', title: '', body: '', draft: false, reviewers: [] as string[], labels: [] as string[] })
const bases = computed(() => repo.refs.value.branches.filter(b => b.kind === 'remote' && remoteOf(b) === remote.value).map(onRemote).filter(b => b !== 'HEAD' && b !== cur.value?.name))
const people = ref<string[]>([])
const labels = ref<string[]>([])
/** What the form started as, so typing over it counts as something to lose (§3.3). */
let start = ''
const snapshot = () => JSON.stringify(form)
watch(form, () => emit('dirty', !!start && snapshot() !== start), { deep: true })

onMounted(async () => {
  await repo.ready()
  if (!info.value || !cur.value) return
  remote.value = await repo.remote().catch(() => undefined) ?? 'origin'
  form.base = info.value.defaultBranchRef?.name ?? ''
  // `%x1e` ends each commit, `%x00` parts subject from body: bodies hold newlines.
  const out = await repo.run.git(['log', '--reverse', '--format=%s%x00%b%x1e', `${remote.value}/${form.base}..HEAD`]).catch(() => '')
  const commits = out.split('\x1e').map(s => s.replace(/^\n/, '')).filter(Boolean).map((s) => {
    const [subject = '', body = ''] = s.split('\0')
    return { subject, body: body.trim() }
  })
  Object.assign(form, draftPull(cur.value.name, commits))
  start = snapshot()
  const gh = repo.run.gh
  const [p, l] = await Promise.all([
    gh(['api', 'repos/{owner}/{repo}/assignees', '--paginate', '--jq', '.[].login']).catch(() => ''),
    gh(['label', 'list', '--json', 'name', '--limit', '200', '--jq', '.[].name']).catch(() => ''),
  ])
  people.value = p.split('\n').filter(x => x && x !== repo.me.value)
  labels.value = l.split('\n').filter(Boolean)
})

async function create(): Promise<void> {
  const b = cur.value?.name
  if (!b || !form.title.trim()) return
  if (needsPush.value && !(await repo.act(`publish ${b}`, () => repo.run.git(['push', '-u', remote.value, b]), { live: `Publishing ${b}` }))) return
  let url = ''
  const args = ['pr', 'create', '--base', form.base, '--head', b, '--title', form.title.trim(), '--body', form.body.trim(),
    ...(form.draft ? ['--draft'] : []),
    ...(form.reviewers.length ? ['--reviewer', form.reviewers.join(',')] : []),
    ...(form.labels.length ? ['--label', form.labels.join(',')] : [])]
  const ok = await repo.act(`open a pull request for ${b}`, async () => {
    url = (await repo.run.gh(args)).trim().split('\n').at(-1) ?? ''
  })
  if (!ok) return
  await repo.loadBranchPull()
  const n = z.coerce.number().int().positive().safeParse(url.split('/').at(-1))
  if (n.success) emit('created', n.data)
}
</script>

<template>
  <div class="new-pane">
    <p
      v-if="trouble"
      class="side-note"
    >
      {{ trouble }}
    </p>
    <USkeleton
      v-else-if="!info"
      class="h-24 w-full"
    />
    <p
      v-else-if="cannot"
      class="side-note"
    >
      {{ cannot }}
    </p>
    <form
      v-else-if="cur"
      class="flex flex-col gap-2"
      @submit.prevent="create"
    >
      <p class="text-sm text-highlighted">
        New pull request from {{ cur.name }}
      </p>
      <label class="flex items-center gap-2 text-xs text-muted">
        Into
        <USelect
          v-model="form.base"
          :items="!form.base || bases.includes(form.base) ? bases : [form.base, ...bases]"
          size="sm"
          class="min-w-0 flex-1"
          aria-label="The branch it merges into"
        />
      </label>
      <UInput
        v-model="form.title"
        placeholder="Title"
        aria-label="Title"
        size="sm"
        autofocus
      />
      <UTextarea
        v-model="form.body"
        placeholder="Description"
        aria-label="Description"
        size="sm"
        :rows="6"
        autoresize
        :maxrows="16"
      />
      <USelectMenu
        v-model="form.reviewers"
        :items="people"
        multiple
        size="sm"
        placeholder="Reviewers"
        aria-label="Reviewers"
      />
      <USelectMenu
        v-model="form.labels"
        :items="labels"
        multiple
        size="sm"
        placeholder="Labels"
        aria-label="Labels"
      />
      <USwitch
        v-model="form.draft"
        label="Draft"
        size="xs"
      />
      <p
        v-if="needsPush"
        class="side-note"
      >
        {{ cur.upstream && !cur.gone ? `${cur.name} has commits GitHub doesn't: it is pushed first.` : `${cur.name} isn't on GitHub yet: it is pushed to ${remote} first.` }}
      </p>
      <UButton
        type="submit"
        :label="needsPush ? 'Push and create' : 'Create'"
        size="xs"
        class="self-end"
        :loading="repo.busy.value"
        :disabled="!form.title.trim() || repo.busy.value"
      />
    </form>
  </div>
</template>

<style scoped>
.new-pane { min-height: 0; flex: 1; overflow-y: auto; padding: 0 14px 16px; }
</style>
