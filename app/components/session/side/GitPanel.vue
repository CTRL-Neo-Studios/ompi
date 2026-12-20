<script setup lang="ts">
// The Git view (plans/W10-git.md §3.1–3.2, plans/W33-git-window.md §3.2): the repository around
// this session's folder, or around another of its project's folders, picked at the top when
// several are repositories (plans/W56-projects.md §3.6). A head over everything (the branch, what
// to pull and push), then three
// parts: Changes (the commit box, the staged files and the rest, a file's diff, stashes,
// worktrees, a merge that stopped), History and Pull requests. Reference: shown when asked for,
// and read again when it opens, after a turn, when the session's changes move, when ompi comes
// back to the front, and after each action in it.
import ConfirmModal from '~/components/ConfirmModal.vue'
import type { Session } from '~/composables/useSession'
import type { GitPart } from '~/composables/useRepo'
import { errorText } from '~/utils/background'
import { copyItem, revealItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { discardQuestion, fileNote, hunkPatch, removeWorktreeQuestion } from '~/utils/omp/git'
import type { GitDiff, GitFile, HunkAction, Worktree } from '~/utils/omp/git'
import { STASH_FORMAT, dropStashQuestion, operationArgs, parseStashes, takeSide } from '~/utils/omp/repo'
import { reviewArgs } from '~/utils/omp/review'
import type { Stash } from '~/utils/omp/repo'
import { baseName, inside, join, sameFolder, tilde } from '~/utils/paths'
import { shortAgo } from '~/utils/sessions'

/** `ask`: what the palette or another view asked of the Git view (`openGit`). */
const props = defineProps<{ session: Session, pick?: { path: string, lines?: [number, number], seq: number }, ask?: { what: string, seq: number } }>()
const emit = defineEmits<{ reveal: [entryId: string] }>()
const overlay = useOverlay()
const toast = useToast()
const ui = useUi()

const { repo: r, status, readers } = sessionRepo(props.session)
const error = ref('')
const loading = ref(false)

/** The project's folders that are repositories (W56.D5), with their branch and changes, read
 *  with every folder's state (plans/W66 §3.5): the picker shows when there is a choice. */
const F = useFolders(props.session)
const readFolders = () => void (F.several.value && props.session.handle.value !== undefined && F.read())
watch(() => [JSON.stringify(F.paths.value), props.session.handle.value] as const, readFolders, { immediate: true })
const repoStates = computed(() => (F.several.value ? (F.states.value ?? []).filter(s => s.repo) : []))
const repoFolders = computed(() => repoStates.value.map(s => s.path))
const folderShown = computed(() => props.session.gitFolder.value ?? props.session.target.cwd)
const changedNote = (n: number) => (n ? ` · ${n} changed` : '')
/** The other repositories with changes, said under Changes (plans/W66 §3.5). */
const alsoChanged = computed(() => F.repos.value.filter(s => s.repo!.files.length && sameFolder(s.path) !== sameFolder(folderShown.value)))
async function pickFolder(path: string): Promise<void> {
  try {
    await props.session.setGitFolder(path === props.session.target.cwd ? undefined : path)
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t show that repository', description: errorText(e), color: 'error' })
  }
}
// Another repository, however it was chosen (here, the header's list, a folder's menu): its
// GitHub, branch's request and chosen file are read afresh.
watch(props.session.gitFolder, () => {
  githubRead = false
  status.value = r.github.value = r.branchPull.value = r.me.value = undefined
  r.refs.value = { branches: [] }
  chosen.value = diff.value = undefined
  void load()
})
const repo = computed(() => (status.value?.repo ? status.value : undefined))
// This view's read is the repository's read after an action, while it is mounted.
readers.add(load)
onUnmounted(() => readers.delete(load))
/** The commit box sits at the foot, outside the scrolled part, on Changes (W45). */
const docked = computed(() => props.session.caps.value.git && !error.value && !!repo.value && r.part.value === 'changes')
/** A file row's height: the lists render only the rows in view (`VirtualRows`). */
const ROW = 24
/** Staged and Changes folded by the user, by title. */
const folded = ref<Record<string, boolean>>({})

/** The file shown under the lists, and from which list. */
const chosen = ref<{ path: string, staged: boolean }>()
const chosenFile = computed(() => {
  const c = chosen.value
  return c && (c.staged ? repo.value?.staged : repo.value?.unstaged)?.find(f => f.path === c.path)
})
const diff = ref<GitDiff>()
const diffError = ref('')

/** A read asked for while one runs; it runs when that one ends, so an action's result shows. */
let again = false
/** GitHub is read once the repository is known: about a second a call (W33 §2.3). */
let githubRead = false
function refreshGit() {
  githubRead = false
  r.tick.value++
  void load()
}
async function load(): Promise<void> {
  if (!props.session.caps.value.git || props.session.handle.value === undefined) return
  if (loading.value) {
    again = true
    return
  }
  loading.value = true
  try {
    const folder = folderShown.value
    const next = await props.session.gitStatus()
    if (folder !== folderShown.value) return
    status.value = next
    worktrees.value = next.repo ? await props.session.gitWorktrees().then(r => r.worktrees, () => []) : []
    if (folder !== folderShown.value) return
    if (next.repo) {
      await Promise.all([r.loadRefs(), loadStashes()]).catch(() => {})
      if (folder !== folderShown.value) return
      if (!githubRead) {
        githubRead = true
        void r.loadGithub()
      }
    }
    error.value = ''
    readFolders()
    const still = chosenFile.value
    if (still) await show(still, chosen.value!.staged)
    else chosen.value = diff.value = undefined
  }
  catch (e) {
    error.value = errorText(e)
  }
  finally {
    loading.value = false
    if (again) {
      again = false
      void load()
    }
  }
}
watch([() => props.session.settled.value, () => props.session.caps.value.git, () => props.session.changes.value], () => void load(), { immediate: true })
useEventListener(window, 'focus', () => void load())
// The head names the branch's pull request: read it again when the branch changes.
watch(() => r.cur.value?.name, () => void r.loadBranchPull())

async function show(f: GitFile, staged: boolean): Promise<void> {
  chosen.value = { path: f.path, staged }
  try {
    diff.value = await props.session.gitDiff(f, staged)
    diffError.value = ''
  }
  catch (e) {
    diff.value = undefined
    diffError.value = errorText(e)
  }
}
const toggle = (f: GitFile, staged: boolean) => (chosen.value?.path === f.path && chosen.value.staged === staged ? (chosen.value = diff.value = undefined) : void show(f, staged))

/** An action on the repository is running; the others wait for it (`useRepo`). */
const busy = r.busy
const act = (what: string, run: () => Promise<unknown>) => r.act(what, run)

// Stashed (W33 §3.1 "What stands in the way"): what was put aside and not yet brought back.
const stashes = ref<Stash[]>([])
async function loadStashes(): Promise<void> {
  stashes.value = parseStashes(await r.run.git(['stash', 'list', `--format=${STASH_FORMAT}`]))
}
const bringBack = (s: Stash) => r.act('bring the changes back', () => r.run.git(['stash', 'pop', '--index', s.ref]), { files: true })
async function drop(s: Stash): Promise<void> {
  if (await r.ask(dropStashQuestion(s))) await act('drop what was put aside', () => r.run.git(['stash', 'drop', s.ref]))
}
const stashMenu = (s: Stash): MenuItems => [
  [{ label: 'Bring back', icon: 'i-lucide-archive-restore', onSelect: () => void bringBack(s) }],
  [{ label: 'Drop…', icon: 'i-lucide-trash', color: 'error' as const, onSelect: () => void drop(s) }],
]

// A merge, rebase, cherry-pick or revert that stopped (W33.D12): Abort, Continue, and on a
// conflicted file Take mine, Take theirs, or Ask omp to resolve it.
const operation = computed(() => repo.value?.operation ?? null)
const OP_NAME: Record<string, string> = { 'merge': 'merge', 'unmerged-index': 'merge', 'rebase': 'rebase', 'cherry-pick': 'cherry-pick', 'revert': 'revert', 'am': 'patches' }
const opName = computed(() => OP_NAME[operation.value ?? ''] ?? operation.value)
/** Conflicts left by a stash that came back, with nothing to abort or continue (`unmerged-index`). */
const resumable = computed(() => !!operation.value && operation.value !== 'unmerged-index')
const finish = (step: 'abort' | 'continue') => r.act(`${step} the ${opName.value}`, () => r.run.git(operationArgs(operation.value!, step)), { files: true })
const take = (f: GitFile, side: 'mine' | 'theirs') => act(`take ${side === 'mine' ? 'your' : 'their'} side of ${name(f.path)}`, async () => {
  await r.run.git(['checkout', takeSide(operation.value, side), '--', f.path])
  await r.run.git(['add', '--', f.path])
})
function askOmpToResolve(f: GitFile): void {
  ui.composerInsert.value = { text: `Resolve the conflict in \`${f.path}\` (${opName.value} in progress), then stage it.`, seq: (ui.composerInsert.value?.seq ?? 0) + 1 }
}

// The parts (W33 §3.2), and what the palette or another view asked for (`openGit`).
const PARTS: { value: GitPart, label: string }[] = [{ value: 'changes', label: 'Changes' }, { value: 'history', label: 'History' }, { value: 'pulls', label: 'Pull requests' }]
const changedCount = computed(() => (repo.value ? new Set([...repo.value.staged, ...repo.value.unstaged].map(f => f.path)).size : 0))
/** A part's tab. */
const choosePart = (p: GitPart): void => void (r.part.value = p)
const conflicted = computed(() => repo.value?.unstaged.filter(f => f.kind === 'conflicted').length ?? 0)
// Commit… (the branch list, W57): Changes, the caret in the summary once the box is there.
const summaryField = useTemplateRef<{ inputRef?: HTMLInputElement }>('summaryField')
const wantSummary = ref(false)
watch([wantSummary, () => summaryField.value], ([want, f]) => {
  if (!want || !f?.inputRef) return
  wantSummary.value = false
  f.inputRef.focus()
}, { flush: 'post' })
watch(() => props.ask?.seq, () => {
  const w = props.ask?.what
  if (w === 'commit') {
    r.part.value = 'changes'
    wantSummary.value = true
  }
  if (w === 'changes' || w === 'history' || w === 'pulls') r.part.value = w
  else if (w?.startsWith('history:')) r.showHistory({ path: inside(repo.value?.root ?? '', w.slice(8)) || w.slice(8) })
}, { immediate: true })
const confirm = (q: { title: string, description: string, action: string }) => overlay.create(ConfirmModal, { destroyOnClose: true }).open(q).result
/** A rename is two paths in the index: the new one and the one it left. */
const pathsOf = (f: GitFile) => (f.origPath ? [f.path, f.origPath] : [f.path])
const stage = (f: GitFile) => act(`stage ${name(f.path)}`, () => props.session.gitStage(pathsOf(f)))
const unstage = (f: GitFile) => act(`unstage ${name(f.path)}`, () => props.session.gitUnstage(pathsOf(f)))
async function discard(f: GitFile): Promise<void> {
  if (await confirm(discardQuestion(f))) await act(`throw away the changes to ${name(f.path)}`, () => props.session.gitDiscard([f.path]))
}

/** What each hunk of the chosen diff offers. A rename's or an untracked file's diff has no hunk
 *  that applies on its own (`hunkPatch`), so those go by the whole file. */
const hunkActions = computed((): HunkAction[] => {
  const f = chosenFile.value
  if (!f || diff.value?.kind !== 'text' || f.kind === 'renamed' || f.kind === 'untracked') return []
  return chosen.value!.staged ? ['unstage'] : ['discard', 'stage']
})
const APPLY: Record<HunkAction, { cached?: boolean, reverse?: boolean }> = { stage: { cached: true }, unstage: { cached: true, reverse: true }, discard: { reverse: true } }
async function onHunk(a: HunkAction, index: number, changed: number): Promise<void> {
  const f = chosenFile.value
  const patch = diff.value?.kind === 'text' ? hunkPatch(diff.value.diff, index) : undefined
  if (!f || !patch) return
  if (a === 'discard' && !(await confirm(discardQuestion(f, changed)))) return
  await act(`${a === 'discard' ? 'throw away' : a} the hunk`, () => props.session.gitApply(patch, APPLY[a]))
}

// The commit box (§3.2). A refusal (a hook, a merge in progress) needs the user, so it shows
// under the box in omp's words rather than in a toast that goes away.
const summary = ref('')
const description = ref('')
const amend = ref(false)
const writing = ref(false)
const committing = ref(false)
const commitNote = ref<{ text: string, error: boolean }>()
watch(amend, (on) => {
  const last = repo.value?.last
  if (on && last && !summary.value && !description.value) {
    summary.value = last.subject
    description.value = last.body
  }
})
async function write(): Promise<void> {
  writing.value = true
  commitNote.value = undefined
  try {
    const m = await props.session.gitMessage()
    summary.value = m.summary
    description.value = m.body
    if (m.warning) commitNote.value = { text: m.warning, error: false }
  }
  catch (e) {
    commitNote.value = { text: errorText(e), error: true }
  }
  finally {
    writing.value = false
    // Writing stages everything when nothing was staged, as omp's /git does.
    void load()
  }
}
async function commit(): Promise<void> {
  if (busy.value || writing.value || !summary.value.trim()) return
  const body = description.value.trim()
  busy.value = committing.value = true
  commitNote.value = undefined
  try {
    await props.session.gitCommit(body ? `${summary.value.trim()}\n\n${body}` : summary.value.trim(), amend.value)
    summary.value = description.value = ''
    amend.value = false
  }
  catch (e) {
    commitNote.value = { text: errorText(e), error: true }
  }
  finally {
    busy.value = committing.value = false
    await load()
  }
}
const commitLabel = computed(() => (amend.value ? 'Amend' : repo.value?.staged.length ? 'Commit' : 'Commit all'))

/** Files this session's tools changed, by path in the repository (`sameFolder` key: omp spells
 *  them as Windows does, git with `/`), with the message that did. */
const mine = computed(() => {
  const root = repo.value?.root
  const out = new Map<string, string>()
  if (root) for (const c of props.session.changes.value) {
    const rel = inside(root, c.path)
    if (rel) out.set(sameFolder(rel), c.entryId)
  }
  return out
})
const ompWork = computed(() => !!repo.value && [...repo.value.staged, ...repo.value.unstaged].some(f => mine.value.has(sameFolder(f.path))))

// Show in Git (Session › Changes) names a file by its absolute path: its diff opens once the
// lists are in, unstaged first.
let picked = 0
/** Said when the file asked for has nothing git sees as changed. */
const pickNote = ref('')
/** Lines a review's finding names, picked out in that file's diff. */
const marked = ref<{ path: string, lines: [number, number] }>()
watch([() => props.pick?.seq, repo], () => {
  const p = props.pick
  const s = repo.value
  if (!p || !s || p.seq === picked) return
  picked = p.seq
  const rel = inside(s.root, p.path) || p.path
  const un = s.unstaged.find(f => sameFolder(f.path) === sameFolder(rel))
  const f = un ?? s.staged.find(f => sameFolder(f.path) === sameFolder(rel))
  pickNote.value = f ? '' : `${baseName(rel)} has no change git sees: it is committed, or as it was.`
  marked.value = p.lines ? { path: f?.path ?? rel, lines: p.lines } : undefined
  if (f) void show(f, !un)
  r.part.value = 'changes'
}, { immediate: true })

// Have omp commit its work (§3.3): `/commit`, with what is typed as its instructions. omp
// commits only the lines it and its subagents wrote, so the commit shows in the conversation.
const askOpen = ref(false)
const instructions = ref('')
async function askOmp(): Promise<void> {
  askOpen.value = false
  try {
    await props.session.prompt(`/commit ${instructions.value.trim()}`.trim())
    instructions.value = ''
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t ask omp to commit', description: errorText(e), color: 'error' })
  }
}

// Review… (plans/W17-review.md §3.2): `/review` with what is typed as its instructions; omp then
// asks what to review (uncommitted changes, a branch, a commit, a request) in its own questions.
const reviewOpen = ref(false)
const focus = ref('')
async function review(): Promise<void> {
  reviewOpen.value = false
  try {
    const words = [reviewArgs(props.session.gitFolder.value), focus.value.trim()].filter(Boolean).join(' ')
    await props.session.prompt(words ? `/review ${words}` : '/review')
    focus.value = ''
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t ask omp to review', description: errorText(e), color: 'error' })
  }
}
const absolute = (f: GitFile) => join(repo.value!.root, f.path)
const menuOf = (f: GitFile, staged: boolean): MenuItems => [
  staged
    ? [{ label: 'Unstage', icon: 'i-lucide-minus', onSelect: () => void unstage(f) }]
    : [
        { label: f.kind === 'conflicted' ? 'Mark resolved' : 'Stage', icon: 'i-lucide-plus', onSelect: () => void stage(f) },
        ...(f.kind === 'conflicted' ? [] : [{ label: 'Throw away the changes…', icon: 'i-lucide-undo-2', color: 'error' as const, onSelect: () => void discard(f) }]),
      ],
  f.kind === 'conflicted'
    ? [
        { label: 'Take mine', icon: 'i-lucide-arrow-left', onSelect: () => void take(f, 'mine') },
        { label: 'Take theirs', icon: 'i-lucide-arrow-right', onSelect: () => void take(f, 'theirs') },
        { label: 'Ask omp to resolve it', icon: 'i-lucide-message-square-plus', onSelect: () => askOmpToResolve(f) },
      ]
    : [],
  ...(mine.value.has(sameFolder(f.path)) ? [[{ label: 'Show the change', icon: 'i-lucide-message-square', onSelect: () => emit('reveal', mine.value.get(sameFolder(f.path))!) }]] : []),
  [{ label: 'Open in a tab', icon: 'i-lucide-panel-top-open', onSelect: () => openDiff(staged ? 'staged' : 'unstaged', f.path) }],
  [
    ...(f.kind === 'untracked' || f.kind === 'added' ? [] : [{ label: 'Show history', icon: 'i-lucide-history', onSelect: () => r.showHistory({ path: f.path }) }]),
    ...(f.kind === 'deleted' ? [] : [revealItem(absolute(f))]),
    copyItem('Copy path', f.path),
  ],
].filter(g => g.length)
const name = baseName
const dir = (p: string) => /^.*[\\/]/.exec(p)?.[0] ?? ''
const sections = computed(() => (repo.value
  ? [
      { title: 'Staged', staged: true, files: repo.value.staged },
      { title: 'Changes', staged: false, files: repo.value.unstaged },
    ].filter(s => s.files.length)
  : []))

// The repository's worktrees (plans/W16 §3.3): reference, folded, and shown only when there is
// more than the main checkout.
const ws = useWorkspaces()
const tabs = useTabs()
const worktrees = ref<Worktree[]>([])
const here = computed(() => props.session.target.cwd)
/** One folder however git and omp spell it. */
const isHere = (path: string) => sameFolder(path) === sameFolder(here.value)
const short = (path: string) => tilde(path, ws.home.value)
const sessionsIn = (path: string) => ws.sessions.value.filter(s => sameFolder(s.cwd) === sameFolder(path)).length
function openThere(w: Worktree): void {
  const p = ws.byId(props.session.target.workspaceId)
  if (p) tabs.openSession({ cwd: w.path, workspaceId: p.id, model: p.prefs.model })
}
async function removeWorktree(w: Worktree): Promise<void> {
  // git removes a folder a session still works in without a word (§6): ompi refuses instead.
  if (tabs.tabs.value.some(t => t.kind === 'session' && tabs.sessionOf(t.id)?.target.cwd === w.path)) {
    toast.add({ title: 'A session is open in that worktree', description: 'Close its tab first.', color: 'warning' })
    return
  }
  if (await confirm(removeWorktreeQuestion(w, short(w.path)))) await act('remove the worktree', () => props.session.gitWorktreeRemove(w.path, (w.changed ?? 0) > 0))
}
const worktreeMenu = (w: Worktree): MenuItems => [
  [{ label: 'Open a session there', icon: 'i-lucide-message-square-plus', onSelect: () => openThere(w) }, revealItem(w.path), copyItem('Copy path', w.path)],
  ...(w.main || isHere(w.path) ? [] : [[{ label: 'Remove…', icon: 'i-lucide-trash', color: 'error' as const, onSelect: () => void removeWorktree(w) }]]),
]
</script>

<template>
  <div class="git-pane">
    <div
      v-if="repoFolders.length > 1 || (status && !status.repo && repoFolders.length)"
      class="git-folder"
    >
      <USelect
        :model-value="repoFolders.includes(folderShown) ? folderShown : undefined"
        :items="repoStates.map(s => ({ label: s.name, value: s.path, description: `${s.repo!.branch ?? 'detached'}${changedNote(s.repo!.files.length)}` }))"
        placeholder="Choose a folder's repository"
        icon="i-lucide-folder"
        size="xs"
        variant="ghost"
        aria-label="Whose repository the Git view shows"
        @update:model-value="v => void pickFolder(v as string)"
      />
    </div>
    <!-- The branch and the parts stay at the top while the changes scroll (W45). -->
    <div
      v-if="repo && session.caps.value.git && !error"
      class="git-top"
    >
      <GitHead
        :repo="r"
        :status="repo"
        :ask="props.ask"
      />
      <div
        class="parts"
        role="tablist"
        aria-label="Git"
      >
        <button
          v-for="p in PARTS"
          :key="p.value"
          type="button"
          role="tab"
          :aria-selected="r.part.value === p.value"
          class="part"
          :class="{ on: r.part.value === p.value }"
          @click="choosePart(p.value)"
        >
          {{ p.label }}<span
            v-if="p.value === 'changes' && changedCount"
            class="num ms-1 text-dimmed"
          >{{ changedCount }}</span>
        </button>
        <UButton
          icon="i-lucide-refresh-cw"
          size="xs"
          variant="ghost"
          color="neutral"
          class="ms-auto -me-1"
          aria-label="Read the repository again"
          :loading="loading"
          @click="refreshGit"
        />
      </div>
    </div>
    <div
      v-fade-edges
      class="git-scroll"
    >
      <div class="side-pane">
        <p
          v-if="!session.caps.value.git"
          class="side-note"
        >
          This omp version doesn't let ompi read the repository.
        </p>
        <p
          v-else-if="error"
          class="text-xs text-error"
        >
          {{ error }}
        </p>
        <p
          v-else-if="status && !status.repo"
          class="side-note"
        >
          This folder isn't in a git repository.
        </p>
        <template v-else-if="repo">
          <template v-if="r.part.value === 'changes'">
            <div
              v-if="operation"
              class="flex items-center gap-2"
            >
              <p class="side-note flex-1">
                {{ conflicted ? `${conflicted === 1 ? '1 file has' : `${conflicted} files have`} conflicts: take a side or edit them, then stage them${resumable ? ', then Continue' : ''}.` : `The ${opName} waits: Continue it, or Abort.` }}
              </p>
              <template v-if="resumable">
                <UButton
                  label="Abort"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  :disabled="busy"
                  @click="finish('abort')"
                />
                <UButton
                  label="Continue"
                  size="xs"
                  :disabled="busy || conflicted > 0"
                  @click="finish('continue')"
                />
              </template>
            </div>

            <p
              v-if="!sections.length"
              class="side-note flex items-center gap-3"
            >
              <span
                v-if="!operation && !stashes.length && !session.changes.value.length"
                class="etching sheets"
                aria-hidden="true"
              />
              No changes to commit.
            </p>

            <section
              v-for="s in sections"
              :key="s.title"
            >
              <!-- Stays under the top while its files scroll; folds them away (W45). -->
              <div class="sec-head side-sec flex items-center gap-1">
                <button
                  type="button"
                  class="fold"
                  :aria-expanded="!folded[s.title]"
                  @click="folded = { ...folded, [s.title]: !folded[s.title] }"
                >
                  {{ s.title }} <span class="num">· {{ s.files.length }}</span>
                  <UIcon
                    name="i-lucide-chevron-right"
                    class="chev"
                    :class="{ open: !folded[s.title] }"
                  />
                </button>
                <UButton
                  :label="s.staged ? 'Unstage all' : 'Stage all'"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  class="-my-1 ms-auto"
                  :disabled="busy"
                  @click="s.staged ? act('unstage everything', () => session.gitUnstage()) : act('stage everything', () => session.gitStage())"
                />
              </div>
              <VirtualRows
                v-if="!folded[s.title]"
                :items="s.files"
                :row="ROW"
                :key-of="(f: GitFile) => f.path"
              >
                <template #default="{ item: f }">
                  <div
                    v-menu="() => menuOf(f, s.staged)"
                    class="row"
                    :class="{ on: chosen?.path === f.path && chosen.staged === s.staged }"
                  >
                    <button
                      type="button"
                      class="pick"
                      :title="f.path"
                      :aria-expanded="chosen?.path === f.path && chosen.staged === s.staged"
                      @click="toggle(f, s.staged)"
                    >
                      <span
                        class="dot"
                        :class="{ mine: mine.has(f.path) }"
                        :title="mine.has(f.path) ? 'Changed in this session' : undefined"
                      />
                      <span
                        class="min-w-0 flex-1 truncate"
                        :class="{ 'line-through text-dimmed': f.kind === 'deleted' }"
                      ><span class="text-dimmed">{{ dir(f.path) }}</span>{{ name(f.path) }}</span>
                      <span
                        v-if="fileNote(f)"
                        class="shrink-0 text-xs"
                        :class="f.kind === 'conflicted' ? 'text-warning' : 'text-muted'"
                      >{{ fileNote(f) }}</span>
                      <span
                        v-if="f.additions || f.deletions"
                        class="num shrink-0 text-xs"
                      ><span class="text-success">+{{ f.additions ?? 0 }}</span> <span class="text-error">−{{ f.deletions ?? 0 }}</span></span>
                    </button>
                    <div class="acts">
                      <UButton
                        v-if="!s.staged && f.kind !== 'conflicted'"
                        icon="i-lucide-undo-2"
                        size="xs"
                        variant="ghost"
                        color="neutral"
                        :aria-label="`Throw away the changes to ${f.path}…`"
                        title="Throw away the changes…"
                        :disabled="busy"
                        @click="discard(f)"
                      />
                      <UButton
                        :icon="s.staged ? 'i-lucide-minus' : 'i-lucide-plus'"
                        size="xs"
                        variant="ghost"
                        color="neutral"
                        :aria-label="`${s.staged ? 'Unstage' : 'Stage'} ${f.path}`"
                        :title="s.staged ? 'Unstage' : 'Stage'"
                        :disabled="busy"
                        @click="s.staged ? unstage(f) : stage(f)"
                      />
                    </div>
                  </div>
                </template>
              </VirtualRows>
            </section>

            <p
              v-if="alsoChanged.length"
              class="side-note flex flex-wrap items-center gap-x-1"
            >
              Also changed:
              <button
                v-for="(s, i) in alsoChanged"
                :key="s.path"
                type="button"
                class="hover:text-highlighted"
                :title="`Show ${s.repo!.root} in Git`"
                @click="pickFolder(s.path)"
              >
                {{ s.name }} ({{ s.repo!.files.length }}){{ i < alsoChanged.length - 1 ? ',' : '' }}
              </button>
            </p>
            <p
              v-if="pickNote && !chosen"
              class="side-note"
            >
              {{ pickNote }}
            </p>
            <section v-if="chosen">
              <div class="side-sec flex items-center gap-1">
                <span class="truncate">{{ chosen.path }}</span>
                <span class="shrink-0">· {{ chosen.staged ? 'staged' : 'not staged' }}</span>
              </div>
              <p
                v-if="diffError"
                class="text-xs text-error"
              >
                {{ diffError }}
              </p>
              <GitDiff
                v-else-if="diff"
                :diff="diff"
                :actions="hunkActions"
                :busy="busy"
                :mark="marked?.path === chosen.path ? marked.lines : undefined"
                @hunk="onHunk"
              />
              <USkeleton
                v-else
                class="h-24 w-full"
              />
            </section>

            <SideSection
              v-if="worktrees.length > 1"
              title="Worktrees"
              :summary="String(worktrees.length)"
            >
              <div class="flex flex-col">
                <div
                  v-for="w in worktrees"
                  :key="w.path"
                  v-menu="() => worktreeMenu(w)"
                  class="row"
                  :class="{ on: isHere(w.path) }"
                >
                  <div
                    class="pick flex-col items-start! gap-0!"
                    :title="w.path"
                  >
                    <span class="flex w-full items-center gap-1.5">
                      <UIcon
                        name="i-lucide-git-branch"
                        class="size-3.5 shrink-0 text-dimmed"
                      />
                      <span class="truncate">{{ w.branch ?? `detached at ${w.head?.slice(0, 7) ?? '…'}` }}</span>
                      <span
                        v-if="w.main || isHere(w.path)"
                        class="shrink-0 text-xs text-muted"
                      >{{ isHere(w.path) ? 'this session' : 'main checkout' }}</span>
                      <span
                        v-if="w.changed"
                        class="num ms-auto shrink-0 text-xs text-muted"
                      >{{ w.changed }} changed</span>
                    </span>
                    <span class="w-full truncate text-xs text-dimmed">{{ short(w.path) }}{{ sessionsIn(w.path) ? ` · ${sessionsIn(w.path) === 1 ? '1 session' : `${sessionsIn(w.path)} sessions`}` : '' }}</span>
                  </div>
                  <div class="acts">
                    <UButton
                      icon="i-lucide-message-square-plus"
                      size="xs"
                      variant="ghost"
                      color="neutral"
                      :aria-label="`Open a session in ${short(w.path)}`"
                      title="Open a session there"
                      @click="openThere(w)"
                    />
                    <UButton
                      v-if="!w.main && w.path !== here"
                      icon="i-lucide-trash"
                      size="xs"
                      variant="ghost"
                      color="neutral"
                      :aria-label="`Remove the worktree on ${w.branch ?? short(w.path)}…`"
                      title="Remove…"
                      :disabled="busy"
                      @click="removeWorktree(w)"
                    />
                  </div>
                </div>
              </div>
            </SideSection>

            <SideSection
              v-if="stashes.length"
              title="Stashed"
              :summary="String(stashes.length)"
            >
              <div class="flex flex-col">
                <div
                  v-for="s in stashes"
                  :key="s.ref"
                  v-menu="() => stashMenu(s)"
                  class="row"
                >
                  <div
                    class="pick"
                    :title="s.message"
                  >
                    <UIcon
                      name="i-lucide-archive"
                      class="size-3.5 shrink-0 text-dimmed"
                    />
                    <span class="min-w-0 flex-1 truncate">{{ s.message }}</span>
                    <span class="num shrink-0 text-xs text-dimmed">{{ shortAgo(s.date) }}</span>
                  </div>
                  <div class="acts">
                    <UButton
                      icon="i-lucide-archive-restore"
                      size="xs"
                      variant="ghost"
                      color="neutral"
                      aria-label="Bring back"
                      title="Bring back"
                      :disabled="busy"
                      @click="bringBack(s)"
                    />
                    <UButton
                      icon="i-lucide-trash"
                      size="xs"
                      variant="ghost"
                      color="neutral"
                      aria-label="Drop…"
                      title="Drop…"
                      :disabled="busy"
                      @click="drop(s)"
                    />
                  </div>
                </div>
              </div>
            </SideSection>
          </template>
          <GitHistory
            v-else-if="r.part.value === 'history'"
            :session="session"
            :repo="r"
          />
          <GitPulls
            v-else
            :key="repo.root"
            :repo="r"
          />
        </template>
        <USkeleton
          v-else
          class="h-24 w-full"
        />
        <!-- Folded by default: a long list made every render of the panel slow. Folded, it isn't
         rendered at all (SideSection). It shows outside a repository too, as omp's edits count
         there. -->
        <SideSection
          v-if="session.changes.value.length && (!repo || r.part.value === 'changes')"
          id="side-changes"
          title="Changed by omp"
          :summary="session.changes.value.length === 1 ? '1 file' : `${session.changes.value.length} files`"
        >
          <ChangedFiles
            :session="session"
            @reveal="emit('reveal', $event)"
          />
        </SideSection>
      </div>
    </div>
    <!-- The commit box stays at the foot while the changes scroll above it (W45). -->
    <div
      v-if="docked"
      class="dock-card"
    >
      <form
        v-if="sections.length"
        class="flex flex-col"
        aria-label="Commit"
        @submit.prevent="commit"
      >
        <UInput
          ref="summaryField"
          v-model="summary"
          placeholder="Summary"
          aria-label="Summary"
          size="sm"
          variant="none"
          :ui="{ base: 'px-0 font-medium' }"
          :disabled="committing || writing"
        />
        <UTextarea
          v-model="description"
          placeholder="Description"
          aria-label="Description"
          size="sm"
          variant="none"
          :ui="{ base: 'px-0' }"
          :rows="2"
          :maxrows="10"
          autoresize
          :disabled="committing || writing"
          @keydown.meta.enter.prevent="commit"
        />
        <div class="mt-1 flex items-center gap-2">
          <USwitch
            v-model="amend"
            label="Amend"
            size="xs"
            :disabled="!repo?.last || committing"
          />
          <UButton
            label="Write a message"
            icon="i-lucide-sparkles"
            size="xs"
            variant="ghost"
            color="neutral"
            class="ms-auto"
            :loading="writing"
            :disabled="busy"
            @click="write"
          />
          <UButton
            type="submit"
            :label="commitLabel"
            size="xs"
            :loading="committing"
            :disabled="busy || writing || !summary.trim()"
          />
        </div>
        <p
          v-if="commitNote"
          class="mt-1 text-xs whitespace-pre-wrap"
          :class="commitNote.error ? 'text-error' : 'text-warning'"
        >
          {{ commitNote.text }}
        </p>
      </form>
      <div class="-ms-2 flex items-center gap-1 self-start">
        <UPopover
          v-if="ompWork"
          v-model:open="askOpen"
          :content="{ align: 'start' }"
        >
          <UButton
            label="Have omp commit its work…"
            icon="i-lucide-git-commit-horizontal"
            size="xs"
            variant="ghost"
            color="neutral"
            :disabled="session.streaming.value"
          />
          <template #content>
            <form
              class="flex w-72 flex-col gap-2 p-3"
              @submit.prevent="askOmp"
            >
              <p class="text-xs text-muted">
                omp commits only the lines it and its subagents wrote in this conversation, and leaves everything else as it is.
              </p>
              <UInput
                v-model="instructions"
                placeholder="Instructions, if any"
                aria-label="Instructions"
                size="sm"
                autofocus
              />
              <UButton
                type="submit"
                label="Commit"
                size="xs"
                class="self-end"
              />
            </form>
          </template>
        </UPopover>
        <UPopover
          v-model:open="reviewOpen"
          :content="{ align: 'start' }"
        >
          <UButton
            label="Review…"
            icon="i-lucide-scan-search"
            size="xs"
            variant="ghost"
            color="neutral"
            :disabled="session.streaming.value"
          />
          <template #content>
            <form
              class="flex w-72 flex-col gap-2 p-3"
              @submit.prevent="review"
            >
              <p class="text-xs text-muted">
                omp's reviewers read the changes and report what is wrong, how serious and where; they change nothing. omp asks next what to review: these changes, a branch, a commit or a pull request.
              </p>
              <UInput
                v-model="focus"
                placeholder="What to look at, if anything"
                aria-label="What to look at"
                size="sm"
                autofocus
              />
              <UButton
                type="submit"
                label="Review"
                size="xs"
                class="self-end"
              />
            </form>
          </template>
        </UPopover>
      </div>
    </div>
  </div>
</template>

<style scoped>
.parts { display: flex; align-items: center; gap: 14px; margin-top: -8px; border-bottom: 1px solid var(--ui-border); }
.part { position: relative; padding: 4px 0 6px; font-size: 13px; color: var(--ui-text-muted); transition: color .15s ease-out; }
.part:hover { color: var(--ui-text-highlighted); }
.part.on { color: var(--ui-text-highlighted); font-weight: 500; }
.part.on::after { position: absolute; right: 0; bottom: -1px; left: 0; height: 2px; border-radius: 1px; background: var(--ui-primary); content: ''; }
.part:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; border-radius: 4px; }
.row { display: flex; align-items: center; margin: 0 -8px; border-radius: 6px; font-size: 13px; color: var(--ui-text); }
.row:hover, .row.on { background: var(--ui-bg-elevated); }
.pick { display: flex; flex: 1; min-width: 0; align-items: center; gap: 8px; padding: 2px 8px; text-align: left; }
/* Shown while the row is pointed at; the path gives way to them. */
.acts { display: none; align-items: center; padding-right: 2px; }
.row:hover .acts, .row:focus-within .acts { display: flex; }
.dot { flex: none; width: 6px; height: 6px; border-radius: 50%; }
.dot.mine { background: var(--ui-primary); }
.git-pane { display: flex; min-height: 0; flex: 1; flex-direction: column; }
.git-top { display: flex; flex: none; flex-direction: column; gap: 18px; padding: 0 14px; }
.git-folder { flex: none; padding: 0 10px 8px; }
.git-scroll { min-height: 0; flex: 1; overflow-y: auto; padding: 0 14px 16px; }
.git-scroll > .side-pane { padding-top: 10px; }
/* A section's head stays at the top while its files scroll under it, on the sidebar's ground. The
   scroller doesn't fade at the top, where the head would fade with it. */
.git-scroll[data-fade~="top"] { --fade-top: 0px; }
.sec-head { position: sticky; top: 0; z-index: 1; margin: -6px -14px 0; padding: 6px 14px 4px; background: var(--ground); }
.fold { display: flex; align-items: center; gap: 4px; transition: color .15s ease-out; }
.fold:hover { color: var(--ui-text-highlighted); }
.fold:focus-visible { outline: 2px solid var(--ui-border-inverted); outline-offset: 2px; border-radius: 4px; }
.chev { width: 12px; height: 12px; opacity: 0; transition: opacity .15s ease-out, rotate .15s var(--ease-out); }
.fold:hover .chev, .fold:focus-visible .chev, .chev:not(.open) { opacity: 1; }
.chev.open { rotate: 90deg; }
/* Fixed, so the lists can window their rows (`ROW`). */
.git-scroll .row { height: 24px; }
</style>
