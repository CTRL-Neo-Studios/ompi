<script setup lang="ts">
// Issues retain their close-to-save pickers. A PR stages one field at a time against the
// value when the picker opened, not whatever a subsequent refresh happened to read.
import type { Repo } from '~/composables/useRepo'
import { pullChoices, sameValues } from '~/utils/omp/pull-author'
import type { Author, Detail, PullChoices } from '~/utils/omp/pull-author'
import type { PullTarget } from '~/utils/omp/pulls'
import { listEdit } from '~/utils/omp/repo'
import type { Pull } from '~/utils/omp/repo'

type Item = Pick<Pull, 'number' | 'author' | 'assignees' | 'labels' | 'milestone'> & Partial<Pick<Pull, 'latestReviews'>>
const props = defineProps<{
  repo: Repo
  pull: Item
  kind: 'pr' | 'issue'
  editable: boolean
  edit?: (what: string, args: string[]) => Promise<unknown>
  target?: PullTarget
  author?: Author
  save?: (field: Detail, before: string[], after: string[], milestones: PullChoices['milestones']) => Promise<boolean>
}>()
const emit = defineEmits<{ dirty: [on: boolean] }>()
const choices = shallowRef<PullChoices>()
const loading = ref(false)
async function load() {
  loading.value = true
  choices.value = await pullChoices(props.repo.run, props.target?.slug)
  loading.value = false
}
onMounted(load)

const fields = computed(() => props.kind === 'pr' ? ['reviewers', 'assignees', 'labels'] as const : ['assignees', 'labels'] as const)
const names = { reviewers: 'Reviewers', assignees: 'Assignees', labels: 'Labels', milestone: 'Milestone' }
const current = computed(() => props.author?.values ?? {
  reviewers: [], assignees: props.pull.assignees.map(a => a.login), labels: props.pull.labels.map(l => l.name), milestone: props.pull.milestone ? [props.pull.milestone.title] : [],
})
const draft = ref<{ field: Detail, before: string[], after: string[] }>()
const busy = ref(false)
const changed = computed(() => !!draft.value && !sameValues(draft.value.before, draft.value.after))
const conflict = computed(() => {
  const d = draft.value
  return d && !sameValues(d.before, current.value[d.field]) && !sameValues(d.after, current.value[d.field])
})
watch(changed, on => props.kind === 'pr' && emit('dirty', on), { flush: 'sync' })
function disabled(field: Detail) {
  return busy.value || props.repo.busy.value || !props.editable || (props.kind === 'pr' && !props.author?.can[field]) || (!!draft.value && draft.value.field !== field)
}
function values(field: Detail) {
  return draft.value?.field === field ? draft.value.after : current.value[field]
}
const reviewed = computed(() => (props.pull.latestReviews ?? []).flatMap(r => r.author ? [{ login: r.author.login, verdict: r.state.toLowerCase().replaceAll('_', ' ') }] : []))
function options(field: Detail) {
  const c = choices.value
  const items = field === 'reviewers'
    ? [...(c?.people ?? []), ...(c?.teams ?? []), ...reviewed.value.map(r => r.login)].filter(x => x !== props.pull.author?.login)
    : field === 'labels' ? c?.labels.map(l => l.name) : field === 'milestone' ? c?.milestones.map(m => m.title) : c?.people
  return [...new Set([...(items ?? []), ...values(field), ...current.value[field]])]
}
function colour(name: string) {
  const c = choices.value?.labels.find(l => l.name === name)?.color ?? props.pull.labels.find(l => l.name === name)?.color
  return c && /^[a-f\d]{6}$/i.test(c) ? { '--c': `#${c}` } : undefined
}
function choose(field: Detail, after = current.value[field]) {
  if (disabled(field)) return
  draft.value = { field, before: draft.value?.before ?? current.value[field], after }
}
function toggle(field: Detail, open: boolean) {
  if (open) {
    if (!draft.value) choose(field)
    return
  }
  const d = draft.value
  if (!d || field !== d.field) return
  if (!changed.value) draft.value = undefined
  else if (props.kind === 'issue') {
    const n = String(props.pull.number)
    const args = field === 'milestone'
      ? (d.after.length ? ['--milestone', d.after[0]!] : ['--remove-milestone'])
      : listEdit(field === 'labels' ? 'label' : 'assignee', d.before, d.after)
    draft.value = undefined
    void props.edit!(`change ${names[field].toLowerCase()} on #${n}`, ['issue', 'edit', n, ...args])
  }
}
const NONE = '—'
function selectMilestone(title: string) {
  choose('milestone', title === NONE ? [] : [title])
  toggle('milestone', false)
}
async function saveDraft() {
  const d = draft.value
  if (!d || disabled(d.field) || conflict.value) return
  busy.value = true
  try {
    if (await props.save!(d.field, d.before, d.after, choices.value?.milestones ?? [])) draft.value = undefined
  }
  finally { busy.value = false }
}
</script>

<template>
  <div class="details">
    <template
      v-for="field in fields"
      :key="field"
    >
      <span class="k">{{ names[field] }}</span>
      <div class="flex min-w-0 flex-col gap-1">
        <div
          v-if="field === 'labels' && values(field).length"
          class="flex flex-wrap gap-1"
        >
          <span
            v-for="l in values(field)"
            :key="l"
            class="label wrap-anywhere"
            :style="colour(l)"
          >{{ l }}</span>
        </div>
        <USelectMenu
          :model-value="values(field)"
          :items="options(field)"
          multiple
          size="xs"
          variant="ghost"
          :placeholder="field === 'reviewers' ? 'People and teams…' : 'None'"
          :aria-label="names[field]"
          class="-ms-2 w-full"
          :loading="loading"
          :disabled="disabled(field)"
          @update:model-value="v => choose(field, v)"
          @update:open="o => toggle(field, o)"
        />
        <template v-if="field === 'reviewers'">
          <p
            v-for="r in reviewed"
            :key="r.login"
            class="text-xs text-muted"
          >
            {{ r.login }} · {{ r.verdict }}
            <UButton
              v-if="author?.can.reviewers && r.login !== pull.author?.login && !values(field).includes(r.login)"
              label="Re-request"
              size="xs"
              variant="link"
              :disabled="disabled(field)"
              @click="choose(field, [...values(field), r.login])"
            />
          </p>
        </template>
        <span
          v-if="kind === 'pr' && editable && !author?.can[field]"
          class="side-note"
        >No permission to change {{ names[field].toLowerCase() }}.</span>
      </div>
    </template>
    <span class="k">Milestone</span>
    <div class="min-w-0">
      <USelect
        :model-value="values('milestone')[0] ?? NONE"
        :items="[NONE, ...options('milestone')]"
        size="xs"
        variant="ghost"
        aria-label="Milestone"
        class="-ms-2 w-full"
        :disabled="disabled('milestone')"
        @update:model-value="selectMilestone"
        @update:open="o => toggle('milestone', o)"
      />
      <span
        v-if="kind === 'pr' && editable && !author?.can.milestone"
        class="side-note"
      >No permission to change the milestone.</span>
    </div>
    <div
      v-if="kind === 'pr' && draft && (changed || conflict)"
      class="col-span-2 flex flex-wrap items-center justify-end gap-1"
    >
      <template v-if="conflict">
        <p class="w-full text-xs wrap-anywhere text-warning">
          {{ names[draft.field] }} changed on GitHub: {{ current[draft.field].join(', ') || 'None' }}.
          Your draft: {{ draft.after.join(', ') || 'None' }}.
        </p>
        <UButton
          label="Reapply mine"
          size="xs"
          variant="outline"
          :disabled="busy"
          @click="draft.before = current[draft.field]"
        />
      </template>
      <UButton
        :label="conflict ? 'Reload' : 'Cancel'"
        size="xs"
        color="neutral"
        variant="ghost"
        :disabled="busy"
        @click="draft = undefined"
      />
      <UButton
        label="Save"
        size="xs"
        :disabled="disabled(draft.field) || conflict"
        @click="saveDraft"
      />
    </div>
    <template v-if="author?.issues.length && target">
      <span class="k">Closes</span>
      <span class="flex flex-wrap gap-2 text-sm">
        <button
          v-for="i in author.issues"
          :key="`${i.repository.nameWithOwner}#${i.number}`"
          type="button"
          class="num hover:underline"
          @click="openIssue(i.number, { ...target, slug: i.repository.nameWithOwner })"
        >{{ i.repository.nameWithOwner.toLowerCase() === target.slug.toLowerCase() ? '' : i.repository.nameWithOwner }}#{{ i.number }}</button>
      </span>
    </template>
    <div
      v-if="choices?.errors.length"
      class="col-span-2 text-xs wrap-anywhere text-warning"
    >
      <p
        v-for="error in choices.errors"
        :key="error"
      >
        Couldn’t load {{ error }}
      </p>
      <UButton
        label="Retry choices"
        variant="link"
        size="xs"
        :loading="loading"
        @click="load"
      />
    </div>
  </div>
</template>

<style scoped>
.details { display: grid; grid-template-columns: 76px minmax(0, 1fr); align-items: start; gap: 6px 8px; font-size: 13px; }
.k { padding-top: 3px; font-size: 12px; color: var(--ui-text-dimmed); }
.label { --c: var(--ui-text-muted); padding: 0 7px; border-radius: 999px; font-size: 12px; color: color-mix(in srgb, var(--c) 70%, var(--ui-text)); background: color-mix(in srgb, var(--c) 18%, transparent); }
</style>
