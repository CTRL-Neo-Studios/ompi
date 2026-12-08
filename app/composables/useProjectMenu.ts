// The way out of a project's "…" menu, shared by the sidebar and Home (plans/W13 O5): hide it from
// the sidebar (its sessions kept; Settings › Projects shows it again), or delete its sessions from
// omp's store after a confirmation. The folder on disk is never touched.
import type { DropdownMenuItem } from '@nuxt/ui'
import ConfirmModal from '~/components/ConfirmModal.vue'
import type { Workspace } from '~/composables/useWorkspaces'
import { errorText } from '~/utils/background'

export function useProjectMenu(): (w: Workspace) => DropdownMenuItem[] {
  const ws = useWorkspaces()
  const tabs = useTabs()
  const toast = useToast()
  const overlay = useOverlay()
  const fail = (title: string) => (e: unknown) => toast.add({ title, description: errorText(e), color: 'error', icon: 'i-lucide-circle-alert' })

  async function deleteAll(w: Workspace): Promise<void> {
    const n = w.sessions.length
    const ok = await overlay.create(ConfirmModal, { destroyOnClose: true }).open({
      title: `Delete ${n === 1 ? 'the session' : `all ${n} sessions`} in ${w.name}?`,
      description: 'They and their artifacts are removed from omp\'s session store. The project folder isn\'t touched. This can\'t be undone.',
      action: n === 1 ? 'Delete it' : `Delete ${n} sessions`,
    })
    if (!ok) return
    for (const t of tabs.tabs.value) if (t.kind === 'session' && ws.homeOf(tabs.sessionOf(t.id)?.target.cwd ?? t.target.cwd) === w.path) await tabs.close(t.id)
    await ws.deleteSessions(w.path)
    await ws.hideFolder(w.path)
    toast.add({ title: `Deleted ${n === 1 ? '1 session' : `${n} sessions`} in ${w.name}`, icon: 'i-lucide-trash', color: 'neutral' })
  }

  return w => [
    { label: 'Hide from sidebar', icon: 'i-lucide-eye-off', onSelect: () => ws.hideFolder(w.path).catch(fail('Couldn\'t hide the project')) },
    ...(w.sessions.length ? [{ label: 'Delete its sessions…', icon: 'i-lucide-trash', color: 'error' as const, onSelect: () => deleteAll(w).catch(fail('Couldn\'t delete the sessions')) }] : []),
  ]
}
