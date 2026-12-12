<script setup lang="ts">
// One pull request, opened in the Pull requests list's place (plans/W33-git-window.md §3.1
// "Pull requests", §3.2 "A pull request, opened"): "‹ Pull requests"; the title, the state and
// what merges into what; Merge…, Approve ▾, Check out ▾ and ⋯; then Description, Checks,
// Conversation, Commits and Files, each folded to one line with its count, the description open.
import { openUrl } from '@tauri-apps/plugin-opener'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { ActOptions, Repo } from '~/composables/useRepo'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { copyItem } from '~/utils/menus'
import type { GitDiff } from '~/utils/omp/git'
import { Pull, PULL_FIELDS, checksOf, conversation } from '~/utils/omp/repo'
import { shortAgo } from '~/utils/sessions'

const props = defineProps<{ session: Session, repo: Repo, number: number }>()
const toast = useToast()
const N = String(props.number)

const p = shallowRef<Pull>()
const error = ref('')
async function load(): Promise<void> {
  try {
    p.value = Pull.parse(JSON.parse(await props.repo.run.gh(['pr', 'view', N, '--json', PULL_FIELDS])))
    error.value = ''
  }
  catch (e) {
    error.value = errorText(e)
  }
}
void load()
watch(() => props.repo.tick.value, () => void load())
/** An action on this request; afterwards it and the current branch's request are read again. */
async function act(what: string, fn: () => Promise<unknown>, o?: ActOptions): Promise<boolean> {
  const ok = await props.repo.act(what, fn, o)
  await Promise.all([load(), props.repo.loadBranchPull()])
  return ok
}

const info = computed(() => {
  const g = props.repo.github.value
  return g && 'info' in g ? g.info : undefined
})
const open = computed(() => p.value?.state === 'OPEN')
const stateLine = computed(() => {
  const x = p.value!
  const who = x.author?.login ?? 'Someone'
  const what = `${x.headRefName} into ${x.baseRefName}`
  if (x.state === 'MERGED') return `Merged · ${who}'s ${what}`
  if (x.state === 'CLOSED') return `Closed · ${who} wanted to merge ${what}`
  return `${x.isDraft ? 'Draft' : 'Open'} · ${who} wants to merge ${what}`
})
const ago = (iso: string) => (iso ? shortAgo(Date.parse(iso)) : '')
const back = props.repo.closePull

// Merge… (§3.1): the ways the repository allows, and "delete the branch after".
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
  await act(`merge #${N}`, () => props.repo.run.gh(['pr', 'merge', N, `--${method.value}`, ...(del ? ['--delete-branch'] : [])]), { files: del })
}

// Review by the user (§3.1): Approve, Request changes, Comment, each with a text.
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
  if (await act(`${VERDICT[verdict.value].what} #${N}`, () => props.repo.run.gh(['pr', 'review', N, `--${verdict.value}`, ...(text ? ['--body', text] : [])]))) reviewText.value = ''
}
const reviewItems: DropdownMenuItem[] = [
  { label: 'Request changes…', icon: 'i-lucide-file-diff', onSelect: () => startReview('request-changes') },
  { label: 'Comment…', icon: 'i-lucide-message-square', onSelect: () => startReview('comment') },
]

// Check out (§3.1): a local branch that follows it, or a new worktree (W16) beside the repository.
const ws = useWorkspaces()
const tabs = useTabs()
async function remote(): Promise<string> {
  const r = (await props.repo.run.git(['remote'])).split('\n').filter(Boolean)
  return r.includes('origin') ? 'origin' : r[0] ?? 'origin'
}
const checkOut = () => act(`check out #${N}`, () => props.repo.run.gh(['pr', 'checkout', N]), { files: true, live: `Checking out #${N}` })
async function checkOutWorktree(): Promise<void> {
  const cwd = `${props.repo.root.value}-pr-${N}`
  const ok = await act(`check out #${N} in a new worktree`, async () => {
    await props.repo.run.git(['fetch', await remote(), `pull/${N}/head:pr-${N}`])
    await props.repo.run.git(['worktree', 'add', cwd, `pr-${N}`])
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

async function close(): Promise<void> {
  if (await props.repo.ask({ title: `Close #${N}?`, description: `${p.value!.title}\nIt can be reopened later.`, action: 'Close' })) await act(`close #${N}`, () => props.repo.run.gh(['pr', 'close', N]))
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
      ...(open.value && x.isDraft ? [{ label: 'Mark ready', icon: 'i-lucide-circle-check', onSelect: () => void act(`mark #${N} ready`, () => props.repo.run.gh(['pr', 'ready', N])) }] : []),
      ...(open.value ? [{ label: 'Close…', icon: 'i-lucide-circle-x', color: 'error' as const, onSelect: () => void close() }] : []),
      ...(x.state === 'CLOSED' ? [{ label: 'Reopen', icon: 'i-lucide-rotate-ccw', onSelect: () => void act(`reopen #${N}`, () => props.repo.run.gh(['pr', 'reopen', N])) }] : []),
    ],
    [{ label: 'Open on GitHub', icon: 'i-lucide-external-link', onSelect: () => openUrl(x.url) }, copyItem('Copy link', x.url)],
  ]
})

const checks = computed(() => checksOf(p.value?.statusCheckRollup))
const CHECK = {
  pass: { icon: 'i-lucide-circle-check', class: 'text-success' },
  fail: { icon: 'i-lucide-circle-x', class: 'text-error' },
  pending: { icon: 'i-lucide-loader-circle', class: 'text-warning' },
  skip: { icon: 'i-lucide-circle-slash', class: 'text-dimmed' },
}
const talk = computed(() => (p.value ? conversation(p.value) : []))

/** A commit opens in History when it is here; otherwise on GitHub. */
async function openCommit(oid: string): Promise<void> {
  const here = await props.repo.run.git(['cat-file', '-e', `${oid}^{commit}`]).then(() => true, () => false)
  if (here) props.repo.openCommit(oid)
  else await openUrl(`${p.value!.url}/commits/${oid}`)
}

// A file's change, read one file at a time (§2.3): a large request's patches run to megabytes.
const file = ref<{ path: string, diff?: GitDiff, note?: string }>()
async function toggleFile(path: string): Promise<void> {
  if (file.value?.path === path) return void (file.value = undefined)
  file.value = { path }
  try {
    const patch = await props.repo.run.gh(['api', `repos/{owner}/{repo}/pulls/${N}/files`, '--paginate', '--jq', `.[] | select(.filename == ${JSON.stringify(path)}) | .patch`])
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
  <div class="flex flex-col gap-3">
    <UButton
      label="Pull requests"
      icon="i-lucide-chevron-left"
      size="xs"
      variant="link"
      color="neutral"
      class="-ms-1.5 self-start"
      @click="back"
    />
    <p
      v-if="error && !p"
      class="text-xs text-error"
    >
      {{ error }}
    </p>
    <USkeleton
      v-else-if="!p"
      class="h-24 w-full"
    />
    <template v-else>
      <div class="flex flex-col gap-0.5">
        <p class="text-sm text-highlighted">
          <span class="num text-muted">#{{ p.number }}</span> {{ p.title }}
        </p>
        <p class="text-xs text-muted">
          {{ stateLine }}
        </p>
      </div>

      <div class="-ms-2 flex flex-wrap items-center gap-1">
        <UPopover
          v-if="open"
          v-model:open="mergeOpen"
          :content="{ align: 'start' }"
        >
          <UButton
            label="Merge…"
            icon="i-lucide-git-merge"
            size="xs"
            variant="ghost"
            color="neutral"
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
            variant="ghost"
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
              variant="ghost"
              color="neutral"
              aria-label="Other reviews"
              :disabled="repo.busy.value"
            />
          </UDropdownMenu>
        </UFieldGroup>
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
        <UFieldGroup
          v-if="open"
          size="xs"
        >
          <UButton
            label="Check out"
            icon="i-lucide-git-branch"
            variant="ghost"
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
              variant="ghost"
              color="neutral"
              aria-label="Other ways to check out"
              :disabled="repo.busy.value"
            />
          </UDropdownMenu>
        </UFieldGroup>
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

      <SideSection
        title="Description"
        open
      >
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
      </SideSection>

      <SideSection
        v-if="checks.length"
        title="Checks"
        :summary="String(checks.length)"
      >
        <div class="flex flex-col">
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
      >
        <p
          v-if="!talk.length"
          class="side-note"
        >
          Nobody has said anything yet.
        </p>
        <div
          v-for="(t, i) in talk"
          :key="i"
          class="mb-3 flex flex-col gap-1"
        >
          <p class="text-xs text-muted">
            <span class="text-highlighted">{{ t.who }}</span>{{ t.verdict ? ` · ${t.verdict}` : '' }}{{ t.when ? ` · ${ago(t.when)}` : '' }}
          </p>
          <OmpMarkdown
            v-if="t.text.trim()"
            :value="t.text"
            class="text-sm *:my-2 *:first:mt-0 *:last:mb-0"
          />
        </div>
      </SideSection>

      <SideSection
        title="Commits"
        :summary="String(p.commits.length)"
      >
        <div class="flex flex-col">
          <div
            v-for="c in p.commits"
            :key="c.oid"
            class="row"
          >
            <button
              type="button"
              class="pick flex-col items-start! gap-0!"
              @click="openCommit(c.oid)"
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
        <div class="flex flex-col">
          <template
            v-for="f in p.files"
            :key="f.path"
          >
            <div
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
    </template>
  </div>
</template>

<style scoped>
.row { display: flex; align-items: center; margin: 0 -8px; border-radius: 6px; font-size: 13px; color: var(--ui-text); }
.row:hover, .row.on { background: var(--ui-bg-elevated); }
.pick { display: flex; flex: 1; min-width: 0; align-items: center; gap: 8px; padding: 2px 8px; text-align: left; }
</style>
