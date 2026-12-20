<script setup lang="ts">
// One file's change in a sidebar tab of its own (plans/W49-more-in-tabs.md §3.2), opened with
// "Open in a tab" from Changes, a commit's files or a request's files. Where the change is in the
// working tree (not staged, or staged), its hunks can be staged, unstaged or thrown away as in
// Changes, and it reads again when the repository does.
import type { Session } from '~/composables/useSession'
import type { Repo } from '~/composables/useRepo'
import { errorText } from '~/utils/background'
import { discardQuestion, hunkPatch } from '~/utils/omp/git'
import type { GitDiff, HunkAction } from '~/utils/omp/git'

const props = defineProps<{ session: Session, bound?: Repo, where: DiffWhere, path: string, active: boolean }>()
const { repo: current, status } = sessionRepo(props.session)
const repo = props.bound ?? current

const working = computed(() => props.where === 'staged' || props.where === 'unstaged')
/** The file as the working tree lists it now, for a change there. */
const file = computed(() => {
  if (!working.value) return
  const s = status.value?.repo ? status.value : undefined
  return (props.where === 'staged' ? s?.staged : props.where === 'unstaged' ? s?.unstaged : undefined)?.find(f => f.path === props.path)
})
const diff = shallowRef<GitDiff>()
const note = ref('')

/** Output the bridge cuts (about 900 KB) is too large to draw. */
const CUT = 900_000
async function load(): Promise<void> {
  try {
    await repo.ready()
    if (working.value) {
      const f = file.value
      if (!f) {
        diff.value = undefined
        note.value = props.where === 'staged' ? 'Nothing of this file is staged now.' : 'Nothing of this file is left unstaged.'
        return
      }
      diff.value = await props.session.gitDiff(f, props.where === 'staged')
    }
    else if (props.where.startsWith('c:')) {
      const out = await repo.run.git(['show', '--format=', '--no-ext-diff', '-M', '--diff-merges=first-parent', props.where.slice(2), '--', props.path], repo.root.value)
      diff.value = out.length >= CUT ? { kind: 'tooLarge', bytes: out.length } : /^Binary files /m.test(out) ? { kind: 'binary' } : { kind: 'text', diff: out }
    }
    else {
      const patch = await repo.run.gh(['api', `repos/{owner}/{repo}/pulls/${props.where.slice(2)}/files`, '--paginate', '--jq', `.[] | select(.filename == ${JSON.stringify(props.path)}) | .patch // empty`])
      diff.value = patch.trim() ? { kind: 'text', diff: patch } : undefined
      if (!diff.value) note.value = 'GitHub doesn\'t give this file\'s change: it is binary or too large.'
    }
    note.value = diff.value ? '' : note.value
  }
  catch (e) {
    diff.value = undefined
    note.value = errorText(e)
  }
}
watch(() => props.active, on => on && void load(), { immediate: true })
// A change in the working tree moves with it: staged, unstaged, edited.
watch(() => (working.value ? JSON.stringify(file.value) : ''), () => props.active && working.value && void load())

const WHERE: Record<string, string> = { unstaged: 'Not staged', staged: 'Staged' }
const whereLine = computed(() => WHERE[props.where] ?? (props.where.startsWith('c:') ? `In commit ${props.where.slice(2, 9)}` : `In pull request #${props.where.slice(2)}`))
const dir = computed(() => props.path.slice(0, props.path.lastIndexOf('/') + 1))
const name = computed(() => props.path.slice(props.path.lastIndexOf('/') + 1))

// The hunk actions, as Changes offers them (W10): a rename's or an untracked file's diff has no
// hunk that applies on its own, so those go by the whole file, in Changes.
const actions = computed((): HunkAction[] => {
  const f = file.value
  if (!f || diff.value?.kind !== 'text' || f.kind === 'renamed' || f.kind === 'untracked') return []
  return props.where === 'staged' ? ['unstage'] : ['discard', 'stage']
})
const APPLY: Record<HunkAction, { cached?: boolean, reverse?: boolean }> = { stage: { cached: true }, unstage: { cached: true, reverse: true }, discard: { reverse: true } }
async function onHunk(a: HunkAction, index: number, changed: number): Promise<void> {
  const f = file.value
  const patch = diff.value?.kind === 'text' ? hunkPatch(diff.value.diff, index) : undefined
  if (!f || !patch) return
  if (a === 'discard' && !(await repo.ask(discardQuestion(f, changed)))) return
  await repo.act(`${a === 'discard' ? 'throw away' : a} the hunk`, () => props.session.gitApply(patch, APPLY[a]), { files: a === 'discard' })
}
</script>

<template>
  <div class="tab-pane">
    <div class="tab-top">
      <div class="flex flex-col gap-0.5">
        <p class="truncate text-base font-semibold text-highlighted">
          {{ name }}
        </p>
        <p class="truncate text-xs text-muted">
          {{ whereLine }}<template v-if="dir">
            · {{ dir }}
          </template>
        </p>
      </div>
    </div>
    <div
      v-fade-edges
      class="tab-scroll"
    >
      <GitDiff
        v-if="diff"
        :diff="diff"
        :actions="actions"
        :busy="repo.busy.value"
        @hunk="onHunk"
      />
      <p
        v-else-if="note"
        class="side-note"
      >
        {{ note }}
      </p>
      <USkeleton
        v-else
        class="h-24 w-full"
      />
    </div>
  </div>
</template>
