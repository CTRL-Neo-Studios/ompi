<script setup lang="ts">
// The branches, opened from the branch's name in the Git view's head (plans/W33-git-window.md
// §3.1 "Branches", §3.2): a box that narrows the list, New branch…, then Local, Remote and Tags.
// A click switches to a branch; the rest is each branch's menu (right-click, or its ⋯).
import LabelModal from '~/components/LabelModal.vue'
import type { Repo } from '~/composables/useRepo'
import { copyItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { deleteBranchQuestion, onRemote, remoteOf } from '~/utils/omp/repo'
import type { Branch } from '~/utils/omp/repo'
import { baseName, sameFolder } from '~/utils/paths'

const props = defineProps<{ repo: Repo }>()
const emit = defineEmits<{ done: [] }>()
const overlay = useOverlay()
const repo = props.repo
const git = repo.run.git

const query = ref('')
const groups = computed(() => {
  const q = query.value.trim().toLowerCase()
  const all = repo.refs.value.branches.filter(b => !q || b.name.toLowerCase().includes(q))
  return [
    { title: 'Local', kind: 'local', list: all.filter(b => b.kind === 'local') },
    { title: 'Remote', kind: 'remote', list: all.filter(b => b.kind === 'remote') },
    { title: 'Tags', kind: 'tag', list: all.filter(b => b.kind === 'tag').sort((a, b) => b.date - a.date) },
  ].filter(g => g.list.length)
})
const curName = computed(() => repo.cur.value?.name)
/** Checked out in another worktree: git won't switch to it here. */
const elsewhere = (b: Branch) => !!b.worktree && !b.current && !!repo.root.value && sameFolder(b.worktree) !== sameFolder(repo.root.value)

const name = (title: string, initial = '') => overlay.create(LabelModal, { destroyOnClose: true }).open({ title, initial, action: 'Create' }).result as Promise<string | undefined>
/** The local branch that follows a remote one, if there is. */
const follower = (b: Branch) => repo.refs.value.branches.find(l => l.kind === 'local' && l.upstream === b.name)

async function run(what: string, fn: () => Promise<unknown>, live?: string): Promise<void> {
  emit('done')
  await repo.act(what, fn, { files: true, live })
}
function switchTo(b: Branch): Promise<void> | undefined {
  if (b.current) return
  if (b.kind === 'tag') return run(`check out ${b.name}`, () => git(['switch', '--detach', b.ref]))
  if (b.kind === 'remote') {
    const local = follower(b)
    return run(`switch to ${onRemote(b)}`, () => git(local ? ['switch', local.name] : ['switch', '--track', b.name]))
  }
  return run(`switch to ${b.name}`, () => git(['switch', b.name]))
}
async function newBranch(from?: Branch): Promise<void> {
  const n = await name(from ? `New branch from ${from.name}` : 'New branch', from?.kind === 'remote' ? `${onRemote(from)}-2` : '')
  if (n) await run(`make the branch ${n}`, () => git(['switch', '-c', n, ...(from ? [from.ref] : [])]))
}
async function rename(b: Branch): Promise<void> {
  emit('done')
  const n = await overlay.create(LabelModal, { destroyOnClose: true }).open({ title: `Rename ${b.name}`, initial: b.name, action: 'Rename' }).result as string | undefined
  if (n && n !== b.name) await repo.act(`rename ${b.name}`, () => git(['branch', '-m', b.name, n]))
}
async function remove(b: Branch): Promise<void> {
  emit('done')
  if (b.kind === 'remote') {
    if (await repo.ask(deleteBranchQuestion(b, 0))) await repo.act(`delete ${b.name}`, () => git(['push', remoteOf(b), '--delete', onRemote(b)]), { live: `Deleting ${b.name}` })
    return
  }
  // How many of its commits no other branch, local or remote, has: they go with it.
  const unique = Number(await git(['rev-list', '--count', b.ref, '--not', `--exclude=${b.name}`, '--branches', '--remotes']).catch(() => '0'))
  if (await repo.ask(deleteBranchQuestion(b, unique))) await repo.act(`delete ${b.name}`, () => git(['branch', '-D', b.name]))
}
async function push(b: Branch): Promise<void> {
  emit('done')
  const remote = b.upstream ? b.upstream.slice(0, b.upstream.indexOf('/')) : await repo.remote()
  if (!remote) return void repo.report(`push ${b.name}`, new Error('This repository has no remote to push to.'))
  await repo.act(`push ${b.name}`, () => git(['push', ...(b.upstream ? [] : ['-u']), remote, b.name]), { live: `Pushing ${b.name}` })
}
function compare(b: Branch): void {
  emit('done')
  repo.showHistory({ branch: `${curName.value ?? 'HEAD'}...${b.name}` })
}

function menu(b: Branch): MenuItems {
  const cur = curName.value
  const onto = cur ?? 'HEAD'
  return [
    [
      ...(b.current
        ? [{ label: 'Show its history', icon: 'i-lucide-history', onSelect: () => (emit('done'), repo.showHistory({ branch: 'current' })) }]
        : [{ label: b.kind === 'tag' ? 'Check it out' : 'Switch to it', icon: 'i-lucide-check', disabled: elsewhere(b), onSelect: () => void switchTo(b) }]),
      { label: 'New branch from it…', icon: 'i-lucide-git-branch-plus', onSelect: () => (emit('done'), void newBranch(b)) },
    ],
    b.current || b.kind === 'tag' || !cur
      ? []
      : [
          { label: `Merge into ${cur}`, icon: 'i-lucide-git-merge', onSelect: () => void run(`merge ${b.name} into ${cur}`, () => git(['merge', '--no-edit', b.ref]), `Merging ${b.name}`) },
          { label: `Rebase ${cur} onto it`, icon: 'i-lucide-git-pull-request-arrow', onSelect: () => void run(`rebase ${cur} onto ${b.name}`, () => git(['rebase', b.ref]), `Rebasing ${cur}`) },
        ],
    b.current ? [] : [{ label: `Compare with ${onto}`, icon: 'i-lucide-git-compare', onSelect: () => compare(b) }],
    [
      ...(b.kind === 'local' ? [{ label: 'Push', icon: 'i-lucide-arrow-up', onSelect: () => void push(b) }, { label: 'Rename…', icon: 'i-lucide-pencil', onSelect: () => void rename(b) }] : []),
      copyItem('Copy name', b.kind === 'remote' ? onRemote(b) : b.name),
    ],
    b.current || b.kind === 'tag' ? [] : [{ label: b.kind === 'remote' ? 'Delete on the remote…' : 'Delete…', icon: 'i-lucide-trash', color: 'error' as const, onSelect: () => void remove(b) }],
  ].filter(g => g.length)
}
</script>

<template>
  <div class="flex w-72 flex-col gap-1 p-2">
    <UInput
      v-model="query"
      placeholder="Find a branch"
      aria-label="Find a branch"
      size="sm"
      autofocus
    />
    <button
      type="button"
      class="row pick"
      :disabled="repo.busy.value"
      @click="emit('done'); newBranch()"
    >
      <UIcon
        name="i-lucide-plus"
        class="size-3.5 shrink-0 text-dimmed"
      />
      New branch…
    </button>
    <div class="list">
      <section
        v-for="g in groups"
        :key="g.kind"
      >
        <p class="side-sec mt-1.5 mb-0.5! px-2">
          {{ g.title }}<span
            v-if="g.kind === 'tag'"
            class="num"
          > · {{ g.list.length }}</span>
        </p>
        <div
          v-for="b in g.list"
          :key="b.ref"
          v-menu="() => menu(b)"
          class="row"
        >
          <button
            type="button"
            class="pick"
            :title="elsewhere(b) ? `Checked out in ${b.worktree}` : b.subject"
            :disabled="repo.busy.value || elsewhere(b)"
            @click="switchTo(b)"
          >
            <UIcon
              :name="b.current ? 'i-lucide-check' : b.kind === 'tag' ? 'i-lucide-tag' : b.kind === 'remote' ? 'i-lucide-cloud' : 'i-lucide-git-branch'"
              class="size-3.5 shrink-0"
              :class="b.current ? 'text-primary' : 'text-dimmed'"
            />
            <span
              class="min-w-0 flex-1 truncate"
              :class="{ 'font-medium text-highlighted': b.current }"
            >{{ b.name }}</span>
            <span
              v-if="elsewhere(b)"
              class="shrink-0 truncate text-xs text-dimmed"
            >in {{ baseName(b.worktree!) }}</span>
            <span
              v-else-if="b.ahead || b.behind"
              class="num shrink-0 text-xs text-muted"
            >{{ b.ahead ? `↑${b.ahead}` : '' }}{{ b.ahead && b.behind ? ' ' : '' }}{{ b.behind ? `↓${b.behind}` : '' }}</span>
            <span
              v-else-if="b.gone"
              class="shrink-0 text-xs text-dimmed"
            >gone</span>
          </button>
          <UDropdownMenu
            :items="menu(b)"
            :content="{ align: 'start', side: 'right' }"
          >
            <UButton
              icon="i-lucide-ellipsis"
              size="xs"
              variant="ghost"
              color="neutral"
              class="acts"
              :aria-label="`More for ${b.name}`"
            />
          </UDropdownMenu>
        </div>
      </section>
      <p
        v-if="!groups.length"
        class="side-note px-2 py-1"
      >
        No branch matches.
      </p>
    </div>
  </div>
</template>

<style scoped>
.list { max-height: min(60vh, 480px); overflow-y: auto; }
.row { display: flex; align-items: center; border-radius: 6px; font-size: 13px; color: var(--ui-text); }
.row:hover, .row:focus-within { background: var(--ui-bg-elevated); }
.pick { display: flex; flex: 1; min-width: 0; align-items: center; gap: 8px; padding: 3px 8px; text-align: left; }
.pick:disabled { cursor: default; }
.acts { visibility: hidden; }
.row:hover .acts, .row:focus-within .acts, .acts[data-state="open"] { visibility: visible; }
</style>
