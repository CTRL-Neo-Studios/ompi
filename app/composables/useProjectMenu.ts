// The way out of a project's "…" menu, shared by the sidebar and Home (plans/W13 O5): hide it from
// the sidebar (its sessions kept; Settings › Projects shows it again), or delete its sessions from
// omp's store after a confirmation. The folder on disk is never touched, except the conversations
// without a project's own folders, which go with them (plans/W23-no-project.md).
import type { DropdownMenuItem } from '@nuxt/ui'
import ConfirmModal from '~/components/ConfirmModal.vue'
import ProjectFoldersModal from '~/components/ProjectFoldersModal.vue'
import { LazyProjectOverviewModal } from '#components'
import { NO_PROJECT } from '~/composables/useWorkspaces'
import type { Workspace } from '~/composables/useWorkspaces'
import { errorText } from '~/utils/background'

export function useProjectOverview() {
  const overlay = useOverlay()
  return (id: string) => overlay.create(LazyProjectOverviewModal, { destroyOnClose: true }).open({ id })
}

export function useProjectFolders() {
  const overlay = useOverlay()
  return (project?: Workspace, initialFolders?: string[]) => overlay.create(ProjectFoldersModal, { destroyOnClose: true }).open({ project, initialFolders }).result
}

/** Creation starts a session except in Settings, where it only adds the project. */
export function useNewProject() {
  const edit = useProjectFolders()
  return async (paths?: string[]) => {
    const w = await edit(undefined, paths)
    if (w) await newSessionIn(w)
  }
}

/** Session search and links include history from outside ompi. Don't run it under an
 *  unrelated project or silently grant it a new working folder. */
export function useOpenHistory() {
  const edit = useProjectFolders()
  const ws = useWorkspaces()
  const tabs = useTabs()
  return async ({ cwd, file }: { cwd: string, file: string }) => {
    let w = ws.byPath(cwd, file)
    if (!w) {
      if (!await edit(undefined, [ws.homeOf(cwd)])) return
      w = ws.byPath(cwd, file)
    }
    if (w) return tabs.openSession({ cwd, file, workspaceId: w.id })
  }
}

export function useProjectMenu(): (w: Workspace) => DropdownMenuItem[] {
  const folders = useProjectFolders()
  const ws = useWorkspaces()
  const tabs = useTabs()
  const toast = useToast()
  const overlay = useOverlay()
  const fail = (title: string) => (e: unknown) => toast.add({ title, description: errorText(e), color: 'error', icon: 'i-lucide-circle-alert' })

  const inProject = (w: Workspace) => tabs.tabs.value.filter(t => t.kind === 'session' && (tabs.sessionOf(t.id)?.target ?? t.target).workspaceId === w.id)

  async function removeProject(w: Workspace) {
    const ok = await overlay.create(ConfirmModal, { destroyOnClose: true }).open({
      title: `Remove ${w.name}?`,
      description: 'This removes the project and its settings from ompi. Its folders and conversations stay on disk.',
      action: 'Remove project',
    }).result
    if (!ok) return
    if (inProject(w).length) throw new Error('Close this project’s tabs first so no work is interrupted.')
    await ws.removeProject(w.id)
  }

  async function deleteAll(w: Workspace): Promise<void> {
    const n = w.sessions.length
    const none = w.id === NO_PROJECT
    const ok = await overlay.create(ConfirmModal, { destroyOnClose: true }).open(none
      ? {
          title: `Delete ${n === 1 ? 'the conversation' : `all ${n} conversations`} without a project?`,
          description: 'They and their artifacts are removed from omp\'s session store, and their folders with whatever omp wrote in them. This can\'t be undone.',
          action: n === 1 ? 'Delete it' : `Delete ${n} conversations`,
        }
      : {
          title: `Delete ${n === 1 ? 'the session' : `all ${n} sessions`} in ${w.name}?`,
          description: 'They and their artifacts are removed from omp\'s session store. The project folder isn\'t touched. This can\'t be undone.',
          action: n === 1 ? 'Delete it' : `Delete ${n} sessions`,
        })
    if (!ok) return
    for (const t of inProject(w)) {
      await tabs.close(t.id)
      if (tabs.tabs.value.includes(t)) return
    }
    await ws.deleteSessions(w.id)
    if (!none) await ws.hideProject(w.id, true)
    toast.add({ title: none ? `Deleted ${n === 1 ? '1 conversation' : `${n} conversations`} without a project` : `Deleted ${n === 1 ? '1 session' : `${n} sessions`} in ${w.name}`, icon: 'i-lucide-trash', color: 'neutral' })
  }

  const remove = (w: Workspace, label: string) => (w.sessions.length ? [{ label, icon: 'i-lucide-trash', color: 'error' as const, onSelect: () => deleteAll(w).catch(fail('Couldn\'t delete the sessions')) }] : [])
  return w => (w.id === NO_PROJECT
    ? remove(w, 'Delete all…')
    : [
        { label: 'Project settings…', icon: 'i-lucide-settings-2', onSelect: () => void folders(w) },
        { label: 'Hide from sidebar', icon: 'i-lucide-eye-off', onSelect: () => ws.hideProject(w.id, true).catch(fail('Couldn\'t hide the project')) },
        { label: 'Remove project…', icon: 'i-lucide-folder-minus', onSelect: () => removeProject(w).catch(fail('Couldn\'t remove the project')) },
        ...remove(w, 'Delete its sessions…'),
      ])
}
