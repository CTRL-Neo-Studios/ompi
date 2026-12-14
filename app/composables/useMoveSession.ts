// Moving a session to a new git worktree or another folder (plans/W16-worktrees.md §3.2): omp's
// `/wt` and `/move`, with ompi asking first what the bare commands leave to omp's terminal.
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import LabelModal from '~/components/LabelModal.vue'
import type { Session } from '~/composables/useSession'
import { errorText } from '~/utils/background'
import { host } from '~/utils/omp/host'

/** omp's own default branch for `/wt` (`defaultSessionWorktreeBranch`): `wt/` and the local time. */
export function defaultBranch(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `wt/${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

/** What `/wt` will do, for the question before it: `changes` uncommitted files, whether omp's
 *  `worktree.cleanSource` clears them here, and whether a turn runs. */
export function worktreeNote(changes: number, cleanSource: boolean, running: boolean): string {
  const them = changes === 1 ? 'Its uncommitted change goes' : `Its ${changes} uncommitted changes go`
  return [
    'omp copies the project to a new worktree in its own folder, on a new branch from the current commit, and moves this session there.',
    changes ? `${them} along and ${cleanSource ? `${changes === 1 ? 'is' : 'are'} cleared here` : `stay${changes === 1 ? 's' : ''} here too`}.` : '',
    running ? 'The running turn is stopped first.' : '',
  ].filter(Boolean).join(' ')
}

/** Moving to a folder which isn't part of any project needs the same explicit choice as starting. */
export function useMoveDestination() {
  const edit = useProjectFolders()
  const ws = useWorkspaces()
  return async (cwd: string) => {
    const picked = await openDialog({ directory: true, multiple: false, title: 'Move this session to a project folder', defaultPath: cwd })
    if (typeof picked !== 'string') return
    if (ws.isNoProject(picked)) throw new Error('Choose a folder outside No project.')
    if (ws.byPath(picked)) return picked
    const created = await edit(undefined, [picked])
    return created?.path
  }
}

/** Keep the chosen project until omp reports the new working folder. */
export async function moveToProject(s: Session, { id, path }: { id: string, path: string }): Promise<void> {
  s.target.moveTo = { id, path }
  try {
    await s.prompt(`/move ${path}`)
  }
  catch (e) {
    s.target.moveTo = undefined
    throw e
  }
}

export function useMoveSession() {
  const overlay = useOverlay()
  const destination = useMoveDestination()
  const toast = useToast()
  const fail = (e: unknown) => toast.add({ title: 'Couldn\'t move the session', description: errorText(e), color: 'error' })

  async function toWorktree(s: Session): Promise<void> {
    try {
      const status = s.caps.value.git ? await s.gitStatus() : undefined
      if (status && !status.repo) {
        toast.add({ title: 'This folder isn\'t in a git repository', description: 'Only a repository can have worktrees.', color: 'warning' })
        return
      }
      const clean = await host.ompConfigList().then(c => c['worktree.cleanSource']?.value === true, () => false)
      const changes = status?.repo ? new Set([...status.staged, ...status.unstaged].map(f => f.path)).size : 0
      const branch = await overlay.create(LabelModal, { destroyOnClose: true }).open({
        title: 'Move to a new worktree',
        description: worktreeNote(changes, clean, s.streaming.value),
        initial: defaultBranch(),
        action: 'Move',
      })
      if (branch) await s.prompt(`/wt ${branch}`)
    }
    catch (e) {
      fail(e)
    }
  }

  async function toFolder(s: Session): Promise<void> {
    try {
      const picked = await destination(s.target.cwd)
      if (typeof picked === 'string') await s.prompt(`/move ${picked}`)
    }
    catch (e) {
      fail(e)
    }
  }

  return { toWorktree, toFolder }
}
