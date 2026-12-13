// What the Git view and pull request tabs share (plans/W33-git-window.md §3,
// plans/W47-pull-requests.md §3.7): git and gh through the bridge, the branches, which part is
// shown, and how an action runs. One per session (`sessionRepo`), so a request's tab works with
// the Git view never opened. An action that changes files waits while omp works in the
// repository (D4); one git refuses over uncommitted changes offers to put them aside and bring
// them back (D5); one that stops on conflicts sends the user to Changes.
import { computed, ref, shallowRef } from 'vue'
import type { Ref } from 'vue'
import ConfirmModal from '~/components/ConfirmModal.vue'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import type { GitStatus } from '~/utils/omp/git'
import { ALL_BRANCHES, ASIDE, GitError, PullRow, REPO_FIELDS, RepoInfo, gitWords, ghTrouble, inTheWay, parseRefs, refsArgs, runner, stopped } from '~/utils/omp/repo'
import type { LogFilter, Question, Refs } from '~/utils/omp/repo'
import { inside } from '~/utils/paths'

export type GitPart = 'changes' | 'history' | 'pulls'

export interface ActOptions {
  /** It changes files in the working tree: it waits while omp works there, and offers to put
   *  changes aside when git refuses over them. */
  files?: boolean
  /** What the live line says while it runs ("Pushing dev"). */
  live?: string
}

/** The session's repository handle, made when first asked for. `readers` are the views that
 *  read the repository again after an action (the Git view's full read); with none, the status
 *  and branches are read here. */
const repos = new WeakMap<Session, { repo: Repo, status: Ref<GitStatus | undefined>, readers: Set<() => Promise<void>> }>()
export function sessionRepo(session: Session) {
  let got = repos.get(session)
  if (!got) {
    const status = ref<GitStatus>()
    const readers = new Set<() => Promise<void>>()
    const reload = async (): Promise<void> => {
      if (readers.size) return void await Promise.all([...readers].map(f => f()))
      status.value = await session.gitStatus()
      await repo.loadRefs()
    }
    const repo = useRepo(session, status, reload)
    got = { repo, status, readers }
    repos.set(session, got)
  }
  return got
}

function useRepo(session: Session, status: Ref<GitStatus | undefined>, reload: () => Promise<void>) {
  const toast = useToast()
  const overlay = useOverlay()
  const tabs = useTabs()
  const root = computed(() => (status.value?.repo ? status.value.root : undefined))
  // From the repository's top, where git's paths start, wherever the session's folder is in it.
  const run = runner((program, args, cwd) => session.gitRun(program, args, cwd ?? root.value))

  const refs = shallowRef<Refs>({ branches: [] })
  const cur = computed(() => refs.value.branches.find(b => b.current))
  async function loadRefs(): Promise<void> {
    if (!root.value) return
    refs.value = parseRefs(await run.git(refsArgs()))
  }

  const part = ref<GitPart>('changes')
  /** History's filter, and the commit opened in its place. */
  const filter = ref<LogFilter>({ ...ALL_BRANCHES })
  const commit = ref<string>()
  function showHistory(f: Partial<LogFilter> = {}): void {
    filter.value = { ...ALL_BRANCHES, ...f }
    commit.value = undefined
    part.value = 'history'
  }
  function openCommit(sha: string): void {
    commit.value = sha
    part.value = 'history'
  }
  /** Back from a commit to History's list. */
  const closeCommit = (): void => void (commit.value = undefined)
  /** The remote a branch with no upstream goes to: origin, else the first there is. */
  async function remote(): Promise<string | undefined> {
    const all = (await run.git(['remote'])).split('\n').filter(Boolean)
    return all.includes('origin') ? 'origin' : all[0]
  }

  // GitHub, read when asked for: each call takes about a second (§2.3).
  const github = shallowRef<{ info: RepoInfo } | { trouble: string }>()
  /** The current branch's request, for the head's second line. */
  const branchPull = shallowRef<PullRow>()
  /** The user's GitHub login: whose comments are theirs, whose review is asked for (W47). */
  const me = shallowRef<string>()
  async function loadGithub(): Promise<void> {
    if (!root.value) return
    try {
      github.value = { info: RepoInfo.parse(JSON.parse(await run.gh(['repo', 'view', '--json', REPO_FIELDS]))) }
    }
    catch (e) {
      github.value = { trouble: ghTrouble(e) }
      branchPull.value = undefined
      return
    }
    await Promise.all([loadBranchPull(), run.gh(['api', 'user', '--jq', '.login']).then(out => (me.value = out.trim() || undefined), () => {})])
  }
  /** The repository and GitHub read, for a request's tab opened before the Git view was. One read
   *  at a time: tabs opening together share it. */
  let readying: Promise<void> | undefined
  function ready(): Promise<void> {
    return readying ??= (async () => {
      if (!status.value) await reload().catch(() => {})
      if (root.value && !github.value) await loadGithub()
    })().finally(() => (readying = undefined))
  }
  async function loadBranchPull(): Promise<void> {
    if (!github.value || 'trouble' in github.value || !cur.value) return void (branchPull.value = undefined)
    branchPull.value = await run.gh(['pr', 'view', '--json', 'number,title,state,isDraft,author,headRefName,baseRefName,updatedAt,reviewDecision,statusCheckRollup'])
      .then(out => PullRow.parse(JSON.parse(out)), () => undefined)
  }

  /** A session ompi has open in this repository runs a turn (D4). */
  const ompWorking = computed(() => !!root.value && tabs.tabs.value.some((t) => {
    const s = t.kind === 'session' ? tabs.sessionOf(t.id) : undefined
    return !!s?.streaming.value && inside(root.value!, s.target.cwd) !== undefined
  }))

  const ask = (q: Question & { safe?: boolean }): Promise<boolean> => overlay.create(ConfirmModal, { destroyOnClose: true }).open(q).result as Promise<boolean>
  const busy = ref(false)
  /** Run an action; afterwards the repository is read again. False when it didn't happen. */
  async function act(what: string, fn: () => Promise<unknown>, o: ActOptions = {}): Promise<boolean> {
    if (busy.value) return false
    if (o.files && ompWorking.value) {
      toast.add({ title: 'omp is working here', description: `Wait for it, or stop it, then ${what}.`, color: 'warning' })
      return false
    }
    busy.value = true
    if (o.live) session.gitWork.value = o.live
    try {
      await fn()
      return true
    }
    catch (e) {
      if (o.files && inTheWay(e)) return await aside(what, fn, e)
      report(what, e)
      return false
    }
    finally {
      busy.value = false
      session.gitWork.value = undefined
      await refresh()
    }
  }
  /** git refused over uncommitted changes: say so in its words, then, if asked, put them aside,
   *  do it, and bring them back. Changes that don't go back cleanly stay under Stashed. */
  async function aside(what: string, fn: () => Promise<unknown>, e: unknown): Promise<boolean> {
    const ok = await ask({ title: `Uncommitted changes are in the way`, description: `git won't ${what} over them:\n${errorText(e)}`, action: 'Put my changes aside, then bring them back', safe: true })
    if (!ok) return false
    try {
      await run.git(['stash', 'push', '--include-untracked', '-m', `${ASIDE}${what}`])
    }
    catch (e2) {
      report('put the changes aside', e2)
      return false
    }
    let done = true
    try {
      await fn()
    }
    catch (e3) {
      done = false
      report(what, e3)
    }
    try {
      await run.git(['stash', 'pop'])
    }
    catch (e4) {
      // git's own report here is its whole status; the files show in Changes anyway.
      const conflicts = stopped(e4)
      if (conflicts) part.value = 'changes'
      toast.add({
        title: 'Your changes are still put aside',
        description: conflicts ? 'They clash with what is here now: resolve the conflicts in Changes. The copy put aside stays under Stashed until you drop it.' : `They didn't go back, so they stay under Stashed in Changes: ${errorText(e4).split('\n')[0]}`,
        color: 'warning',
      })
    }
    return done
  }
  function report(what: string, e: unknown): void {
    if (stopped(e)) {
      part.value = 'changes'
      toast.add({ title: 'Stopped on conflicts', description: 'Resolve them in Changes, then Continue, or Abort.', color: 'warning' })
      return
    }
    toast.add({ title: `Couldn't ${what}`, description: e instanceof GitError ? gitWords(e.result) : errorText(e), color: 'error' })
  }

  /** Read the repository again: the view's own read, which reads the branches too. */
  const refresh = (): Promise<void> => reload()

  /** The last palette request the head acted on (`openGit`). */
  const asked = { seq: 0 }
  /** Bumped by the view's refresh: the parts that read GitHub read it again. */
  const tick = ref(0)
  return { session, run, root, refs, cur, loadRefs, part, filter, commit, showHistory, openCommit, openPull, closeCommit, remote, github, branchPull, me, loadGithub, loadBranchPull, ready, ompWorking, ask, busy, act, report, refresh, asked, tick }
}
export type Repo = ReturnType<typeof useRepo>
