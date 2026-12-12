<script setup lang="ts">
// The Git view's head, over all three parts (plans/W33-git-window.md §3.2): the branch, which
// opens the branches, and what it follows; one button for the one thing there is to do next
// (Pull 1, Push 2, Publish, Fetch), the rest in its menu; under it where the branch stands, its
// pull request, and what W10 says (a merge in progress, a detached commit, a worktree of…).
import GitBranches from './GitBranches.vue'
import ConfirmModal from '~/components/ConfirmModal.vue'
import LabelModal from '~/components/LabelModal.vue'
import type { Repo } from '~/composables/useRepo'
import type { GitStatus } from '~/utils/omp/git'
import { standing } from '~/utils/omp/git'
import { checksLine, checksOf, forcePushQuestion, nextOp, tracking } from '~/utils/omp/repo'
import type { HeadOp } from '~/utils/omp/repo'
import { baseName } from '~/utils/paths'
import { shortAgo } from '~/utils/sessions'

/** `ask`: the palette's Fetch, Pull, Push, Switch branch… or New branch… (`openGit`). */
const props = defineProps<{ repo: Repo, status: Extract<GitStatus, { repo: true }>, ask?: { what: string, seq: number } }>()
const toast = useToast()
const overlay = useOverlay()
const repo = props.repo
const git = repo.run.git

const branchesOpen = ref(false)
const cur = repo.cur
const name = computed(() => props.status.branch ?? (props.status.head ? props.status.head.slice(0, 7) : 'no commits yet'))
const next = computed(() => nextOp(cur.value))

const fetch = () => repo.act('fetch', () => git(['fetch', '--all', '--prune']), { live: 'Fetching' })
/** Pull. When both sides moved and git isn't set to merge or rebase, git refuses to guess
 *  (D6): ask which, in words, before running it. */
async function pull(how?: '--no-rebase' | '--rebase'): Promise<void> {
  const b = cur.value
  if (!how && b?.ahead && b.behind && !(await git(['config', '--get', 'pull.rebase']).catch(() => '')) && !(await git(['config', '--get', 'pull.ff']).catch(() => ''))) {
    const way = await overlay.create(ConfirmModal, { destroyOnClose: true }).open({
      title: `${b.name} and ${b.upstream} have both moved`,
      description: `${b.ahead === 1 ? '1 commit' : `${b.ahead} commits`} here, ${b.behind === 1 ? '1 commit' : `${b.behind} commits`} there. Merging joins them with a merge commit; rebasing puts yours after theirs.`,
      action: 'Pull by merging',
      other: 'Pull by rebasing',
      safe: true,
    }).result
    if (!way) return
    how = way === 'other' ? '--rebase' : '--no-rebase'
  }
  await repo.act(`pull into ${name.value}`, () => git(['pull', ...(how ? [how] : [])]), { files: true, live: `Pulling into ${name.value}` })
}
const push = () => repo.act(`push ${name.value}`, () => git(['push']), { live: `Pushing ${name.value}` })
async function publish(): Promise<void> {
  const b = cur.value
  if (!b) return
  const remote = await repo.remote().catch(() => undefined)
  if (!remote) return void toast.add({ title: `Couldn't publish ${b.name}`, description: 'This repository has no remote to push to.', color: 'error' })
  await repo.act(`publish ${b.name}`, () => git(['push', '-u', remote, b.name]), { live: `Publishing ${b.name}` })
}
async function forcePush(): Promise<void> {
  const b = cur.value
  if (!b?.upstream) return
  // D7: never the repository's default branch, and only with lease.
  if (b.upstream.endsWith(`/${repo.refs.value.defaultBranch}`)) {
    return void toast.add({ title: `ompi doesn't replace ${b.upstream}`, description: 'It is the repository\'s default branch: pull, then push.', color: 'warning' })
  }
  if (await repo.ask(forcePushQuestion(b))) await repo.act(`push ${b.name}`, () => git(['push', '--force-with-lease']), { live: `Pushing ${b.name}` })
}
const stash = () => repo.act('put the changes aside', () => git(['stash', 'push', '--include-untracked']), { files: true })
const DO: Record<HeadOp, () => Promise<unknown>> = { fetch, pull: () => pull(), push, publish }
async function newBranch(): Promise<void> {
  const n = await overlay.create(LabelModal, { destroyOnClose: true }).open({ title: 'New branch', description: `From ${name.value}; ompi switches to it.`, action: 'Create' }).result as string | undefined
  if (n) await repo.act(`make the branch ${n}`, () => git(['switch', '-c', n]), { files: true })
}
watch(() => props.ask?.seq, () => {
  // Each request once, though the head mounts again when the repository is read anew.
  if (!props.ask || props.ask.seq <= repo.asked.seq) return
  repo.asked.seq = props.ask.seq
  const w = props.ask.what
  if (w === 'branches') branchesOpen.value = true
  else if (w === 'new-branch') void newBranch()
  else if (w === 'fetch') void fetch()
  else if (w === 'pull') void pull()
  else if (w === 'push') void (cur.value?.upstream && !cur.value.gone ? push() : publish())
}, { immediate: true })

const fetched = computed(() => (props.status.fetchedAt ? `Fetched ${shortAgo(props.status.fetchedAt) === 'now' ? 'just now' : `${shortAgo(props.status.fetchedAt)} ago`}` : 'Never fetched'))
const changed = computed(() => props.status.staged.length + props.status.unstaged.length)
const menu = computed(() => [
  [{ label: fetched.value, type: 'label' as const }],
  [
    { label: 'Fetch', icon: 'i-lucide-refresh-cw', onSelect: () => void fetch() },
    { label: 'Pull', icon: 'i-lucide-arrow-down', disabled: !cur.value?.upstream, onSelect: () => void pull() },
    { label: 'Pull by merging', icon: 'i-lucide-git-merge', disabled: !cur.value?.upstream, onSelect: () => void pull('--no-rebase') },
    { label: 'Pull by rebasing', icon: 'i-lucide-git-pull-request-arrow', disabled: !cur.value?.upstream, onSelect: () => void pull('--rebase') },
  ],
  [
    cur.value?.upstream && !cur.value.gone
      ? { label: 'Push', icon: 'i-lucide-arrow-up', onSelect: (): void => void push() }
      : { label: 'Publish', icon: 'i-lucide-arrow-up', disabled: !cur.value, onSelect: (): void => void publish() },
    { label: 'Push, replacing what is there…', icon: 'i-lucide-arrow-up-from-line', color: 'error' as const, disabled: !cur.value?.upstream || cur.value.gone, onSelect: (): void => void forcePush() },
  ],
  [{ label: 'Put my changes aside', icon: 'i-lucide-archive', disabled: !changed.value, onSelect: () => void stash() }],
])

const pr = computed(() => {
  const p = repo.branchPull.value
  if (!p) return undefined
  const state = p.isDraft ? 'draft' : p.state.toLowerCase()
  return { n: p.number, text: [`#${p.number} ${state}`, p.state === 'OPEN' ? checksLine(checksOf(p.statusCheckRollup)) : undefined].filter(Boolean).join(', ') }
})
const line = computed(() => [props.status.operation || props.status.detached || !props.status.head ? undefined : tracking(cur.value), standing(props.status)].filter(Boolean).join(' · '))
</script>

<template>
  <div class="flex flex-col gap-0.5">
    <div class="flex items-center gap-1.5">
      <UPopover
        v-model:open="branchesOpen"
        :content="{ align: 'start' }"
      >
        <button
          type="button"
          class="branch"
          :title="`${name}: the branches`"
        >
          <UIcon
            name="i-lucide-git-branch"
            class="size-3.5 shrink-0 text-dimmed"
          />
          <span class="truncate font-medium text-highlighted">{{ name }}</span>
          <UIcon
            name="i-lucide-chevron-down"
            class="size-3 shrink-0 text-dimmed"
          />
        </button>
        <template #content>
          <GitBranches
            :repo="repo"
            @done="branchesOpen = false"
          />
        </template>
      </UPopover>
      <span
        v-if="cur?.upstream"
        class="min-w-0 truncate text-xs text-dimmed"
      >→ {{ cur.upstream }}</span>
      <UFieldGroup
        size="xs"
        class="ms-auto shrink-0"
      >
        <UButton
          :label="next.label"
          color="neutral"
          variant="outline"
          :loading="repo.busy.value && !!repo.session.gitWork.value"
          :disabled="repo.busy.value"
          @click="DO[next.op]()"
        />
        <UDropdownMenu
          :items="menu"
          :content="{ align: 'end' }"
        >
          <UButton
            icon="i-lucide-chevron-down"
            color="neutral"
            variant="outline"
            aria-label="Fetch, pull and push"
            :disabled="repo.busy.value"
          />
        </UDropdownMenu>
      </UFieldGroup>
    </div>
    <p
      v-if="line || pr"
      class="side-note"
    >
      {{ line }}<template v-if="line && pr">
        ·
      </template><button
        v-if="pr"
        type="button"
        class="hover:text-highlighted"
        @click="repo.openPull(pr.n)"
      >
        {{ pr.text }}
      </button>
    </p>
    <p
      v-if="status.worktreeOf"
      class="side-note truncate"
      :title="status.worktreeOf"
    >
      A worktree of {{ baseName(status.worktreeOf) }}
    </p>
  </div>
</template>

<style scoped>
.branch { display: flex; min-width: 0; align-items: center; gap: 6px; padding: 1px 4px; margin: -1px -4px; border-radius: 6px; font-size: 13px; }
.branch:hover { background: var(--ui-bg-elevated); }
.branch:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 1px; }
</style>
