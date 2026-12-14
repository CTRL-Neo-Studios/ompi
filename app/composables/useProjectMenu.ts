// The way out of a project's "…" menu, shared by the sidebar and Home (plans/W13 O5): hide it from
// the sidebar (its sessions kept; Settings › Projects shows it again), or delete its sessions from
// omp's store after a confirmation. The folder on disk is never touched, except the conversations
// without a project's own folders, which go with them (plans/W23-no-project.md).
import type { DropdownMenuItem } from '@nuxt/ui'
import ConfirmModal from '~/components/ConfirmModal.vue'
import ProjectFoldersModal from '~/components/ProjectFoldersModal.vue'
import { NO_PROJECT } from '~/composables/useWorkspaces'
import type { Workspace } from '~/composables/useWorkspaces'
import { errorText } from '~/utils/background'

/** Open a project's Folders… dialog (plans/W56-projects.md §3.2). */
export function useProjectFolders(): (w: Workspace) => Promise<unknown> {
  const overlay = useOverlay()
  return w => overlay.create(ProjectFoldersModal, { destroyOnClose: true }).open({ project: w }).result
}

export function useProjectMenu(): (w: Workspace) => DropdownMenuItem[] {
  const folders = useProjectFolders()
  const ws = useWorkspaces()
  const tabs = useTabs()
  const toast = useToast()
  const overlay = useOverlay()
  const fail = (title: string) => (e: unknown) => toast.add({ title, description: errorText(e), color: 'error', icon: 'i-lucide-circle-alert' })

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
    for (const t of tabs.tabs.value) if (t.kind === 'session' && ws.byPath(tabs.sessionOf(t.id)?.target.cwd ?? t.target.cwd)?.id === w.id) await tabs.close(t.id)
    await ws.deleteSessions(w.path)
    if (!none) await ws.hideFolder(w.path)
    toast.add({ title: none ? `Deleted ${n === 1 ? '1 conversation' : `${n} conversations`} without a project` : `Deleted ${n === 1 ? '1 session' : `${n} sessions`} in ${w.name}`, icon: 'i-lucide-trash', color: 'neutral' })
  }

  const remove = (w: Workspace, label: string) => (w.sessions.length ? [{ label, icon: 'i-lucide-trash', color: 'error' as const, onSelect: () => deleteAll(w).catch(fail('Couldn\'t delete the sessions')) }] : [])
  return w => (w.id === NO_PROJECT
    ? remove(w, 'Delete all…')
    : [
        { label: 'Folders…', icon: 'i-lucide-folders', onSelect: () => void folders(w) },
        { label: 'Hide from sidebar', icon: 'i-lucide-eye-off', onSelect: () => ws.hideFolder(w.path).catch(fail('Couldn\'t hide the project')) },
        ...remove(w, 'Delete its sessions…'),
      ])
}
