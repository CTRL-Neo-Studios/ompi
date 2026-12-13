<script setup lang="ts">
// A pull request's or an issue's Details (plans/W47-pull-requests.md §3.2,
// plans/W49-more-in-tabs.md §3.3): reviewers (a request's), assignees, labels, the milestone and
// the issues a request closes. Each list is a picker; what changed in it goes to GitHub when the
// picker closes, as one `gh pr edit` or `gh issue edit`. The choices are read when this opens,
// not before: three GitHub calls nobody needs until then.
import { z } from 'zod'
import type { Repo } from '~/composables/useRepo'
import { listEdit } from '~/utils/omp/repo'
import type { Label, Pull } from '~/utils/omp/repo'

type Item = Pick<Pull, 'number' | 'author' | 'assignees' | 'labels' | 'milestone'> & Partial<Pick<Pull, 'reviewRequests' | 'latestReviews' | 'closingIssuesReferences'>>
/** `editable`: it is open. A merged or closed one's details are read, not changed. */
const props = defineProps<{ repo: Repo, pull: Item, kind: 'pr' | 'issue', editable: boolean, edit: (what: string, args: string[]) => Promise<unknown> }>()

const people = ref<string[]>([])
const labels = ref<Label[]>([])
const milestones = ref<{ number: number, title: string }[]>([])
onMounted(async () => {
  const gh = props.repo.run.gh
  const [p, l, m] = await Promise.all([
    gh(['api', 'repos/{owner}/{repo}/assignees', '--paginate', '--jq', '.[].login']).catch(() => ''),
    gh(['label', 'list', '--json', 'name,color,description', '--limit', '200']).catch(() => '[]'),
    gh(['api', 'repos/{owner}/{repo}/milestones', '--jq', '[.[] | {number, title}]']).catch(() => '[]'),
  ])
  people.value = p.split('\n').filter(Boolean)
  labels.value = z.array(z.object({ name: z.string(), color: z.string().optional(), description: z.string().nullish() })).catch([]).parse(JSON.parse(l))
  milestones.value = z.array(z.object({ number: z.number(), title: z.string() })).catch([]).parse(JSON.parse(m))
})

const N = computed(() => String(props.pull.number))
// What each picker holds; set from the request whenever it is read again.
const reviewers = ref<string[]>([])
const assignees = ref<string[]>([])
const chosenLabels = ref<string[]>([])
const asked = () => (props.pull.reviewRequests ?? []).flatMap(r => r.login ?? [])
watch(() => props.pull, (p) => {
  reviewers.value = asked()
  assignees.value = p.assignees.map(a => a.login)
  chosenLabels.value = p.labels.map(l => l.name)
}, { immediate: true })

/** A picker closed: send what changed in it. */
function closed(what: 'reviewer' | 'assignee' | 'label', open: boolean): void {
  if (open) return
  const [before, after, words] = what === 'reviewer'
    ? [asked(), reviewers.value, 'change the reviewers of']
    : what === 'assignee'
      ? [props.pull.assignees.map(a => a.login), assignees.value, 'change who is assigned']
      : [props.pull.labels.map(l => l.name), chosenLabels.value, 'change the labels of']
  const args = listEdit(what, before, after)
  if (args.length) void props.edit(`${words} #${N.value}`, [props.kind, 'edit', N.value, ...args])
}
const NONE = '—'
const milestone = computed({
  get: () => props.pull.milestone?.title ?? NONE,
  set: (t: string) => void props.edit(`change the milestone of #${N.value}`, [props.kind, 'edit', N.value, ...(t === NONE ? ['--remove-milestone'] : ['--milestone', t])]),
})

/** Who reviewed, and how, beside the reviews still asked for. */
const VERDICT: Record<string, string> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes requested', COMMENTED: 'commented', DISMISSED: 'dismissed' }
const given = computed(() => (props.pull.latestReviews ?? []).filter(r => r.author?.login).map(r => `${r.author!.login} ${VERDICT[r.state] ?? r.state.toLowerCase()}`))
const teams = computed(() => (props.pull.reviewRequests ?? []).flatMap(r => (r.login ? [] : r.name ?? [])))
const labelColour = (name: string) => labels.value.find(l => l.name === name)?.color ?? props.pull.labels.find(l => l.name === name)?.color
</script>

<template>
  <div class="details">
    <template v-if="kind === 'pr'">
      <span class="k">Reviewers</span>
      <div class="flex min-w-0 flex-col gap-0.5">
        <USelectMenu
          v-model="reviewers"
          :items="[...new Set([...people, ...reviewers])].filter(p => p !== pull.author?.login)"
          multiple
          size="xs"
          variant="ghost"
          placeholder="Ask someone…"
          aria-label="Reviewers asked"
          class="-ms-2 w-full"
          :disabled="repo.busy.value || !editable"
          @update:open="o => closed('reviewer', o)"
        />
        <span
          v-if="given.length || teams.length"
          class="text-xs text-muted"
        >{{ [...given, ...teams.map(t => `${t} asked`)].join(' · ') }}</span>
      </div>
    </template>
    <span class="k">Assignees</span>
    <USelectMenu
      v-model="assignees"
      :items="[...new Set([...people, ...assignees])]"
      multiple
      size="xs"
      variant="ghost"
      placeholder="No one"
      aria-label="Assignees"
      class="-ms-2 w-full"
      :disabled="repo.busy.value || !editable"
      @update:open="o => closed('assignee', o)"
    />
    <span class="k">Labels</span>
    <div class="flex min-w-0 flex-col gap-1">
      <div
        v-if="chosenLabels.length"
        class="flex flex-wrap gap-1"
      >
        <span
          v-for="l in chosenLabels"
          :key="l"
          class="label"
          :style="labelColour(l) ? { '--c': `#${labelColour(l)}` } : undefined"
        >{{ l }}</span>
      </div>
      <USelectMenu
        v-model="chosenLabels"
        :items="[...new Set([...labels.map(l => l.name), ...chosenLabels])]"
        multiple
        size="xs"
        variant="ghost"
        :placeholder="chosenLabels.length ? 'Change…' : 'None'"
        aria-label="Labels"
        class="-ms-2 w-full"
        :disabled="repo.busy.value || !editable"
        @update:open="o => closed('label', o)"
      >
        <template
          v-if="chosenLabels.length"
          #default
        >
          <span class="text-muted">Change…</span>
        </template>
      </USelectMenu>
    </div>
    <span class="k">Milestone</span>
    <USelect
      v-model="milestone"
      :items="[NONE, ...new Set([...milestones.map(m => m.title), ...(pull.milestone ? [pull.milestone.title] : [])])]"
      size="xs"
      variant="ghost"
      aria-label="Milestone"
      class="-ms-2 w-full"
      :disabled="repo.busy.value || !editable"
    />
    <template v-if="pull.closingIssuesReferences?.length">
      <span class="k">Closes</span>
      <span class="flex flex-wrap gap-2 text-sm">
        <button
          v-for="i in pull.closingIssuesReferences"
          :key="i.number"
          type="button"
          class="num hover:underline"
          @click="openIssue(i.number)"
        >#{{ i.number }}</button>
      </span>
    </template>
  </div>
</template>

<style scoped>
.details { display: grid; grid-template-columns: 76px 1fr; align-items: start; gap: 6px 8px; font-size: 13px; }
.k { padding-top: 3px; font-size: 12px; color: var(--ui-text-dimmed); }
/* GitHub's colour for the label, as a tint and its text. */
.label { --c: var(--ui-text-muted); padding: 0 7px; border-radius: 999px; font-size: 12px; color: color-mix(in srgb, var(--c) 70%, var(--ui-text)); background: color-mix(in srgb, var(--c) 18%, transparent); }
</style>
