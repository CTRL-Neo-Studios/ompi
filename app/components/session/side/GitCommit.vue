<script lang="ts">
import type { ContextMenuItem } from '@nuxt/ui'
import { openUrl } from '@tauri-apps/plugin-opener'
import LabelModal from '~/components/LabelModal.vue'
import type { Repo } from '~/composables/useRepo'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { copyItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import type { GitDiff } from '~/utils/omp/git'
import { COMMIT_FORMAT, githubSlug, parseCommit, parseNumstat, resetQuestion } from '~/utils/omp/repo'
import type { CommitFile } from '~/utils/omp/repo'
import { baseName } from '~/utils/paths'

/** What an action needs of a commit. */
export interface CommitRef { sha: string, parents: string[], subject: string }

/** What can be done to a commit (plans/W33-git-window.md §3.1 "On a commit"), shared by the
 *  opened commit and History's rows. git runs at the repository's top, as the paths it prints
 *  and is given are from there. */
export function useCommitActions(session: Session, repo: Repo) {
  const overlay = useOverlay()
  const git = (args: string[]) => repo.run.git(args, repo.root.value)
  // Without gh, the remote's own URL says where the repository is on GitHub.
  const origin = ref<string>()
  void git(['remote', 'get-url', 'origin']).then((u) => {
    const slug = githubSlug(u)
    origin.value = slug && `https://github.com/${slug}`
  }, () => {})
  const web = computed(() => (repo.github.value && 'info' in repo.github.value ? repo.github.value.info.url : origin.value))

  const branch = () => repo.cur.value?.name ?? 'HEAD'
  const short = (c: CommitRef) => c.sha.slice(0, 7)
  // A merge is taken against its first parent, the branch it was merged into.
  const mainline = (c: CommitRef) => (c.parents.length > 1 ? ['-m', '1'] : [])

  const revert = (c: CommitRef) => repo.act(`revert ${short(c)}`, () => git(['revert', '--no-edit', ...mainline(c), c.sha]), { files: true, live: `Reverting ${short(c)}` })
  async function newBranch(c: CommitRef): Promise<void> {
    const name = await overlay.create(LabelModal, { destroyOnClose: true }).open({ title: 'New branch here', description: `It starts at ${short(c)}, and ompi switches to it.`, action: 'Create' }).result as string | undefined
    if (name) await repo.act(`create the branch ${name}`, () => git(['switch', '-c', name, c.sha]), { files: true })
  }
  async function review(c: CommitRef): Promise<void> {
    try {
      await session.prompt(`/review the commit ${short(c)} (${c.subject})`)
    }
    catch (e) {
      repo.report('ask omp to review', e)
    }
  }
  async function reset(c: CommitRef, mode: 'soft' | 'mixed' | 'hard'): Promise<void> {
    if (mode === 'hard') {
      // Untracked files stay through a hard reset, so they aren't counted.
      const changed = await git(['status', '--porcelain', '--untracked-files=no']).then(o => o.split('\n').filter(Boolean).length, () => 0)
      if (!(await repo.ask(resetQuestion(c.sha, branch(), 'hard', changed)))) return
    }
    await repo.act(`reset ${branch()} to ${short(c)}`, () => git(['reset', `--${mode}`, c.sha]), { files: true })
  }

  /** The less used actions: the opened commit's ⋯ menu. */
  const more = (c: CommitRef): ContextMenuItem[][] => [
    [copyItem('Copy the hash', c.sha)],
    [
      { label: 'Check it out', icon: 'i-lucide-git-commit-horizontal', disabled: repo.busy.value, onSelect: () => void repo.act(`check out ${short(c)}`, () => git(['switch', '--detach', c.sha]), { files: true }) },
      { label: `Cherry-pick onto ${branch()}`, icon: 'i-lucide-cherry', disabled: repo.busy.value, onSelect: () => void repo.act(`cherry-pick ${short(c)}`, () => git(['cherry-pick', ...mainline(c), c.sha]), { files: true }) },
      { label: `Reset ${branch()} to here`, icon: 'i-lucide-history', disabled: repo.busy.value, children: [
        { label: 'Keep the changes staged', onSelect: () => void reset(c, 'soft') },
        { label: 'Keep them unstaged', onSelect: () => void reset(c, 'mixed') },
        { label: 'Throw them away…', color: 'error' as const, onSelect: () => void reset(c, 'hard') },
      ] },
    ],
    ...(web.value ? [[{ label: 'Open on GitHub', icon: 'i-lucide-external-link', onSelect: () => openUrl(`${web.value}/commit/${c.sha}`) }]] : []),
  ]
  /** Every action: a History row's menu. */
  const menu = (c: CommitRef): MenuItems => [
    [
      { label: 'Revert', icon: 'i-lucide-undo-2', disabled: repo.busy.value, onSelect: () => void revert(c) },
      { label: 'New branch here…', icon: 'i-lucide-git-branch-plus', disabled: repo.busy.value, onSelect: () => void newBranch(c) },
      { label: 'Review…', icon: 'i-lucide-scan-search', disabled: session.streaming.value, onSelect: () => void review(c) },
    ],
    ...more(c),
  ]
  return { git, revert, newBranch, review, more, menu }
}
</script>

<script setup lang="ts">
// One commit, opened in History's place (plans/W33-git-window.md §3.1 "A commit", §3.2): a
// line back to History; its subject, hash, author, date and message; its actions in one line,
// the less used in a menu; its files with counts, and the chosen file's change under them, drawn
// as Changes draws a diff, without the staging actions.

/** `track`: "to push" or "to pull", when the commit is either. */
const props = defineProps<{ session: Session, repo: Repo, sha: string, track?: string }>()
const a = useCommitActions(props.session, props.repo)
const { commit } = props.repo

const info = shallowRef<ReturnType<typeof parseCommit>>()
const files = shallowRef<CommitFile[]>([])
const error = ref('')
const expanded = ref(false)
const chosen = ref<CommitFile>()
const diff = shallowRef<GitDiff>()
const diffError = ref('')

watch(() => props.sha, async (sha) => {
  info.value = chosen.value = diff.value = undefined
  files.value = []
  expanded.value = false
  try {
    const [head, numstat] = await Promise.all([
      a.git(['show', '-s', `--format=${COMMIT_FORMAT}`, sha]),
      a.git(['show', '--format=', '--numstat', '-z', '-M', '--diff-merges=first-parent', sha]),
    ])
    if (sha !== props.sha) return
    info.value = parseCommit(head)
    files.value = parseNumstat(numstat)
    error.value = ''
  }
  catch (e) {
    if (sha === props.sha) error.value = errorText(e)
  }
}, { immediate: true })

const subject = computed(() => info.value?.message.split('\n', 1)[0] ?? '')
const body = computed(() => info.value?.message.slice(subject.value.length).trim() ?? '')
const it = computed(() => info.value && { sha: info.value.sha, parents: info.value.parents, subject: subject.value })
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** Output the bridge cuts (about 900 KB) is too large to draw. */
const CUT = 900_000
async function show(f: CommitFile): Promise<void> {
  chosen.value = f
  diff.value = undefined
  diffError.value = ''
  try {
    const out = await a.git(['show', '--format=', '--no-ext-diff', '-M', '--diff-merges=first-parent', props.sha, '--', f.path, ...(f.origPath ? [f.origPath] : [])])
    if (chosen.value?.path !== f.path) return
    diff.value = out.length >= CUT ? { kind: 'tooLarge', bytes: out.length } : /^Binary files /m.test(out) ? { kind: 'binary' } : { kind: 'text', diff: out }
  }
  catch (e) {
    if (chosen.value?.path === f.path) diffError.value = errorText(e)
  }
}
const toggle = (f: CommitFile) => (chosen.value?.path === f.path ? (chosen.value = diff.value = undefined) : void show(f))
const dir = (p: string) => /^.*[\\/]/.exec(p)?.[0].slice(0, -1) ?? ''
const fileMenu = (f: CommitFile): MenuItems => [
  [{ label: 'Show history', icon: 'i-lucide-history', onSelect: () => props.repo.showHistory({ path: f.path }) }, copyItem('Copy path', f.path)],
]
</script>

<template>
  <div class="flex flex-col gap-3">
    <UButton
      icon="i-lucide-chevron-left"
      label="History"
      size="xs"
      variant="link"
      color="neutral"
      class="-ms-1.5 self-start px-0"
      @click="commit = undefined"
    />
    <p
      v-if="error"
      class="text-xs text-error"
    >
      {{ error }}
    </p>
    <template v-else-if="info && it">
      <div class="flex flex-col gap-1">
        <p class="text-sm font-semibold">
          {{ subject }}
        </p>
        <p class="text-xs text-muted">
          <span class="num">{{ info.sha.slice(0, 7) }}</span> · {{ info.author }} · {{ when(info.date) }}<template v-if="track">
            · {{ track }}
          </template>
        </p>
        <p
          v-if="body"
          class="whitespace-pre-wrap text-xs text-muted"
          :class="{ 'line-clamp-2': !expanded }"
        >
          {{ body }}
        </p>
        <UButton
          v-if="body && !expanded && (body.split('\n').length > 2 || body.length > 160)"
          label="more"
          size="xs"
          variant="link"
          color="neutral"
          class="self-start px-0"
          @click="expanded = true"
        />
      </div>

      <div class="flex flex-wrap items-center gap-1">
        <UButton
          label="Revert"
          size="xs"
          variant="outline"
          :disabled="repo.busy.value"
          @click="a.revert(it)"
        />
        <UButton
          label="New branch here…"
          size="xs"
          variant="outline"
          :disabled="repo.busy.value"
          @click="a.newBranch(it)"
        />
        <UButton
          label="Review…"
          size="xs"
          variant="outline"
          :disabled="session.streaming.value"
          @click="a.review(it)"
        />
        <UDropdownMenu :items="a.more(it)">
          <UButton
            icon="i-lucide-ellipsis"
            size="xs"
            variant="ghost"
            aria-label="More actions"
          />
        </UDropdownMenu>
      </div>

      <section>
        <div class="side-sec">
          Files <span class="num">· {{ files.length }}</span>
        </div>
        <div class="flex flex-col">
          <div
            v-for="f in files"
            :key="f.path"
            v-menu="() => fileMenu(f)"
            class="row"
            :class="{ on: chosen === f }"
          >
            <button
              type="button"
              class="pick"
              :title="f.origPath ? `${f.origPath} → ${f.path}` : f.path"
              :aria-expanded="chosen === f"
              @click="toggle(f)"
            >
              <span class="min-w-0 flex-1 truncate">{{ baseName(f.path) }} <span class="text-dimmed">{{ dir(f.path) }}</span></span>
              <span
                v-if="f.additions !== undefined"
                class="num shrink-0 text-xs"
              ><span class="text-success">+{{ f.additions }}</span> <span class="text-error">−{{ f.deletions }}</span></span>
              <span
                v-else
                class="shrink-0 text-xs text-muted"
              >binary</span>
            </button>
          </div>
        </div>
      </section>

      <section v-if="chosen">
        <div class="side-sec truncate">
          {{ chosen.path }}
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
        />
        <USkeleton
          v-else
          class="h-24 w-full"
        />
      </section>
    </template>
    <USkeleton
      v-else
      class="h-24 w-full"
    />
  </div>
</template>

<style scoped>
.row { display: flex; align-items: center; margin: 0 -8px; border-radius: 6px; font-size: 13px; color: var(--ui-text); }
.row:hover, .row.on { background: var(--ui-bg-elevated); }
.pick { display: flex; flex: 1; min-width: 0; align-items: center; gap: 8px; padding: 2px 8px; text-align: left; }
</style>
