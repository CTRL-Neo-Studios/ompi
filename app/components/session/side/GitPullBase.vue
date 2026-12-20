<script setup lang="ts">
import type { Repo } from '~/composables/useRepo'
import { errorText } from '~/utils/background'
import { baseComparison } from '~/utils/omp/pull-author'
import { publishedBranches } from '~/utils/omp/pull-create'
import type { PullTarget } from '~/utils/omp/pulls'
import type { Pull } from '~/utils/omp/repo'

const props = defineProps<{
  repo: Repo
  target: PullTarget
  pull: Pull
  busy: boolean
  allowed: boolean
  save: (base: string, sha: string, before: string, head: string) => Promise<boolean>
}>()
const emit = defineEmits<{ close: [] }>()
const names = ref<string[]>([])
const next = ref<string>()
const loading = ref(false)
const listError = ref('')
async function branches() {
  loading.value = true
  try {
    const page = await publishedBranches(props.repo.run, props.target.slug, next.value)
    names.value.push(...page.names.filter(b => b !== props.pull.baseRefName && (props.pull.isCrossRepository || b !== props.pull.headRefName)))
    next.value = page.next ?? undefined
    listError.value = ''
  }
  catch (e) { listError.value = errorText(e) }
  finally { loading.value = false }
}
onMounted(branches)
const selected = ref<string>()
const comparison = shallowRef<{ before: string, head: string, base: string, ahead_by: number, behind_by: number, files: { filename: string, additions: number, deletions: number }[] }>()
const failure = ref('')
let generation = 0
async function compare() {
  const run = ++generation
  comparison.value = undefined
  failure.value = ''
  const base = selected.value
  if (!base) return
  const { headRefOid: head, baseRefName: before } = props.pull
  try {
    if (base === before) throw new Error('This is already the base. Choose another branch.')
    const result = await baseComparison(props.repo.run, base, head)
    if (run === generation) comparison.value = { before, head, ...result }
  }
  catch (e) {
    if (run === generation) failure.value = errorText(e)
  }
}
watch([selected, () => props.pull.headRefOid, () => props.pull.baseRefName], compare)
async function confirm() {
  const c = comparison.value
  if (!c || !selected.value || props.busy || !props.allowed) return
  if (await props.save(selected.value, c.base, c.before, c.head)) emit('close')
  else {
    comparison.value = undefined
    failure.value = 'Couldn’t confirm the change. Refresh the comparison before trying again.'
  }
}
</script>

<template>
  <UModal
    open
    :title="`Change the base of ${target.slug}#${pull.number}?`"
    :description="`GitHub will compare ${pull.headRefName} with this branch instead of ${pull.baseRefName}. Some review comments may become outdated.`"
    :dismissible="!busy"
    :close="!busy"
    @update:open="on => !on && emit('close')"
  >
    <template #body>
      <div class="flex flex-col gap-3 text-sm wrap-anywhere">
        <USelectMenu
          v-model="selected"
          :items="names"
          aria-label="New base branch"
          placeholder="Select a base branch…"
          :disabled="busy"
          :loading="loading"
        />
        <p
          v-if="listError"
          class="text-error"
        >
          {{ listError }}
        </p>
        <UButton
          v-if="next || listError"
          :label="listError ? 'Retry branches' : 'More branches'"
          size="xs"
          variant="link"
          :disabled="busy || loading"
          @click="branches"
        />
        <p
          v-if="failure"
          class="text-error"
        >
          {{ failure }}
          <UButton
            label="Refresh comparison"
            size="xs"
            variant="link"
            @click="compare"
          />
        </p>
        <template v-else-if="comparison">
          <p>
            {{ pull.headRefName }} @ {{ comparison.head.slice(0, 10) }} → {{ selected }} @ {{ comparison.base.slice(0, 10) }} ·
            {{ comparison.ahead_by }} ahead, {{ comparison.behind_by }} behind · {{ comparison.files.length }} {{ comparison.files.length === 1 ? 'file' : 'files' }}
          </p>
          <p
            v-if="comparison.files.length === 300"
            class="text-warning"
          >
            GitHub shows only the first 300 files.
          </p>
          <ul class="max-h-64 overflow-y-auto text-xs">
            <li
              v-for="f in comparison.files"
              :key="f.filename"
            >
              {{ f.filename }} <span class="text-success">+{{ f.additions }}</span> <span class="text-error">−{{ f.deletions }}</span>
            </li>
          </ul>
        </template>
        <p
          v-else-if="selected"
          class="text-muted"
        >
          Comparing branches…
        </p>
        <UButton
          class="self-end"
          label="Change base"
          :disabled="busy || !allowed || !comparison"
          @click="confirm"
        />
      </div>
    </template>
  </UModal>
</template>
