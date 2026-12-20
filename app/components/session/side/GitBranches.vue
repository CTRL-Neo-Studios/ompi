<script setup lang="ts">
// The branches and what to do with them (plans/W57-branch-dropdown.md, after plans/W33 §3.1),
// opened from the branch's name in the Git view's head and at the header's right. One field
// finds branches and actions: ↑ ↓ move, Enter switches or does it, → opens a branch's menu or a
// folded group, ← folds a group. The actions come first, then Recent, Local, Remote and Tags.
import LabelModal from '~/components/LabelModal.vue'
import type { Repo } from '~/composables/useRepo'
import { copyItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { branchRows, defaultFavourites, deleteBranchQuestion, diverged, nextOp, onRemote, recentBranches, remoteOf, updateArgs, worktreeFolder } from '~/utils/omp/repo'
import type { Branch, GroupId, HeadOp, ListAction, ListRow } from '~/utils/omp/repo'
import { baseName, sameFolder, tilde } from '~/utils/paths'

const props = defineProps<{ repo: Repo }>()
const emit = defineEmits<{ done: [] }>()
/** The list closes: something was chosen. */
let finished = false
function done(): void {
  finished = true
  emit('done')
}
const overlay = useOverlay()
const toast = useToast()
const ws = useWorkspaces()
const tabs = useTabs()
const repo = props.repo
const git = repo.run.git
const head = useHeadActions(repo)

const query = ref('')
const curName = computed(() => repo.cur.value?.name)
/** Checked out in another worktree: git won't switch to it here. */
const elsewhere = (b: Branch) => !!b.worktree && !b.current && !!repo.root.value && sameFolder(b.worktree) !== sameFolder(repo.root.value)

// Remembered on this computer: which groups are folded (Tags at first, W57.D4), and each
// repository's favourites, the default branch until the user picks (W57.D2).
const folded = useLocalStorage<Partial<Record<GroupId, boolean>>>('ompi:branch-groups-folded', { tag: true })
const favouritesByRepo = useLocalStorage<Record<string, string[]>>('ompi:branch-favourites', {})
const favourites = computed(() => favouritesByRepo.value[repo.root.value ?? ''] ?? defaultFavourites(repo.refs.value))
function toggleFavourite(b: Branch): void {
  const root = repo.root.value
  if (!root) return
  const now = favourites.value
  favouritesByRepo.value = { ...favouritesByRepo.value, [root]: now.includes(b.name) ? now.filter(n => n !== b.name) : [...now, b.name] }
}
/** git's own record of the branches switched to, read as the list opens. */
const recent = ref<string[]>([])
onMounted(() => void git(['reflog', '-n', '300', '--format=%gs']).then(out => (recent.value = recentBranches(out)), () => {}))

type Action = ListAction & { run: () => unknown }
const NEXT_ICON: Record<HeadOp, string> = { pull: 'i-lucide-arrow-down', push: 'i-lucide-arrow-up', publish: 'i-lucide-arrow-up', fetch: 'i-lucide-refresh-cw' }
const actions = computed((): Action[] => {
  const cur = repo.cur.value
  const next = nextOp(cur)
  const up = !!cur?.upstream && !cur.gone
  return [
    { id: 'next', label: next.label, icon: NEXT_ICON[next.op], always: true, run: () => head.DO[next.op]() },
    { id: 'commit', label: 'Commit…', icon: 'i-lucide-git-commit-horizontal', always: true, run: () => openGit('commit') },
    { id: 'new-branch', label: 'New branch…', icon: 'i-lucide-plus', always: true, run: () => newBranch() },
    { id: 'new-pull', label: 'New pull request…', icon: 'i-lucide-git-pull-request-create', always: true, run: () => openPull('new') },
    { id: 'new-worktree', label: 'New worktree…', icon: 'i-lucide-folder-git-2', always: true, run: () => newWorktree() },
    { id: 'revision', label: 'Check out a tag or revision…', icon: 'i-lucide-tag', words: 'commit hash', always: true, run: () => checkOutRevision() },
    // The rest of the head's menu, found by typing; the one the first row does is left out.
    ...([
      { id: 'fetch', label: 'Fetch', icon: 'i-lucide-refresh-cw', run: head.fetch },
      ...(cur?.upstream
        ? [
            { id: 'pull', label: 'Pull', icon: 'i-lucide-arrow-down', run: () => head.pull() },
            { id: 'pull-merge', label: 'Pull by merging', icon: 'i-lucide-git-merge', run: () => head.pull('--no-rebase') },
            { id: 'pull-rebase', label: 'Pull by rebasing', icon: 'i-lucide-git-pull-request-arrow', run: () => head.pull('--rebase') },
          ]
        : []),
      up ? { id: 'push', label: 'Push', icon: 'i-lucide-arrow-up', run: head.push } : { id: 'publish', label: 'Publish', icon: 'i-lucide-arrow-up', run: head.publish },
      { id: 'aside', label: 'Put my changes aside', icon: 'i-lucide-archive', words: 'stash', run: head.stash },
    ] as Action[]).filter(a => a.id !== next.op),
  ]
})

const rows = computed(() => branchRows({ branches: repo.refs.value.branches, actions: actions.value, query: query.value, folded: folded.value, favourites: favourites.value, recent: recent.value }))
const rowKey = (r: ListRow<Action>) => (r.kind === 'action' ? `a:${r.action.id}` : r.kind === 'group' ? `g:${r.id}` : `${r.group}:${r.branch.ref}`)

// The highlighted row, moved by keys and the pointer; the field keeps the focus.
const hi = ref(0)
const list = useTemplateRef<HTMLElement>('list')
const field = useTemplateRef<{ inputRef?: HTMLInputElement }>('field')
// Typed words most often name a branch: its first row is highlighted; groups don't fold then,
// so the keys pass over them.
watch(query, () => (hi.value = Math.max(0, rows.value.findIndex(r => r.kind === 'branch'))))
const stop = (r: ListRow<Action> | undefined) => !!r && !(query.value.trim() && r.kind === 'group')
function move(by: 1 | -1): void {
  let i = hi.value + by
  while (rows.value[i] && !stop(rows.value[i])) i += by
  if (rows.value[i]) hi.value = i
}
watch(rows, r => (hi.value = Math.min(hi.value, Math.max(0, r.length - 1))))
watch(hi, () => nextTick(() => list.value?.querySelector('[data-hi]')?.scrollIntoView({ block: 'nearest' })))
/** The branch row whose menu is open, by its row's key. */
const menuFor = ref<string>()
function fold(id: GroupId, on: boolean): void {
  folded.value = { ...folded.value, [id]: on }
}
function activate(r: ListRow<Action> | undefined): void {
  if (!r || repo.busy.value) return
  if (r.kind === 'group') return fold(r.id, !r.folded)
  if (r.kind === 'branch') return void switchTo(r.branch)
  done()
  void r.action.run()
}
function key(e: KeyboardEvent): void {
  const r = rows.value[hi.value]
  const input = e.target as HTMLInputElement
  if (e.key === 'ArrowDown') move(1)
  else if (e.key === 'ArrowUp') move(-1)
  else if (e.key === 'Enter') activate(r)
  // Left and right still move the caret inside what is typed.
  else if (e.key === 'ArrowRight' && input.selectionStart === query.value.length && r?.kind !== 'action') {
    if (r?.kind === 'branch') menuFor.value = rowKey(r)
    else if (r?.folded) fold(r.id, false)
  }
  else if (e.key === 'ArrowLeft' && input.selectionStart === 0 && r?.kind === 'group' && !r.folded) fold(r.id, true)
  else return
  e.preventDefault()
}
/** A menu closed: the field takes the keys again, unless the menu's choice closes the list (the
 *  focus would go back into a list on its way out, and from a dialog the choice opens). */
function menuClosed(e: Event): void {
  e.preventDefault()
  if (!finished) field.value?.inputRef?.focus()
}

const name = (title: string, initial = '', description?: string) => overlay.create(LabelModal, { destroyOnClose: true }).open({ title, initial, description, action: 'Create' }).result as Promise<string | undefined>
/** The local branch that follows a remote one, if there is. */
const follower = (b: Branch) => repo.refs.value.branches.find(l => l.kind === 'local' && l.upstream === b.name)

async function run(what: string, fn: () => Promise<unknown>, live?: string): Promise<boolean> {
  done()
  return repo.act(what, fn, { files: true, live })
}
/** What switches to a branch: a tag detached, a remote one by the local branch that follows it. */
function switchArgs(b: Branch): string[] {
  if (b.kind === 'tag') return ['switch', '--detach', b.ref]
  if (b.kind === 'remote') {
    const local = follower(b)
    return local ? ['switch', local.name] : ['switch', '--track', b.name]
  }
  return ['switch', b.name]
}
const shown = (b: Branch) => (b.kind === 'remote' ? onRemote(b) : b.name)
function switchTo(b: Branch): Promise<boolean> | undefined {
  if (b.current || elsewhere(b)) return
  return run(b.kind === 'tag' ? `check out ${b.name}` : `switch to ${shown(b)}`, () => git(switchArgs(b)))
}
/** Two steps, the second only when the first worked. */
async function switchAndRebase(b: Branch, onto: string): Promise<void> {
  if (await switchTo(b)) await repo.act(`rebase ${shown(b)} onto ${onto}`, () => git(['rebase', onto]), { files: true, live: `Rebasing ${shown(b)}` })
}
async function switchAndPull(b: Branch): Promise<void> {
  if (await switchTo(b)) await head.pull()
}
async function update(b: Branch): Promise<void> {
  done()
  if (b.current) return void head.pull()
  await repo.act(`update ${b.name}`, () => git(updateArgs(b)!).catch((e) => {
    // Update only moves a branch forward (W57.D6).
    throw diverged(e) ? new Error(`${b.name} and ${b.upstream} have both moved: switch to it and pull.`) : e
  }), { live: `Updating ${b.name}` })
}
async function newBranch(from?: Branch): Promise<void> {
  const n = await name(from ? `New branch from ${from.name}` : 'New branch', from?.kind === 'remote' ? `${onRemote(from)}-2` : '')
  if (n) await run(`make the branch ${n}`, () => git(['switch', '-c', n, ...(from ? [from.ref] : [])]))
}
/** A worktree beside the repository: on the branch itself when it is free, else on a new
 *  branch from it; then a session there, if asked (as a pull request's, W33). */
async function newWorktree(from?: Branch): Promise<void> {
  const root = repo.root.value
  if (!root) return
  done()
  const free = from?.kind === 'local' && !from.current && !from.worktree
  const n = await name(from ? `New worktree from ${from.name}` : 'New worktree', free ? from.name : '', 'A folder beside this one, named after the branch. A new branch name makes the branch too.')
  if (!n) return
  const cwd = worktreeFolder(root, n)
  const own = repo.refs.value.branches.some(b => b.kind === 'local' && b.name === n)
  const ok = await repo.act(`make a worktree for ${n}`, () => git(own ? ['worktree', 'add', cwd, n] : ['worktree', 'add', '-b', n, cwd, ...(from ? [from.ref] : [])]), { live: `Making a worktree for ${n}` })
  if (!ok) return
  toast.add({
    title: `${n} is checked out in a new worktree`,
    description: cwd,
    actions: [{ label: 'Open a session there', onClick: () => {
      const w = ws.byId(repo.session.target.workspaceId)
      if (w) tabs.openSession({ cwd, workspaceId: w.id, model: w.prefs.model })
    } }],
  })
}
async function checkOutRevision(): Promise<void> {
  const rev = await overlay.create(LabelModal, { destroyOnClose: true }).open({ title: 'Check out a tag or revision', description: 'A tag, a commit\'s hash, or anything git reads as one. It is checked out without a branch.', action: 'Check out' }).result as string | undefined
  if (rev) await repo.act(`check out ${rev}`, () => git(['switch', '--detach', rev]), { files: true })
}
async function rename(b: Branch): Promise<void> {
  done()
  const n = await overlay.create(LabelModal, { destroyOnClose: true }).open({ title: `Rename ${b.name}`, initial: b.name, action: 'Rename' }).result as string | undefined
  if (n && n !== b.name) await repo.act(`rename ${b.name}`, () => git(['branch', '-m', b.name, n]))
}
async function remove(b: Branch): Promise<void> {
  done()
  if (b.kind === 'remote') {
    if (await repo.ask(deleteBranchQuestion(b, 0))) await repo.act(`delete ${b.name}`, () => git(['push', remoteOf(b), '--delete', onRemote(b)]), { live: `Deleting ${b.name}` })
    return
  }
  // How many of its commits no other branch, local or remote, has: they go with it.
  const unique = Number(await git(['rev-list', '--count', b.ref, '--not', `--exclude=${b.name}`, '--branches', '--remotes']).catch(() => '0'))
  if (await repo.ask(deleteBranchQuestion(b, unique))) await repo.act(`delete ${b.name}`, () => git(['branch', '-D', b.name]))
}
async function push(b: Branch): Promise<void> {
  done()
  const remote = b.upstream ? b.upstream.slice(0, b.upstream.indexOf('/')) : await repo.remote()
  if (!remote) return void repo.report(`push ${b.name}`, new Error('This repository has no remote to push to.'))
  await repo.act(`push ${b.name}`, () => git(['push', ...(b.upstream ? [] : ['-u']), remote, b.name]), { live: `Pushing ${b.name}` })
}
function compare(b: Branch): void {
  done()
  repo.showHistory({ branch: `${curName.value ?? 'HEAD'}...${b.name}` })
  openView('git')
}

function menu(b: Branch): MenuItems {
  const cur = curName.value
  const onto = cur ?? 'HEAD'
  const away = elsewhere(b)
  const followed = b.kind === 'local' && !b.gone ? repo.refs.value.branches.find(r => r.kind === 'remote' && r.name === b.upstream) : undefined
  return [
    [
      ...(b.current
        ? [{ label: 'Show its history', icon: 'i-lucide-history', onSelect: () => (done(), repo.showHistory({ branch: 'current' }), openView('git')) }]
        : [{ label: b.kind === 'tag' ? 'Check it out' : 'Switch to it', icon: 'i-lucide-check', disabled: away, onSelect: () => void switchTo(b) }]),
      { label: 'New branch from it…', icon: 'i-lucide-git-branch-plus', onSelect: () => (done(), void newBranch(b)) },
      ...(b.current || b.kind === 'tag' || !cur ? [] : [{ label: `Switch to it and rebase onto ${cur}`, icon: 'i-lucide-git-pull-request-arrow', disabled: away, onSelect: () => void switchAndRebase(b, cur) }]),
      ...(!b.current && updateArgs(b) ? [{ label: 'Switch to it and pull', icon: 'i-lucide-arrow-down', disabled: away, onSelect: () => void switchAndPull(b) }] : []),
    ],
    b.current
      ? []
      : [
          { label: `Compare with ${onto}`, icon: 'i-lucide-git-compare', onSelect: () => compare(b) },
          { label: 'Show what differs from the working tree', icon: 'i-lucide-file-diff', onSelect: () => (done(), openView('compare', b.ref)) },
        ],
    b.current || b.kind === 'tag' || !cur
      ? []
      : [
          { label: `Merge into ${cur}`, icon: 'i-lucide-git-merge', onSelect: () => void run(`merge ${b.name} into ${cur}`, () => git(['merge', '--no-edit', b.ref]), `Merging ${b.name}`) },
          { label: `Rebase ${cur} onto it`, icon: 'i-lucide-git-pull-request-arrow', onSelect: () => void run(`rebase ${cur} onto ${b.name}`, () => git(['rebase', b.ref]), `Rebasing ${cur}`) },
        ],
    [
      { label: 'New worktree from it…', icon: 'i-lucide-folder-git-2', onSelect: () => void newWorktree(b) },
      ...(updateArgs(b) ? [{ label: 'Update', icon: 'i-lucide-refresh-cw', disabled: away, onSelect: () => void update(b) }] : []),
      ...(b.kind === 'local' ? [{ label: 'Push', icon: 'i-lucide-arrow-up', onSelect: () => void push(b) }] : []),
      ...(followed ? [{ label: `Follows ${followed.name}`, icon: 'i-lucide-cloud', children: menu(followed) }] : []),
    ],
    [
      ...(b.kind === 'tag' ? [] : [{ label: favourites.value.includes(b.name) ? 'Remove from favourites' : 'Add to favourites', icon: 'i-lucide-star', onSelect: () => toggleFavourite(b) }]),
      ...(b.kind === 'local' ? [{ label: 'Rename…', icon: 'i-lucide-pencil', onSelect: () => void rename(b) }] : []),
      copyItem('Copy name', shown(b)),
    ],
    b.current || b.kind === 'tag' ? [] : [{ label: b.kind === 'remote' ? 'Delete on the remote…' : 'Delete…', icon: 'i-lucide-trash', color: 'error' as const, onSelect: () => void remove(b) }],
  ].filter(g => g.length)
}
const mark = (r: Extract<ListRow, { kind: 'branch' }>) => (r.branch.current ? 'i-lucide-check' : r.favourite ? 'i-lucide-star' : r.branch.kind === 'tag' ? 'i-lucide-tag' : r.branch.kind === 'remote' ? 'i-lucide-cloud' : 'i-lucide-git-branch')
</script>

<template>
  <div class="flex w-96 flex-col gap-1 p-2">
    <div
      v-if="repo.root.value"
      class="flex items-center gap-1.5 px-1.5 py-1 text-xs text-muted"
      :title="repo.root.value"
    >
      <UIcon
        name="i-lucide-folder-git-2"
        class="size-3.5 shrink-0"
      />
      <span class="min-w-0 [overflow-wrap:anywhere]">{{ tilde(repo.root.value, ws.home.value) }}</span>
    </div>
    <UInput
      ref="field"
      v-model="query"
      placeholder="Find a branch or an action"
      aria-label="Find a branch or an action"
      icon="i-lucide-search"
      size="sm"
      autofocus
      role="combobox"
      aria-controls="branch-rows"
      :aria-activedescendant="rows[hi] ? `branch-row-${hi}` : undefined"
      @keydown="key"
    />
    <div
      id="branch-rows"
      ref="list"
      class="list"
      role="listbox"
      aria-label="Branches and actions"
    >
      <template
        v-for="(r, i) in rows"
        :key="rowKey(r)"
      >
        <button
          v-if="r.kind === 'action'"
          :id="`branch-row-${i}`"
          type="button"
          role="option"
          class="row pick action"
          :class="{ hi: i === hi }"
          :data-hi="i === hi || undefined"
          :aria-selected="i === hi"
          :disabled="repo.busy.value"
          @mousemove="hi = i"
          @click="activate(r)"
        >
          <UIcon
            :name="r.action.icon"
            class="size-3.5 shrink-0 text-dimmed"
          />
          {{ r.action.label }}
        </button>
        <button
          v-else-if="r.kind === 'group'"
          :id="`branch-row-${i}`"
          type="button"
          role="option"
          class="row pick group side-sec"
          :class="{ hi: i === hi }"
          :data-hi="i === hi || undefined"
          :aria-selected="i === hi"
          :aria-expanded="!r.folded"
          @mousemove="hi = i"
          @click="activate(r)"
        >
          <UIcon
            :name="r.folded ? 'i-lucide-chevron-right' : 'i-lucide-chevron-down'"
            class="size-3 shrink-0"
          />
          <span>{{ r.title }}<span
            v-if="r.folded"
            class="num"
          > · {{ r.count }}</span></span>
        </button>
        <div
          v-else
          :id="`branch-row-${i}`"
          v-menu="() => menu(r.branch)"
          role="option"
          class="row"
          :class="{ hi: i === hi }"
          :data-hi="i === hi || undefined"
          :aria-selected="i === hi"
          @mousemove="hi = i"
        >
          <button
            type="button"
            class="pick ps-5!"
            tabindex="-1"
            :title="elsewhere(r.branch) ? `Checked out in ${r.branch.worktree}` : r.branch.subject"
            :disabled="repo.busy.value || elsewhere(r.branch)"
            @click="switchTo(r.branch)"
          >
            <UIcon
              :name="mark(r)"
              class="size-3.5 shrink-0"
              :class="r.branch.current ? 'text-primary' : r.favourite ? 'text-highlighted' : 'text-dimmed'"
            />
            <span
              class="min-w-0 shrink truncate"
              :class="{ 'font-medium text-highlighted': r.branch.current }"
            >{{ r.branch.name }}</span>
            <span
              v-if="elsewhere(r.branch)"
              class="shrink-0 truncate text-xs text-dimmed"
            >in {{ baseName(r.branch.worktree!) }}</span>
            <span
              v-else-if="r.branch.ahead || r.branch.behind"
              class="num shrink-0 text-xs text-muted"
            >{{ r.branch.ahead ? `↑${r.branch.ahead}` : '' }}{{ r.branch.ahead && r.branch.behind ? ' ' : '' }}{{ r.branch.behind ? `↓${r.branch.behind}` : '' }}</span>
            <span
              v-else-if="r.branch.gone"
              class="shrink-0 text-xs text-dimmed"
            >gone</span>
            <span
              v-if="r.branch.upstream && !r.branch.gone"
              class="ms-auto min-w-0 truncate ps-2 text-xs text-dimmed"
            >{{ r.branch.upstream }}</span>
          </button>
          <UDropdownMenu
            :open="menuFor === rowKey(r)"
            :items="menu(r.branch)"
            :content="{ align: 'start', side: 'right', onCloseAutoFocus: menuClosed }"
            @update:open="on => (menuFor = on ? rowKey(r) : undefined)"
          >
            <UButton
              icon="i-lucide-chevron-right"
              size="xs"
              variant="ghost"
              color="neutral"
              class="acts"
              tabindex="-1"
              :aria-label="`More for ${r.branch.name}`"
            />
          </UDropdownMenu>
        </div>
      </template>
      <p
        v-if="!rows.length"
        class="side-note px-2 py-1"
      >
        Nothing matches.
      </p>
    </div>
  </div>
</template>

<style scoped>
.list { max-height: min(60vh, 520px); overflow-y: auto; }
.row { display: flex; width: 100%; align-items: center; border-radius: 6px; font-size: 13px; color: var(--ui-text); }
.row.hi { background: var(--ui-bg-elevated); }
.pick { display: flex; flex: 1; min-width: 0; align-items: center; gap: 8px; padding: 3px 8px; text-align: left; }
.pick:disabled { cursor: default; }
.group { margin: 0; padding-block: 5px 3px; }
/* The actions end with a hairline above the first group. */
.action + .group { margin-top: 4px; border-top: 1px solid var(--ui-border); border-radius: 0; }
.acts { color: var(--ui-text-dimmed); }
</style>
