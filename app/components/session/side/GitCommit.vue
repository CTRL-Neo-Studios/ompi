<script lang="ts">
import type { ContextMenuItem } from '@nuxt/ui'
import { openUrl } from '@tauri-apps/plugin-opener'
import LabelModal from '~/components/LabelModal.vue'
import type { Repo } from '~/composables/useRepo'
import type { Session } from '~/composables/useSession'
import type { PullTarget } from '~/utils/omp/pulls'
import { repoTarget } from '~/utils/omp/pulls'
import { errorText } from '~/utils/background'
import { copyItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import type { GitDiff } from '~/utils/omp/git'
import { COMMIT_FORMAT, checksOf, githubSlug, parseCommit, parseNumstat, resetQuestion } from '~/utils/omp/repo'
import type { CommitFile } from '~/utils/omp/repo'
import { baseName } from '~/utils/paths'
import { reviewArgs } from '~/utils/omp/review'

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
      const other = reviewArgs(repo.root.value)
      await session.prompt(`/review ${other ? `${other} ` : ''}the commit ${short(c)}`)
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
// One commit in a sidebar tab of its own (plans/W49-more-in-tabs.md §3.1, after
// plans/W33-git-window.md §3.1 "A commit"). At the top, kept there: its subject, hash, author,
// date, whether it is to push or to pull, and its actions. Below, scrolled, on cards: its whole
// message, the branches and tags that hold it, its parents (each opening its own tab), the pull
// request it came in and its checks (GitHub's, when there is a GitHub), and its files with the
// chosen file's change under them. Read when first shown; where it is, again as branches move.

const props = defineProps<{ session: Session, repo: Repo, target?: PullTarget, sha: string, active: boolean }>()
const emit = defineEmits<{ look: [look: { title: string }] }>()
const repo = props.repo
const location = computed(() => props.target ?? (repo.github.value && 'info' in repo.github.value ? repoTarget(repo.root.value!, repo.github.value.info) : undefined))
const a = useCommitActions(props.session, repo)

const info = shallowRef<ReturnType<typeof parseCommit>>()
const files = shallowRef<CommitFile[]>([])
const error = ref('')
const chosen = ref<CommitFile>()
const diff = shallowRef<GitDiff>()
const diffError = ref('')
const parents = shallowRef<{ sha: string, subject: string }[]>([])
const pull = shallowRef<{ number: number, title: string, url: string }>()
const checkRuns = shallowRef<Parameters<typeof checksOf>[0]>([])

let read = false
async function load(): Promise<void> {
  read = true
  try {
    await repo.ready()
    const [head, numstat] = await Promise.all([
      a.git(['show', '-s', `--format=${COMMIT_FORMAT}`, props.sha]),
      a.git(['show', '--format=', '--numstat', '-z', '-M', '--diff-merges=first-parent', props.sha]),
    ])
    info.value = parseCommit(head)
    files.value = parseNumstat(numstat)
    error.value = ''
    emit('look', { title: subject.value })
  }
  catch (e) {
    error.value = errorText(e)
    return
  }
  const ps = info.value.parents
  void (ps.length ? a.git(['show', '-s', '--format=%H%x00%s', ...ps]) : Promise.resolve(''))
    .then(out => (parents.value = out.split('\n').filter(Boolean).map((l) => {
      const [sha = '', subject = ''] = l.split('\0')
      return { sha, subject }
    })), () => {})
  void loadPlace()
  // GitHub's view of it, when there is one: the request it came in, and its checks. A commit
  // GitHub doesn't have yet answers with an error, which means neither.
  if (repo.github.value && 'info' in repo.github.value) {
    void repo.run.gh(['api', `repos/{owner}/{repo}/commits/${props.sha}/pulls`, '--jq', '[.[] | {number, title, url:.html_url}][0]'])
      .then(out => (pull.value = out.trim() && out.trim() !== 'null' ? JSON.parse(out) : undefined), () => {})
    void repo.run.gh(['api', `repos/{owner}/{repo}/commits/${props.sha}/check-runs`, '--jq', '[.check_runs[] | {name, status: (.status | ascii_upcase), conclusion: (.conclusion // "" | ascii_upcase), detailsUrl: .html_url}]'])
      .then(out => (checkRuns.value = JSON.parse(out)), () => {})
  }
}
watch(() => props.active, on => on && !read && void load(), { immediate: true })

// Where it is: the branches and tags that hold it, and whether it waits to be pushed or pulled.
const on = shallowRef<string[]>([])
const tags = shallowRef<string[]>([])
const track = ref<string>()
async function loadPlace(): Promise<void> {
  const lines = (out: string) => out.split('\n').map(s => s.trim()).filter(s => s && !s.endsWith('/HEAD'))
  const up = repo.cur.value?.upstream
  const inside = (ref: string) => a.git(['merge-base', '--is-ancestor', props.sha, ref]).then(() => true, () => false)
  const [b, t, inHead, inUp] = await Promise.all([
    a.git(['branch', '-a', '--contains', props.sha, '--format=%(refname:short)']).then(lines, () => []),
    a.git(['tag', '--contains', props.sha]).then(lines, () => []),
    inside('HEAD'),
    up ? inside(up) : Promise.resolve(true),
  ])
  on.value = b
  tags.value = t
  track.value = inHead && !inUp ? 'to push' : inUp && !inHead && up ? 'to pull' : undefined
}
watch(() => repo.refs.value.branches.map(b => `${b.ref} ${b.sha}`).join('\n'), () => read && info.value && void loadPlace())

const subject = computed(() => info.value?.message.split('\n', 1)[0] ?? '')
const body = computed(() => info.value?.message.slice(subject.value.length).trim() ?? '')
const it = computed(() => info.value && { sha: info.value.sha, parents: info.value.parents, subject: subject.value })
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const checks = computed(() => checksOf(checkRuns.value))
const CHECK = {
  pass: { icon: 'i-lucide-circle-check', class: 'text-success' },
  fail: { icon: 'i-lucide-circle-x', class: 'text-error' },
  pending: { icon: 'i-lucide-loader-circle', class: 'text-warning' },
  skip: { icon: 'i-lucide-circle-slash', class: 'text-dimmed' },
}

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
  [{ label: 'Open in a tab', icon: 'i-lucide-panel-top-open', onSelect: () => openDiff(`c:${props.sha}`, f.path, location.value) }],
  [{ label: 'Show history', icon: 'i-lucide-history', disabled: sessionRepo(props.session).repo.root.value !== repo.root.value, onSelect: () => openGit(`history:${repo.root.value}/${f.path}`) }, copyItem('Copy path', f.path)],
]
</script>

<template>
  <div class="tab-pane">
    <p
      v-if="error"
      class="mx-3.5 text-xs text-error"
    >
      {{ error }}
    </p>
    <template v-else-if="info && it">
      <!-- What it is and what can be done to it stay at the top (§3.1). -->
      <div class="tab-top">
        <div class="flex flex-col gap-0.5">
          <p class="text-base font-semibold text-highlighted">
            {{ subject }}
          </p>
          <p class="text-xs text-muted">
            <span class="num">{{ info.sha.slice(0, 7) }}</span> · {{ info.author }} · {{ when(info.date) }}<template v-if="track">
              · {{ track }}
            </template>
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <UButton
            label="Revert"
            size="xs"
            variant="outline"
            color="neutral"
            :disabled="repo.busy.value"
            @click="a.revert(it)"
          />
          <UButton
            label="New branch here…"
            size="xs"
            variant="outline"
            color="neutral"
            :disabled="repo.busy.value"
            @click="a.newBranch(it)"
          />
          <UButton
            label="Review…"
            size="xs"
            variant="outline"
            color="neutral"
            :disabled="session.streaming.value"
            @click="a.review(it)"
          />
          <UDropdownMenu :items="a.more(it)">
            <UButton
              icon="i-lucide-ellipsis"
              size="xs"
              variant="ghost"
              color="neutral"
              aria-label="More actions"
            />
          </UDropdownMenu>
        </div>
      </div>

      <div
        v-fade-edges
        class="tab-scroll"
      >
        <div class="flex flex-col gap-4">
          <section v-if="body">
            <div class="side-sec">
              Message
            </div>
            <p class="tab-card text-sm whitespace-pre-wrap">
              {{ body }}
            </p>
          </section>

          <section>
            <div class="side-sec">
              On
            </div>
            <div class="tab-card flex flex-col gap-1 text-sm">
              <p v-if="on.length">
                <span
                  v-for="(b, i) in on"
                  :key="b"
                ><span class="text-highlighted">{{ b }}</span><span
                  v-if="i < on.length - 1"
                  class="text-dimmed"
                > · </span></span>
              </p>
              <p
                v-else
                class="text-muted"
              >
                Not on any branch.
              </p>
              <p
                v-if="tags.length"
                class="text-xs text-muted"
              >
                Tagged {{ tags.join(', ') }}
              </p>
            </div>
          </section>

          <section v-if="parents.length">
            <div class="side-sec">
              {{ parents.length > 1 ? 'Parents' : 'Parent' }}
            </div>
            <div class="tab-card list">
              <div
                v-for="(c, i) in parents"
                :key="c.sha"
                class="row"
              >
                <button
                  type="button"
                  class="pick"
                  :title="i === 0 && parents.length > 1 ? 'The branch it was merged into' : undefined"
                  @click="openCommit(c.sha, location)"
                >
                  <span class="num shrink-0 text-muted">{{ c.sha.slice(0, 7) }}</span>
                  <span class="min-w-0 flex-1 truncate">{{ c.subject }}</span>
                  <span
                    v-if="i === 0 && parents.length > 1"
                    class="shrink-0 text-xs text-dimmed"
                  >merged into</span>
                </button>
              </div>
            </div>
          </section>

          <section v-if="pull">
            <div class="side-sec">
              Pull request
            </div>
            <div class="tab-card list">
              <div class="row">
                <button
                  type="button"
                  class="pick"
                  @click="openPull(pull.url, location)"
                >
                  <UIcon
                    name="i-lucide-git-pull-request"
                    class="size-3.5 shrink-0 text-dimmed"
                  />
                  <span class="num shrink-0 text-muted">#{{ pull.number }}</span>
                  <span class="min-w-0 flex-1 truncate">{{ pull.title }}</span>
                </button>
              </div>
            </div>
          </section>

          <SideSection
            v-if="checks.length"
            title="Checks"
            :summary="String(checks.length)"
          >
            <div class="tab-card list">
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
                </button>
              </div>
            </div>
          </SideSection>

          <section>
            <div class="side-sec">
              Files <span class="num">· {{ files.length }}</span>
            </div>
            <div class="tab-card list">
              <template
                v-for="f in files"
                :key="f.path"
              >
                <div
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
                <div
                  v-if="chosen === f"
                  class="my-1"
                >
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
                </div>
              </template>
            </div>
          </section>
        </div>
      </div>
    </template>
    <USkeleton
      v-else
      class="mx-3.5 h-24"
    />
  </div>
</template>

<style scoped>
.row { display: flex; align-items: center; margin: 0 -4px; border-radius: 6px; font-size: 13px; color: var(--ui-text); }
.row:hover, .row.on { background: var(--ui-bg-elevated); }
.pick { display: flex; flex: 1; min-width: 0; align-items: center; gap: 8px; padding: 3px 4px; text-align: left; }
</style>
