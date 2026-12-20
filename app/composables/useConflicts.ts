import type { Session } from './useSession'
import type { ConflictList } from '~/utils/omp/conflicts'
import { inside, sameFolder } from '~/utils/paths'
import { errorText } from '~/utils/background'

export interface Stop {
  list: ConflictList
  folder: string
  stash: boolean
}

/** A Git action may finish after switching folders or tabs. Only the initiating view opens. */
export function useConflicts(session: Session) {
  const tabs = useTabs()
  const folder = computed(() => session.gitFolder.value ?? session.target.cwd)
  const stops = shallowReactive(new Map<string, Stop>())
  const current = computed(() => stops.get(folder.value))
  const showing = shallowRef<{ stop: Stop, path?: string, merge?: boolean }>()
  const error = ref('')
  let revision = 0

  function update(at: string, list?: ConflictList, stash = false) {
    revision++
    const old = stops.get(at)
    if (!list || (!list.files.length && list.operation === 'unmerged-index')) {
      stops.delete(at)
      return
    }
    const stop = { folder: at, list, stash: list.operation === 'unmerged-index' && (stash || (!!old?.stash && old.list.step === list.step)) }
    stops.set(at, stop)
    return stop
  }

  async function probe() {
    if (!session.caps.value.git || session.handle.value === undefined || !session.settled.value || tabs.activeSession.value !== session) return
    const at = folder.value
    const id = ++revision
    try {
      const list = await session.gitConflictProbe()
      if (id !== revision || at !== folder.value) return
      update(at, 'empty' in list ? undefined : list)
      error.value = ''
    }
    catch (e) {
      if (id === revision && current.value) error.value = errorText(e)
    }
  }

  function stopped(list: ConflictList, boundRoot: string | undefined, stash: boolean, foreground: boolean) {
    // A normal operation pins the selected folder, even if Git resolves its symlinks.
    let at = folder.value
    if (boundRoot) {
      const folders = session.target.project?.()?.folders.map(f => f.path) ?? []
      at = [at, session.target.cwd, ...folders].find(f => inside(boundRoot, f) !== undefined || inside(list.root, f) !== undefined) ?? boundRoot
    }
    const stop = update(at, list, stash)
    if (stop && foreground && at === folder.value && tabs.activeSession.value === session) showing.value = { stop }
  }

  async function open(path?: string, at = folder.value) {
    try {
      if (at !== folder.value) await session.setGitFolder(sameFolder(at) === sameFolder(session.target.cwd) ? undefined : at)
      const list = await session.gitConflicts()
      if (folder.value !== at || tabs.activeSession.value !== session) return
      const stop = update(at, list)
      error.value = ''
      if (stop) showing.value = { stop, path }
    }
    catch (e) { error.value = errorText(e) }
  }
  return { folder, stops, current, showing, error, open, probe, update, stopped }
}
