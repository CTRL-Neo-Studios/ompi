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
import { ALL_BRANCHES, ASIDE, GitError, PullRow, REPO_FIELDS, RepoInfo, gitWords, ghTrouble, inTheWay, parseRefs, refsArgs, runner } from '~/utils/omp/repo'
import { useConflicts } from './useConflicts'
import type { LogFilter, Question, Refs } from '~/utils/omp/repo'
import { inside } from '~/utils/paths'
import { pullRunner, repoTarget, sameRepo } from '~/utils/omp/pulls'
import type { GitLocation } from '~/utils/omp/pulls'

export type GitPart = 'changes' | 'history' | 'pulls'

export interface ActOptions {
  /** It changes files in the working tree: it waits while omp works there, and offers to put
   *  changes aside when git refuses over them. */
  files?: boolean
  /** The resolver handles its own index, retries and failures. Never offer a stash there. */
  resolving?: boolean
  restoring?: boolean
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
      const folder = session.gitFolder.value
      const next = await session.gitStatus()
      if (folder === session.gitFolder.value) {
        status.value = next
        await repo.loadRefs()
      }
    }
    const repo = useRepo(session, status, reload)
    got = { repo, status, readers }
    repos.set(session, got)
  }
  return got
}

/** Tabs keep their own checkout and remote, but serialize writes with the session's Git view. */
export function useBoundRepo(session: Session, location: GitLocation, key: string) {
  const { repo, status } = sessionRepo(session)
  return useRepo(session, status, repo.refresh, { ...location, key, busy: repo.busy, tick: repo.tick, conflicts: repo.conflicts, branch: repo.loadBranchPull })
}

function useRepo(session: Session, status: Ref<GitStatus | undefined>, reload: () => Promise<void>, bound?: GitLocation & { key: string, busy: Ref<boolean>, tick: Ref<number>, conflicts: ReturnType<typeof useConflicts>, branch: () => Promise<void> }) {
  const conflicts = bound?.conflicts ?? useConflicts(session)
  const toast = useToast()
  const overlay = useOverlay()
  const tabs = useTabs()
  const root = computed(() => bound?.root ?? (status.value?.repo ? status.value.root : undefined))
  const local = runner((program, args, cwd) => session.gitRun(program, args, cwd ?? root.value))
  const run = bound?.target ? pullRunner(local, bound.target) : local

  const refs = shallowRef<Refs>({ branches: [] })
  const cur = computed(() => refs.value.branches.find(b => b.current))
  async function loadRefs(): Promise<void> {
    const cwd = root.value
    if (!cwd) return
    const next = parseRefs(await run.git(refsArgs(), cwd))
    if (root.value === cwd) refs.value = next
  }

  const part = ref<GitPart>('changes')
  /** History's filter. A commit opens in a tab of its own (`openCommit`, W49). */
  const filter = ref<LogFilter>({ ...ALL_BRANCHES })
  function showHistory(f: Partial<LogFilter> = {}): void {
    filter.value = { ...ALL_BRANCHES, ...f }
    part.value = 'history'
  }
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
  let read = 0
  async function loadGithub(): Promise<void> {
    const cwd = root.value
    if (!cwd) return
    const id = ++read
    try {
      const info = RepoInfo.parse(JSON.parse(await run.gh(['repo', 'view', '--json', REPO_FIELDS], cwd)))
      const target = repoTarget(cwd, info)
      if (bound?.target && !sameRepo(target, bound.target)) throw new Error('The repository changed. Open its new address before continuing.')
      if (id !== read || root.value !== cwd) return
      github.value = { info }
      const account = bound?.target ? run : pullRunner(local, target)
      const [login] = await Promise.all([account.gh(['api', 'user', '--jq', '.login']), !bound && loadBranchPull()])
      if (id === read && root.value === cwd) me.value = login.trim() || undefined
    }
    catch (e) {
      if (id !== read || root.value !== cwd) return
      github.value = { trouble: ghTrouble(e) }
      branchPull.value = me.value = undefined
    }
  }
  /** The repository and GitHub read, for a request's tab opened before the Git view was. One read
   *  at a time: tabs opening together share it. */
  let readying: Promise<void> | undefined
  function ready(): Promise<void> {
    return readying ??= (async () => {
      if (bound) {
        await Promise.all([loadRefs().catch((e) => {
          if (!bound.target || !/not a git repository/i.test(errorText(e))) throw e
          refs.value = { branches: [] }
        }), (!github.value || 'trouble' in github.value) && loadGithub()])
        return
      }
      if (!status.value) await reload().catch(() => {})
      if (root.value && !github.value) await loadGithub()
    })().finally(() => (readying = undefined))
  }
  async function loadBranchPull(): Promise<void> {
    if (bound) return bound.branch()
    const source = github.value
    const branch = cur.value?.name
    if (!source || 'trouble' in source || !branch) return void (branchPull.value = undefined)
    const next = await run.gh(['pr', 'view', '--json', 'number,title,state,isDraft,author,headRefName,baseRefName,updatedAt,reviewDecision,statusCheckRollup,url'])
      .then(out => PullRow.parse(JSON.parse(out)), () => undefined)
    if (source === github.value && branch === cur.value?.name) branchPull.value = next
  }

  /** A session ompi has open in this repository runs a turn (D4). */
  const ompWorking = computed(() => {
    const stop = conflicts.showing.value?.stop
    const cwd = bound?.root ?? stop?.folder ?? root.value
    return !!cwd && tabs.tabs.value.some((t) => {
      const s = t.kind === 'session' ? tabs.sessionOf(t.id) : undefined
      return !!s?.streaming.value && (inside(cwd, s.target.cwd) !== undefined || (!!stop && inside(stop.list.root, s.target.cwd) !== undefined))
    })
  })

  const ask = (q: Question & { safe?: boolean }): Promise<boolean> => overlay.create(ConfirmModal, { destroyOnClose: true }).open(q).result as Promise<boolean>
  const busy = bound?.busy ?? ref(false)
  /** Run an action; afterwards the repository is read again. False when it didn't happen. */
  async function act(what: string, fn: () => Promise<unknown>, o: ActOptions = {}): Promise<boolean> {
    if (busy.value) return false
    if (o.files && ompWorking.value) {
      toast.add({ title: 'omp is working here', description: `Wait for it, or stop it, then ${what}.`, color: 'warning' })
      return false
    }
    busy.value = true
    const cwd = root.value
    const foreground = tabs.activeSession.value === session && (!bound || session.gitVisible.value === bound.key)
    if (bound) session.gitFailures.delete(bound.key)
    if (bound || o.files) session.gitAction.value = bound?.key ?? '/git'
    if (o.live) session.gitWork.value = o.live
    async function unmerged(restoring = false, open = foreground) {
      if (!cwd || !await run.git(['ls-files', '-u', '-z'], cwd)) return false
      const list = await session.gitConflicts(cwd)
      if (!list.files.length) return false
      conflicts.stopped(list, bound?.root, restoring, open && (!bound || session.gitVisible.value === bound.key))
      return true
    }
    try {
      if (o.files && !o.resolving && await unmerged(false, false)) throw new Error('Resolve the conflicts in Changes before starting another operation.')
      try {
        await fn()
      }
      catch (e) {
        if (o.files && !o.resolving) {
          if (await unmerged(o.restoring)) return false
          if (!o.restoring && inTheWay(e) && cwd) return await aside(what, fn, e, cwd, unmerged)
        }
        throw e
      }
      return !o.files || o.resolving || !await unmerged(o.restoring)
    }
    catch (e) {
      if (o.resolving) throw e
      report(what, e)
      return false
    }
    finally {
      await refresh().catch((e: unknown) => report('refresh Git after the operation', e))
      busy.value = false
      session.gitWork.value = session.gitAction.value = undefined
    }
  }
  /** git refused over uncommitted changes: say so in its words, then, if asked, put them aside,
   *  do it, and bring them back. Changes that don't go back cleanly stay under Stashed. */
  async function aside(what: string, fn: () => Promise<unknown>, e: unknown, cwd: string, unmerged: (restoring?: boolean) => Promise<boolean>): Promise<boolean> {
    const before = await session.gitConflicts(cwd)
    if (before.files.length || before.operation !== 'unmerged-index') throw e
    session.gitWork.value = undefined
    const ok = await ask({ title: 'Uncommitted changes are in the way', description: `git won't ${what} over them:\n${errorText(e)}\nIf Git stops, restore your changes later from Stashed.`, action: 'Put my changes aside, then bring them back', safe: true })
    if (!ok) return false
    session.gitWork.value = 'Putting changes aside'
    const now = await session.gitConflicts(cwd)
    if (now.files.length || now.step !== before.step || now.index !== before.index || cwd !== root.value) throw new Error('The repository changed. Try again.')
    const top = () => run.git(['stash', 'list', '-1', '--format=%H'], cwd)
    const previous = await top()
    await run.git(['stash', 'push', '--include-untracked', '-m', `${ASIDE}${what}`], cwd)
    const saved = await top()
    if (!saved || saved === previous) throw new Error('Git did not put aside any changes. Check Changes before retrying.')
    session.gitWork.value = `Retrying: ${what}`
    try {
      await fn()
    }
    catch (reason) {
      if (!await unmerged()) report(what, reason)
      toast.add({ title: 'Changes still put aside', description: 'When the operation is finished, bring them back from Stashed in Changes.', color: 'warning' })
      return false
    }
    if (await unmerged()) return false
    if ((await session.gitConflicts(cwd)).operation !== 'unmerged-index' || await top() !== saved) {
      toast.add({ title: 'Your changes are still under Stashed in Changes.', color: 'warning' })
      return true
    }
    session.gitWork.value = 'Restoring changes'
    try {
      await run.git(['stash', 'pop'], cwd)
    }
    catch (reason) {
      if (!await unmerged(true)) report('restore the changes from Stashed', reason)
    }
    return true
  }
  function report(what: string, e: unknown): void {
    if (bound) {
      session.gitFailures.set(bound.key, `Couldn’t ${what}: ${errorText(e)}`)
      return
    }
    toast.add({ title: `Couldn't ${what}`, description: e instanceof GitError ? gitWords(e.result) : errorText(e), color: 'error' })
  }

  /** Read the repository again: the view's own read, which reads the branches too. */
  const refresh = (): Promise<void> => reload()

  /** The last palette request the head acted on (`openGit`). */
  const asked = { seq: 0 }
  /** Bumped by the view's refresh: the parts that read GitHub read it again. */
  const tick = bound?.tick ?? ref(0)
  return { session, run, root, refs, cur, loadRefs, part, filter, showHistory, remote, github, branchPull, me, loadGithub, loadBranchPull, ready, ompWorking, ask, busy, act, report, refresh, asked, tick, conflicts }
}
export type Repo = ReturnType<typeof useRepo>
