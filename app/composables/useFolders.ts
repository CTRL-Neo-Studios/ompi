// A session's project folders, named and placed one way for every view, with one menu for a
// folder and their repositories' state read together (plans/W66-multi-folder.md §3.1-§3.6).
import type { Session } from './useSession'
import { errorText, logError } from '~/utils/background'
import { folderNames, parseStatus, placeIn, placeText } from '~/utils/folders'
import type { Place, RepoState } from '~/utils/folders'
import { copyItem, revealItem } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'
import { host } from '~/utils/omp/host'
import { baseName, join, parentOf, sameFolder } from '~/utils/paths'

/** One folder of the project and, once read, its repository. */
export interface FolderState {
  path: string
  name: string
  main: boolean
  tags: string[]
  missing?: boolean
  /** Absent before it is read and for a folder that isn't in a repository. */
  repo?: RepoState & { root: string }
}

const stateOf = new WeakMap<Session, { read: () => Promise<void>, states: Ref<FolderState[] | undefined> }>()
export const foldersOf = (session: Session) => session.target.project?.()?.folders ?? [{ path: session.target.cwd, tags: [] as string[] }]

/** Where `path` is, for a session in a project of several folders; undefined in a project of
 *  one, which looks as it did. For rows and cards that aren't worth a `useFolders` each. */
export function placeFor(session: Session | undefined, path: string, home?: string): Place | undefined {
  const paths = session ? foldersOf(session).map(f => f.path) : []
  return paths.length < 2 ? undefined : placeIn(path, paths, folderNames(paths), home)
}
/** `path` on one line as §3.2 says (`library › src/a.ts`); unchanged in a project of one. */
export function placedPath(session: Session | undefined, path: string, home?: string): string {
  const p = placeFor(session, path, home)
  return p ? placeText(p) : path
}

/** Show a file in the Git view, first moving the view to the repository of the project folder
 *  that holds it (plans/W66 §3.5). */
export async function showFileInGit(session: Session | undefined, path: string, lines?: [number, number]): Promise<void> {
  await gitToFile(session, path)
  openView('git', path, lines)
}
/** Point the bridge's git at the repository of the project folder holding `path`. */
export async function gitToFile(session: Session | undefined, path: string): Promise<void> {
  const root = placeFor(session, path)?.root
  if (!session || !root) return
  const want = sameFolder(root) === sameFolder(session.target.cwd) ? undefined : root
  if (want === session.gitFolder.value) return
  await session.setGitFolder(want)
  // The Git view reads the other repository first, then takes the file.
  await nextTick()
}

/** The repository's root for a folder `prefix` below it (`git rev-parse --show-prefix`). */
const rootOf = (folder: string, prefix: string): string => prefix.split('/').filter(Boolean).reduce(parentOf, folder)

/** The one read a session's views share; a second ask while it runs joins it. */
function sharedRead(session: Session) {
  const states = ref<FolderState[]>()
  let reading: Promise<void> | undefined
  const read = (): Promise<void> => (reading ??= readAll(session, states).finally(() => {
    reading = undefined
  }))
  const shared = { read, states }
  stateOf.set(session, shared)
  return shared
}

/** Read every folder of the project: missing or not, and its repository's state. */
async function readAll(session: Session, into: Ref<FolderState[] | undefined>): Promise<void> {
  const list = foldersOf(session)
  const names = folderNames(list.map(f => f.path))
  const missing = new Set(await host.missingFolders(list.map(f => f.path)).catch(() => []))
  const git = session.caps.value.git && session.handle.value !== undefined
  into.value = await Promise.all(list.map(async (f, i): Promise<FolderState> => {
    const base = { path: f.path, name: names[i]!, main: i === 0, tags: f.tags }
    if (missing.has(f.path)) return { ...base, missing: true }
    if (!git) return base
    try {
      // The root from the folder's place in it, not `--show-toplevel`: git spells that resolved
      // (`/private/var/…` for `/var/…` on macOS), which matches no path the project uses.
      const [prefix, status] = await Promise.all([
        session.gitRun('git', ['rev-parse', '--show-prefix'], f.path),
        session.gitRun('git', ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'], f.path),
      ])
      if (prefix.code !== 0 || status.code !== 0) return base
      return { ...base, repo: { root: rootOf(f.path, prefix.out.trim()), ...parseStatus(status.out) } }
    }
    catch (e) {
      logError(`Couldn't read the repository of ${f.path}: ${errorText(e)}`)
      return base
    }
  }))
}

export function useFolders(session: Session) {
  const ws = useWorkspaces()
  const toast = useToast()
  const folders = computed(() => foldersOf(session))
  const paths = computed(() => folders.value.map(f => f.path))
  const names = computed(() => folderNames(paths.value))
  const several = computed(() => paths.value.length > 1)
  const place = (path: string): Place => placeIn(path, paths.value, names.value, ws.home.value)
  /** A file on one line: bare in the main folder, `library › src/a.ts` in another (§3.2). */
  const placed = (path: string): string => placeText(place(path))
  /** The project's name for a folder, its last part for one outside the project. */
  const nameOf = (path: string): string => names.value[paths.value.findIndex(p => sameFolder(p) === sameFolder(path))] ?? (baseName(path) || path)

  // One read for every folder, shared by the views that show it; read when one of them opens.
  const shared = stateOf.get(session) ?? sharedRead(session)
  /** The project's repositories, each once (two folders of one repository are one). */
  const repos = computed(() => {
    const seen = new Set<string>()
    return (shared.states.value ?? []).filter(s => s.repo && !seen.has(sameFolder(s.repo.root)) && seen.add(sameFolder(s.repo.root)))
  })
  /** Every changed file of every repository, as absolute paths. */
  const changedFiles = computed(() => repos.value.flatMap(s => s.repo!.files.map(f => join(s.repo!.root, f))))

  /** The folder the Git view shows: another of the project's, or the session's own. */
  async function showInGit(path: string): Promise<void> {
    await session.setGitFolder(sameFolder(path) === sameFolder(session.target.cwd) ? undefined : path)
    openView('git')
  }
  const terminals = useTerminals()
  /** A folder's menu, the same wherever a folder is named (§3.1). */
  const menuOf = (path: string): MenuItems => {
    const s = shared.states.value?.find(x => x.path === path)
    // Before the folders are read, offered; after, for a repository only.
    const git = session.caps.value.git && (!s || !!s.repo)
    return [
      [
        { label: 'Open a terminal there', icon: 'i-lucide-square-terminal', onSelect: async () => {
          await terminals.open(session, path)
          openView('terminal')
        } },
        ...(git
          ? [{ label: 'Show in Git', icon: 'i-lucide-git-branch', onSelect: () => void showInGit(path).catch((e: unknown) => toast.add({ title: 'Couldn\'t show that repository', description: errorText(e), color: 'error' })) }]
          : []),
      ],
      [revealItem(path), copyItem('Copy path', path)],
    ]
  }

  return { folders, paths, names, several, place, placed, nameOf, states: shared.states, read: shared.read, repos, changedFiles, showInGit, menuOf }
}
