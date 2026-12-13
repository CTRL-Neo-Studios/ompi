<script setup lang="ts">
// One pull request in a sidebar tab of its own (plans/W47-pull-requests.md §3.2, after
// plans/W33-git-window.md §3.2). At the top, kept there: the title (edited in place), the state
// line with the base branch as a menu, and Merge…, Approve ▾, Check out ▾ and ⋯. Below, scrolled:
// Details, Description (Edit), Checks, Conversation, Commits and Files. At the foot, a box to
// comment. It reads the request when shown, after each of its actions, on the Git view's refresh,
// when ompi comes back to the front, and every 30 s while its checks run (W47.D5).
import { openUrl } from '@tauri-apps/plugin-opener'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { ActOptions } from '~/composables/useRepo'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { copyItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import type { GitDiff } from '~/utils/omp/git'
import { Pull, PULL_FIELDS, checksOf, conversation, deleteCommentArgs, editCommentArgs, onRemote, pullState, remoteOf, waitsOn } from '~/utils/omp/repo'
import type { PullState } from '~/utils/omp/repo'
import { shortAgo } from '~/utils/sessions'

const props = defineProps<{ session: Session, number: number, active: boolean }>()
const emit = defineEmits<{ look: [look: { title: string, state: PullState }], needs: [on: boolean] }>()
const toast = useToast()
const { repo } = sessionRepo(props.session)
const N = String(props.number)

const p = shallowRef<Pull>()
const error = ref('')
async function load(): Promise<void> {
  try {
    await repo.ready()
    const g = repo.github.value
    if (g && 'trouble' in g) throw new Error(g.trouble)
    p.value = Pull.parse(JSON.parse(await repo.run.gh(['pr', 'view', N, '--json', PULL_FIELDS])))
    error.value = ''
    emit('look', { title: p.value.title, state: pullState(p.value) })
    emit('needs', !!repo.me.value && waitsOn(p.value, repo.me.value))
  }
  catch (e) {
    error.value = errorText(e)
  }
}
// Only the tab shown reads: tabs behind it keep what they last read (§3.5).
watch(() => props.active, on => on && void load(), { immediate: true })
watch(() => repo.tick.value, () => props.active && void load())
useEventListener(window, 'focus', () => props.active && void load())
const checks = computed(() => checksOf(p.value?.statusCheckRollup))
useIntervalFn(() => props.active && checks.value.some(c => c.state === 'pending') && void load(), 30_000)

/** An action on this request; afterwards it and the current branch's request are read again. */
async function act(what: string, fn: () => Promise<unknown>, o?: ActOptions): Promise<boolean> {
  const ok = await repo.act(what, fn, o)
  await Promise.all([load(), repo.loadBranchPull()])
  return ok
}
const gh = (args: string[]) => repo.run.gh(args)
const edit = (what: string, args: string[]) => act(what, () => gh(args))

const info = computed(() => {
  const g = repo.github.value
  return g && 'info' in g ? g.info : undefined
})
const open = computed(() => p.value?.state === 'OPEN')
/** Details folded to one line: how many review it, and its labels. */
const detailsLine = computed(() => {
  const x = p.value!
  const n = x.reviewRequests.length + x.latestReviews.length
  return [n ? (n === 1 ? '1 reviewer' : `${n} reviewers`) : undefined, x.labels.map(l => l.name).join(', ') || undefined].filter(Boolean).join(' · ') || 'none'
})
const ago = (iso: string) => (iso ? shortAgo(Date.parse(iso)) : '')

// The title, edited in place (§3.2): Enter saves, Esc puts it back.
const titleDraft = ref<string>()
function startTitle(): void {
  if (open.value) titleDraft.value = p.value!.title
}
async function saveTitle(): Promise<void> {
  const t = titleDraft.value?.trim()
  titleDraft.value = undefined
  if (t && t !== p.value!.title) await edit(`rename #${N}`, ['pr', 'edit', N, '--title', t])
}

// The base branch, as a menu of the remote's branches; changing it asks first.
const bases = computed(() => {
  const remote = repo.refs.value.branches.find(b => b.kind === 'remote' && onRemote(b) === p.value?.baseRefName)
  const on = remote ? remoteOf(remote) : 'origin'
  return repo.refs.value.branches.filter(b => b.kind === 'remote' && remoteOf(b) === on).map(onRemote).filter(b => b !== 'HEAD' && b !== p.value?.headRefName)
})
const baseItems = computed((): DropdownMenuItem[] => bases.value.map(b => ({ label: b, type: 'checkbox' as const, checked: b === p.value?.baseRefName, onSelect: () => void changeBase(b) })))
async function changeBase(b: string): Promise<void> {
  const x = p.value!
  if (b === x.baseRefName) return
  if (await repo.ask({ title: `Merge into ${b} instead?`, description: `#${N} would merge ${x.headRefName} into ${b}, not ${x.baseRefName}. Its commits and files are compared with ${b} from then on.`, action: 'Change' })) await edit(`change where #${N} merges`, ['pr', 'edit', N, '--base', b])
}
/** The state, as a badge before the line that says who merges what (§3.2). */
const BADGE: Record<PullState, { label: string, color: 'success' | 'neutral' | 'info' | 'error', icon: string }> = {
  open: { label: 'Open', color: 'success', icon: 'i-lucide-git-pull-request' },
  draft: { label: 'Draft', color: 'neutral', icon: 'i-lucide-git-pull-request-draft' },
  merged: { label: 'Merged', color: 'info', icon: 'i-lucide-git-merge' },
  closed: { label: 'Closed', color: 'error', icon: 'i-lucide-git-pull-request-closed' },
}
const stateLine = computed(() => {
  const x = p.value!
  const who = x.author?.login ?? 'Someone'
  if (x.state === 'MERGED') return `${who}'s ${x.headRefName} into`
  if (x.state === 'CLOSED') return `${who} wanted to merge ${x.headRefName} into`
  return `${who} wants to merge ${x.headRefName} into`
})

// Merge… (W33 §3.1): the ways the repository allows, and "delete the branch after".
type Method = 'merge' | 'squash' | 'rebase'
const methods = computed(() => [
  { value: 'merge' as const, label: 'Merge commit', allowed: info.value?.mergeCommitAllowed },
  { value: 'squash' as const, label: 'Squash into one commit', allowed: info.value?.squashMergeAllowed },
  { value: 'rebase' as const, label: 'Rebase onto it', allowed: info.value?.rebaseMergeAllowed },
].filter(m => m.allowed))
const mergeOpen = ref(false)
const method = ref<Method>()
const deleteAfter = ref(false)
watch(mergeOpen, (on) => {
  if (on && !methods.value.some(m => m.value === method.value)) method.value = methods.value[0]?.value
})
const mergeLine = computed(() => {
  const x = p.value!
  const n = x.commits.length === 1 ? '1 commit' : `${x.commits.length} commits`
  const how = method.value === 'squash' ? 'as one commit' : method.value === 'rebase' ? 'one by one, on top of it' : 'with a merge commit'
  return `${x.headRefName}'s ${n} go into ${x.baseRefName} ${how}.${deleteAfter.value ? ` ${x.headRefName} is then deleted, here and on GitHub.` : ''}`
})
async function merge(): Promise<void> {
  if (!method.value) return
  mergeOpen.value = false
  const del = deleteAfter.value
  await act(`merge #${N}`, () => gh(['pr', 'merge', N, `--${method.value}`, ...(del ? ['--delete-branch'] : [])]), { files: del })
}

// Review by the user (W33 §3.1): Approve, Request changes, Comment, each with a text.
type Verdict = 'approve' | 'request-changes' | 'comment'
const VERDICT: Record<Verdict, { label: string, what: string }> = {
  'approve': { label: 'Approve', what: 'approve' },
  'request-changes': { label: 'Request changes', what: 'request changes on' },
  'comment': { label: 'Comment', what: 'comment on' },
}
const verdict = ref<Verdict>('approve')
const reviewOpen = ref(false)
const reviewText = ref('')
function startReview(v: Verdict): void {
  verdict.value = v
  reviewOpen.value = true
}
async function review(): Promise<void> {
  const text = reviewText.value.trim()
  if (!text && verdict.value !== 'approve') return
  reviewOpen.value = false
  if (await act(`${VERDICT[verdict.value].what} #${N}`, () => gh(['pr', 'review', N, `--${verdict.value}`, ...(text ? ['--body', text] : [])]))) reviewText.value = ''
}
const reviewItems: DropdownMenuItem[] = [
  { label: 'Request changes…', icon: 'i-lucide-file-diff', onSelect: () => startReview('request-changes') },
  { label: 'Comment…', icon: 'i-lucide-message-square', onSelect: () => startReview('comment') },
]

// Check out (W33 §3.1): a local branch that follows it, or a new worktree (W16) beside it.
const ws = useWorkspaces()
const tabs = useTabs()
const checkOut = () => act(`check out #${N}`, () => gh(['pr', 'checkout', N]), { files: true, live: `Checking out #${N}` })
async function checkOutWorktree(): Promise<void> {
  const cwd = `${repo.root.value}-pr-${N}`
  const ok = await act(`check out #${N} in a new worktree`, async () => {
    await repo.run.git(['fetch', await repo.remote() ?? 'origin', `pull/${N}/head:pr-${N}`])
    await repo.run.git(['worktree', 'add', cwd, `pr-${N}`])
  }, { live: `Checking out #${N}` })
  if (!ok) return
  toast.add({
    title: `#${N} is checked out in a new worktree`,
    description: cwd,
    actions: [{ label: 'Open a session there', onClick: () => {
      const w = ws.byPath(cwd) ?? ws.byPath(props.session.target.cwd)
      if (w) tabs.openSession({ cwd, workspaceId: w.id, model: w.prefs.model, extraDirs: w.prefs.extraDirs })
    } }],
  })
}
const checkOutItems: DropdownMenuItem[] = [{ label: 'In a new worktree', icon: 'i-lucide-folder-git-2', onSelect: () => void checkOutWorktree() }]

// Close… (§3.4): with a comment, if any, and the branch deleted, if asked. GitHub has no delete.
const closeOpen = ref(false)
const closeText = ref('')
const closeBranch = ref(false)
async function close(): Promise<void> {
  closeOpen.value = false
  const text = closeText.value.trim()
  if (await act(`close #${N}`, () => gh(['pr', 'close', N, ...(text ? ['--comment', text] : []), ...(closeBranch.value ? ['--delete-branch'] : [])]), { files: closeBranch.value })) {
    closeText.value = ''
    closeBranch.value = false
  }
}
async function reviewByOmp(): Promise<void> {
  try {
    await props.session.prompt(`/review pull request #${N}`)
  }
  catch (e) {
    toast.add({ title: 'Couldn\'t ask omp to review', description: errorText(e), color: 'error' })
  }
}
const moreItems = computed((): DropdownMenuItem[][] => {
  const x = p.value!
  return [
    [
      { label: 'Review by omp…', icon: 'i-lucide-scan-search', disabled: props.session.streaming.value, onSelect: () => void reviewByOmp() },
      ...(open.value && x.isDraft ? [{ label: 'Mark ready', icon: 'i-lucide-circle-check', onSelect: () => void edit(`mark #${N} ready`, ['pr', 'ready', N]) }] : []),
      ...(open.value && !x.isDraft ? [{ label: 'Mark as draft', icon: 'i-lucide-git-pull-request-draft', onSelect: () => void edit(`mark #${N} as a draft`, ['pr', 'ready', N, '--undo']) }] : []),
      ...(open.value ? [{ label: 'Close…', icon: 'i-lucide-circle-x', color: 'error' as const, onSelect: () => void (closeOpen.value = true) }] : []),
      ...(x.state === 'CLOSED' ? [{ label: 'Reopen', icon: 'i-lucide-rotate-ccw', onSelect: () => void edit(`reopen #${N}`, ['pr', 'reopen', N]) }] : []),
    ],
    [{ label: 'Open on GitHub', icon: 'i-lucide-external-link', onSelect: () => openUrl(x.url) }, copyItem('Copy link', x.url)],
  ]
})

// The description: Edit gives a text box with Save and Cancel (§3.2).
const bodyDraft = ref<string>()
async function saveBody(): Promise<void> {
  const b = bodyDraft.value ?? ''
  if (await edit(`change the description of #${N}`, ['pr', 'edit', N, '--body', b])) bodyDraft.value = undefined
}

const CHECK = {
  pass: { icon: 'i-lucide-circle-check', class: 'text-success' },
  fail: { icon: 'i-lucide-circle-x', class: 'text-error' },
  pending: { icon: 'i-lucide-loader-circle', class: 'text-warning' },
  skip: { icon: 'i-lucide-circle-slash', class: 'text-dimmed' },
}

// The conversation (§3.2): a comment at the foot; the user's own comments edited or deleted.
const talk = computed(() => (p.value ? conversation(p.value) : []))
const comment = ref('')
async function send(): Promise<void> {
  const text = comment.value.trim()
  if (text && await act(`comment on #${N}`, () => gh(['pr', 'comment', N, '--body', text]))) comment.value = ''
}
const editing = ref<{ id: string, text: string }>()
async function saveComment(): Promise<void> {
  const e = editing.value
  if (e && e.text.trim() && await act('change your comment', () => gh(editCommentArgs(e.id, e.text.trim())))) editing.value = undefined
}
async function deleteComment(id: string): Promise<void> {
  if (await repo.ask({ title: 'Delete your comment?', description: 'It goes from the conversation on GitHub too.', action: 'Delete' })) await act('delete your comment', () => gh(deleteCommentArgs(id)))
}
const commentMenu = (t: { id?: string, text: string }): MenuItems => [
  [
    { label: 'Edit', icon: 'i-lucide-pencil', onSelect: () => void (editing.value = { id: t.id!, text: t.text }) },
    copyItem('Copy', t.text),
  ],
  [{ label: 'Delete…', icon: 'i-lucide-trash', color: 'error' as const, onSelect: () => void deleteComment(t.id!) }],
]

/** A commit opens in its tab when it is here (W49 §3.1); otherwise on GitHub. */
async function showCommit(oid: string): Promise<void> {
  const here = await repo.run.git(['cat-file', '-e', `${oid}^{commit}`]).then(() => true, () => false)
  if (here) openCommit(oid)
  else await openUrl(`${p.value!.url}/commits/${oid}`)
}

// A file's change, read one file at a time (W33 §2.3): a large request's patches run to megabytes.
const file = ref<{ path: string, diff?: GitDiff, note?: string }>()
async function toggleFile(path: string): Promise<void> {
  if (file.value?.path === path) return void (file.value = undefined)
  file.value = { path }
  try {
    const patch = await gh(['api', `repos/{owner}/{repo}/pulls/${N}/files`, '--paginate', '--jq', `.[] | select(.filename == ${JSON.stringify(path)}) | .patch`])
    if (file.value?.path !== path) return
    file.value = patch.trim() ? { path, diff: { kind: 'text', diff: patch } } : { path, note: 'GitHub doesn\'t give this file\'s change: it is binary or too large.' }
  }
  catch (e) {
    if (file.value?.path === path) file.value = { path, note: errorText(e) }
  }
}
const name = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const dir = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)
</script>

<template>
  <div class="pull-pane">
    <p
      v-if="error && !p"
      class="mx-3.5 text-xs text-error"
    >
      {{ error }}
    </p>
    <USkeleton
      v-else-if="!p"
      class="mx-3.5 h-24"
    />
    <template v-else>
      <!-- The title, the state and the actions stay at the top (§3.2). -->
      <div class="pull-top">
        <div class="flex flex-col gap-0.5">
          <form
            v-if="titleDraft !== undefined"
            @submit.prevent="saveTitle"
          >
            <UInput
              v-model="titleDraft"
              size="sm"
              aria-label="Title"
              autofocus
              class="w-full"
              @keydown.esc.prevent="titleDraft = undefined"
              @blur="saveTitle"
            />
          </form>
          <button
            v-else
            type="button"
            class="title text-left text-base font-semibold text-highlighted"
            :title="open ? 'Change the title' : undefined"
            :disabled="!open"
            @click="startTitle"
          >
            <span class="num font-normal text-muted">#{{ p.number }}</span> {{ p.title }}
          </button>
          <p class="flex flex-wrap items-center gap-1 text-xs text-muted">
            <UBadge
              :label="BADGE[pullState(p)].label"
              :color="BADGE[pullState(p)].color"
              :icon="BADGE[pullState(p)].icon"
              variant="subtle"
              size="sm"
              class="me-1"
            />
            {{ stateLine }}
            <UDropdownMenu
              v-if="open && bases.length"
              :items="baseItems"
              :content="{ align: 'start' }"
            >
              <button
                type="button"
                class="base"
                aria-label="Change where it merges"
              >
                {{ p.baseRefName }}<UIcon
                  name="i-lucide-chevron-down"
                  class="size-3"
                />
              </button>
            </UDropdownMenu>
            <span
              v-else
              class="text-highlighted"
            >{{ p.baseRefName }}</span>
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <UPopover
            v-if="open"
            v-model:open="mergeOpen"
            :content="{ align: 'start' }"
          >
            <UButton
              label="Merge…"
              icon="i-lucide-git-merge"
              size="xs"
              color="primary"
              :disabled="repo.busy.value || !methods.length"
            />
            <template #content>
              <form
                class="flex w-72 flex-col gap-2 p-3"
                @submit.prevent="merge"
              >
                <URadioGroup
                  v-model="method"
                  :items="methods"
                  size="sm"
                />
                <UCheckbox
                  v-model="deleteAfter"
                  label="Delete the branch after"
                  size="sm"
                />
                <p class="text-xs text-muted">
                  {{ mergeLine }}
                </p>
                <UButton
                  type="submit"
                  label="Merge"
                  size="xs"
                  class="self-end"
                />
              </form>
            </template>
          </UPopover>
          <UFieldGroup
            v-if="open"
            size="xs"
          >
            <UButton
              label="Approve"
              icon="i-lucide-check"
              variant="outline"
              color="neutral"
              :disabled="repo.busy.value"
              @click="startReview('approve')"
            />
            <UDropdownMenu
              :items="reviewItems"
              :content="{ align: 'start' }"
            >
              <UButton
                icon="i-lucide-chevron-down"
                variant="outline"
                color="neutral"
                aria-label="Other reviews"
                :disabled="repo.busy.value"
              />
            </UDropdownMenu>
          </UFieldGroup>
          <UFieldGroup
            v-if="open"
            size="xs"
          >
            <UButton
              label="Check out"
              icon="i-lucide-git-branch"
              variant="outline"
              color="neutral"
              :disabled="repo.busy.value"
              @click="checkOut"
            />
            <UDropdownMenu
              :items="checkOutItems"
              :content="{ align: 'start' }"
            >
              <UButton
                icon="i-lucide-chevron-down"
                variant="outline"
                color="neutral"
                aria-label="Other ways to check out"
                :disabled="repo.busy.value"
              />
            </UDropdownMenu>
          </UFieldGroup>
          <UButton
            v-if="!open"
            label="Open on GitHub"
            icon="i-lucide-external-link"
            size="xs"
            variant="outline"
            color="neutral"
            @click="openUrl(p.url)"
          />
          <UDropdownMenu
            :items="moreItems"
            :content="{ align: 'start' }"
          >
            <UButton
              icon="i-lucide-ellipsis"
              size="xs"
              variant="ghost"
              color="neutral"
              aria-label="More"
              :disabled="repo.busy.value"
            />
          </UDropdownMenu>
        </div>
      </div>

      <div
        v-fade-edges
        class="pull-scroll"
      >
        <div class="flex flex-col gap-4">
          <SideSection
            title="Details"
            :summary="detailsLine"
          >
            <div class="card">
              <GitPullDetails
                :repo="repo"
                :pull="p"
                :editable="open"
                :edit="edit"
              />
            </div>
          </SideSection>

          <SideSection
            title="Description"
            open
          >
            <div class="card">
              <form
                v-if="bodyDraft !== undefined"
                class="flex flex-col gap-2"
                @submit.prevent="saveBody"
              >
                <UTextarea
                  v-model="bodyDraft"
                  aria-label="Description"
                  :rows="6"
                  :maxrows="24"
                  autoresize
                  autofocus
                  class="w-full"
                  @keydown.meta.enter.prevent="saveBody"
                  @keydown.esc.prevent="bodyDraft = undefined"
                />
                <div class="flex justify-end gap-1">
                  <UButton
                    label="Cancel"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    @click="bodyDraft = undefined"
                  />
                  <UButton
                    type="submit"
                    label="Save"
                    size="xs"
                    :loading="repo.busy.value"
                  />
                </div>
              </form>
              <template v-else>
                <OmpMarkdown
                  v-if="p.body.trim()"
                  :value="p.body"
                  class="text-sm *:my-2 *:first:mt-0 *:last:mb-0"
                />
                <p
                  v-else
                  class="side-note"
                >
                  No description.
                </p>
                <UButton
                  v-if="open"
                  label="Edit"
                  icon="i-lucide-pencil"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  class="-ms-2 mt-1"
                  @click="bodyDraft = p.body"
                />
              </template>
            </div>
          </SideSection>

          <SideSection
            v-if="checks.length"
            title="Checks"
            :summary="String(checks.length)"
          >
            <div class="card list">
              <div
                v-for="(c, i) in checks"
                :key="i"
                class="row"
              >
                <button
                  type="button"
                  class="pick"
                  :disabled="!c.url"
                  :title="c.url ? 'Open its run' : undefined"
                  @click="c.url && openUrl(c.url)"
                >
                  <UIcon
                    :name="CHECK[c.state].icon"
                    class="size-3.5 shrink-0"
                    :class="CHECK[c.state].class"
                  />
                  <span class="min-w-0 flex-1 truncate">{{ c.name }}</span>
                  <UIcon
                    v-if="c.url"
                    name="i-lucide-external-link"
                    class="size-3 shrink-0 text-dimmed"
                  />
                </button>
              </div>
            </div>
          </SideSection>

          <SideSection
            title="Conversation"
            :summary="String(talk.length)"
            :open="talk.length > 0"
          >
            <div class="card">
              <p
                v-if="!talk.length"
                class="side-note"
              >
                Nobody has said anything yet.
              </p>
              <div
                v-for="(t, i) in talk"
                :key="t.id ?? i"
                v-menu="() => (t.mine && t.id ? commentMenu(t) : [])"
                class="talk flex flex-col gap-1"
              >
                <p class="flex items-center gap-1 text-xs text-muted">
                  <span class="text-highlighted">{{ t.mine ? 'You' : t.who }}</span>{{ t.verdict ? ` · ${t.verdict}` : '' }}{{ t.when ? ` · ${ago(t.when)}` : '' }}
                  <UDropdownMenu
                    v-if="t.mine && t.id"
                    :items="commentMenu(t)"
                    :content="{ align: 'end' }"
                  >
                    <UButton
                      icon="i-lucide-ellipsis"
                      size="xs"
                      variant="ghost"
                      color="neutral"
                      class="ms-auto -my-1"
                      aria-label="Your comment"
                    />
                  </UDropdownMenu>
                </p>
                <form
                  v-if="editing && editing.id === t.id"
                  class="flex flex-col gap-2"
                  @submit.prevent="saveComment"
                >
                  <UTextarea
                    v-model="editing.text"
                    aria-label="Your comment"
                    :rows="3"
                    :maxrows="16"
                    autoresize
                    autofocus
                    class="w-full"
                    @keydown.meta.enter.prevent="saveComment"
                    @keydown.esc.prevent="editing = undefined"
                  />
                  <div class="flex justify-end gap-1">
                    <UButton
                      label="Cancel"
                      size="xs"
                      variant="ghost"
                      color="neutral"
                      @click="editing = undefined"
                    />
                    <UButton
                      type="submit"
                      label="Save"
                      size="xs"
                      :disabled="!editing.text.trim()"
                    />
                  </div>
                </form>
                <OmpMarkdown
                  v-else-if="t.text.trim()"
                  :value="t.text"
                  class="text-sm *:my-2 *:first:mt-0 *:last:mb-0"
                />
              </div>
            </div>
          </SideSection>

          <SideSection
            title="Commits"
            :summary="String(p.commits.length)"
          >
            <div class="card list">
              <div
                v-for="c in p.commits"
                :key="c.oid"
                class="row"
              >
                <button
                  type="button"
                  class="pick flex-col items-start! gap-0!"
                  @click="showCommit(c.oid)"
                >
                  <span class="w-full truncate">{{ c.messageHeadline }}</span>
                  <span class="w-full truncate text-xs text-dimmed">{{ c.authors[0]?.login ?? c.authors[0]?.name ?? 'someone' }} · {{ ago(c.committedDate) }} · <span class="num">{{ c.oid.slice(0, 7) }}</span></span>
                </button>
              </div>
            </div>
          </SideSection>

          <SideSection
            v-if="p.files"
            title="Files"
            :summary="String(p.changedFiles ?? p.files.length)"
          >
            <div class="card list">
              <template
                v-for="f in p.files"
                :key="f.path"
              >
                <div
                  v-menu="() => [[{ label: 'Open in a tab', icon: 'i-lucide-panel-top-open', onSelect: () => openDiff(`p:${props.number}`, f.path) }, copyItem('Copy path', f.path)]]"
                  class="row"
                  :class="{ on: file?.path === f.path }"
                >
                  <button
                    type="button"
                    class="pick"
                    :title="f.path"
                    :aria-expanded="file?.path === f.path"
                    @click="toggleFile(f.path)"
                  >
                    <span class="min-w-0 flex-1 truncate"><span class="text-dimmed">{{ dir(f.path) }}</span>{{ name(f.path) }}</span>
                    <span
                      v-if="f.additions || f.deletions"
                      class="num shrink-0 text-xs"
                    ><span class="text-success">+{{ f.additions }}</span> <span class="text-error">−{{ f.deletions }}</span></span>
                  </button>
                </div>
                <div
                  v-if="file?.path === f.path"
                  class="my-1"
                >
                  <GitDiff
                    v-if="file.diff"
                    :diff="file.diff"
                  />
                  <p
                    v-else-if="file.note"
                    class="side-note"
                  >
                    {{ file.note }}
                  </p>
                  <USkeleton
                    v-else
                    class="h-24 w-full"
                  />
                </div>
              </template>
            </div>
          </SideSection>
        </div>
      </div>

      <!-- A comment, at the foot: the composer's shape at a lower voice (§3.2, as W45's commit box). -->
      <form
        class="dock-card"
        aria-label="Comment"
        @submit.prevent="send"
      >
        <UTextarea
          v-model="comment"
          placeholder="Comment"
          aria-label="Comment"
          size="sm"
          variant="none"
          :ui="{ base: 'px-0' }"
          :rows="1"
          :maxrows="8"
          autoresize
          :disabled="repo.busy.value"
          @keydown.meta.enter.prevent="send"
        />
        <UButton
          type="submit"
          label="Comment"
          size="xs"
          class="self-end"
          :disabled="repo.busy.value || !comment.trim()"
        />
      </form>
    </template>

    <UModal
      v-model:open="reviewOpen"
      :title="`${VERDICT[verdict].label} #${N}`"
      :description="verdict === 'approve' ? 'With a comment, if you like.' : undefined"
    >
      <template #body>
        <form
          class="flex flex-col gap-2"
          @submit.prevent="review"
        >
          <UTextarea
            v-model="reviewText"
            :placeholder="verdict === 'approve' ? 'A comment, if any' : verdict === 'comment' ? 'Your comment' : 'What should change'"
            :aria-label="VERDICT[verdict].label"
            :rows="4"
            autoresize
            :maxrows="12"
            autofocus
            class="w-full"
          />
          <UButton
            type="submit"
            :label="VERDICT[verdict].label"
            class="self-end"
            :disabled="verdict !== 'approve' && !reviewText.trim()"
          />
        </form>
      </template>
    </UModal>
    <UModal
      v-model:open="closeOpen"
      :title="`Close #${N}?`"
      description="It can be reopened later. GitHub doesn't delete pull requests."
    >
      <template #body>
        <form
          class="flex flex-col gap-3"
          @submit.prevent="close"
        >
          <UTextarea
            v-model="closeText"
            placeholder="Why, if you like: it is left as a comment"
            aria-label="Why"
            :rows="3"
            autoresize
            :maxrows="10"
            autofocus
            class="w-full"
          />
          <UCheckbox
            v-model="closeBranch"
            :label="`Delete ${p?.headRefName ?? 'the branch'} too, here and on GitHub`"
            size="sm"
          />
          <UButton
            type="submit"
            label="Close"
            color="error"
            class="self-end"
          />
        </form>
      </template>
    </UModal>
  </div>
</template>

<style scoped>
.pull-pane { display: flex; min-height: 0; flex: 1; flex-direction: column; }
.pull-top { display: flex; flex: none; flex-direction: column; gap: 10px; padding: 0 14px 12px; }
.pull-scroll { min-height: 0; flex: 1; overflow-y: auto; padding: 4px 14px 16px; }
.title { border-radius: 4px; }
.title:not(:disabled):hover { text-decoration: underline dotted; text-underline-offset: 3px; }
.base { display: inline-flex; align-items: center; gap: 2px; border-radius: 4px; color: var(--ui-text-highlighted); }
.base:hover { text-decoration: underline; }
.row { display: flex; align-items: center; margin: 0 -4px; border-radius: 6px; font-size: 13px; color: var(--ui-text); }
.row:hover, .row.on { background: var(--ui-bg-elevated); }
.pick { display: flex; flex: 1; min-width: 0; align-items: center; gap: 8px; padding: 3px 4px; text-align: left; }
/* What the request holds, on raised cards: the panel's colour on the sidebar's ground, so the
   content reads as the thing in focus and the headings above as its labels. */
.card { padding: 10px 12px; border-radius: 12px; background: var(--ui-bg); box-shadow: 0 1px 2px rgb(0 0 0 / .05), 0 0 0 1px rgb(0 0 0 / .03); }
:root.dark .card { box-shadow: 0 1px 2px rgb(0 0 0 / .4), 0 0 0 1px rgb(255 255 255 / .04); }
.card.list { padding: 4px 8px; }
.talk + .talk { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--ui-border-muted); }
/* A description's own headings stay below the request's title. */
.card :deep(:is(h1, h2, h3, h4)) { margin: 12px 0 4px; font-size: 13px; font-weight: 600; }
</style>
