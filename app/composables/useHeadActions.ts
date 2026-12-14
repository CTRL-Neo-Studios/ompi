// Fetch, pull, push and the rest of the Git view's head (plans/W33-git-window.md §3.2), shared
// with the branch list, which finds them too (plans/W57-branch-dropdown.md §3.1).
import ConfirmModal from '~/components/ConfirmModal.vue'
import type { Repo } from '~/composables/useRepo'
import { forcePushQuestion } from '~/utils/omp/repo'
import type { HeadOp } from '~/utils/omp/repo'

export function useHeadActions(repo: Repo) {
  const toast = useToast()
  const overlay = useOverlay()
  const git = repo.run.git
  const cur = repo.cur
  const name = () => cur.value?.name ?? 'HEAD'

  const fetch = () => repo.act('fetch', () => git(['fetch', '--all', '--prune']), { live: 'Fetching' })
  /** Pull. When both sides moved and git isn't set to merge or rebase, git refuses to guess
   *  (W33.D6): ask which, in words, before running it. */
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
    await repo.act(`pull into ${name()}`, () => git(['pull', ...(how ? [how] : [])]), { files: true, live: `Pulling into ${name()}` })
  }
  const push = () => repo.act(`push ${name()}`, () => git(['push']), { live: `Pushing ${name()}` })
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
    // W33.D7: never the repository's default branch, and only with lease.
    if (b.upstream.endsWith(`/${repo.refs.value.defaultBranch}`)) {
      return void toast.add({ title: `ompi doesn't replace ${b.upstream}`, description: 'It is the repository\'s default branch: pull, then push.', color: 'warning' })
    }
    if (await repo.ask(forcePushQuestion(b))) await repo.act(`push ${b.name}`, () => git(['push', '--force-with-lease']), { live: `Pushing ${b.name}` })
  }
  const stash = () => repo.act('put the changes aside', () => git(['stash', 'push', '--include-untracked']), { files: true })
  /** The head's one button's action (`nextOp`). */
  const DO: Record<HeadOp, () => Promise<unknown>> = { fetch, pull: () => pull(), push, publish }
  return { fetch, pull, push, publish, forcePush, stash, DO }
}
