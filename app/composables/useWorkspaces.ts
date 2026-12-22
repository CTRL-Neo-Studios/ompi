// Projects belong to ompi. The session index belongs to omp and can contain unrelated history.
import { homeDir } from '@tauri-apps/api/path'
import type { Store } from '@tauri-apps/plugin-store'
import { computed, ref, shallowRef } from 'vue'
import type { ComputedRef, Ref, ShallowRef } from 'vue'
import { errorText, logError } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { openStore } from '~/utils/store'
import { mergeSessions } from '~/utils/sessions'
import { inside, sameFolder } from '~/utils/paths'
import { migrateProjects, projectIndex, projectPaths } from '~/utils/projects'
import type { Project } from '~/utils/projects'
import type { OmpInfo, Scope, SessionMeta } from '~/utils/omp/types'

/** The access scopes a session or workspace default can use. */
export const SCOPES: { value: Scope, label: string, icon: string, description: string }[] = [
  { value: 'always-ask', label: 'Ask first', icon: 'i-lucide-shield', description: 'Edits and commands ask first' },
  { value: 'always-ask-cached', label: 'Ask and remember', icon: 'i-lucide-shield-check', description: 'Edits ask once per file or folder; commands ask first' },
  { value: 'write', label: 'Edits allowed', icon: 'i-lucide-shield-half', description: 'Edits run; commands ask first' },
  { value: 'yolo', label: 'Full access', icon: 'i-lucide-shield-alert', description: 'Everything runs without asking' },
]

export interface WorkspacePrefs {
  scope: Scope
  model?: string
  /** Folders added to the project beside its own (plans/W56-projects.md §3.1): every session of
   *  it works in them too. */
  extraDirs: string[]
  /** Required for projects; absent for No project and in old saves. */
  name?: string
  /** What the user says each folder is, by path, the project's own folder too: free words omp is
   *  told. A folder's tags belong to this project alone. */
  tags?: Record<string, string[]>
  /** Folders taken out of the project: sessions that still have them lose them when they start. */
  dropped?: string[]
  /** Per-tool approval overrides, e.g. "Always allow bash in this workspace". */
  rules?: Record<string, 'allow' | 'prompt' | 'deny'>
}

export interface Workspace extends Project {
  name: string
  sessions: SessionMeta[]
}

/** What a session of a project is given (plans/W56-projects.md §3.3–3.4): its folders, its own
 *  first, with their tags, and the folders it no longer has. */
export interface ProjectInfo {
  name: string
  folders: { path: string, tags: string[] }[]
  drop: string[]
}

export interface Workspaces {
  /** Project records and the No project root must be known before tabs start omp. */
  ready: Promise<void>
  outside: ComputedRef<{ path: string, sessions: SessionMeta[] }[]>
  omp: Ref<OmpInfo | undefined>
  ompError: Ref<string | undefined>
  sessions: ShallowRef<SessionMeta[]>
  /** Projects in the sidebar and on Home. */
  workspaces: ComputedRef<Workspace[]>
  /** Projects the user hid from the sidebar; Settings › Projects shows them again. */
  hiddenWorkspaces: ComputedRef<Workspace[]>
  loading: Ref<boolean>
  refresh(): Promise<void>
  /** Look for omp again (after installing or updating it), then reload the session index. */
  recheck(): Promise<void>
  createProject(path: string, prefs: Partial<WorkspacePrefs>): Promise<Workspace>
  updateProject(id: string, path: string, prefs: Partial<WorkspacePrefs>): Promise<Workspace>
  /** Project folders in use, keyed by checkout, including parked and not-yet-started sessions. */
  workingFolders(id: string): Map<string, string>
  removeProject(id: string): Promise<void>
  hideProject(id: string, hidden: boolean): Promise<void>
  deleteSessions(id: string): Promise<void>
  setPrefs(id: string, prefs: Partial<WorkspacePrefs>): Promise<void>
  remember(file: string, id: string): void
  byId(id: string): Workspace | undefined
  byPath(path: string, file?: string): Workspace | undefined
  /** The folder a session in `cwd` lists under: the main checkout for a git worktree, kept once
   *  seen, so its sessions stay there after the worktree is removed (plans/W16 §3.1). */
  homeOf(cwd: string): string
  /** The worktree's branch, for a `cwd` that is (or was) a git worktree. */
  worktreeOf(cwd: string): Link | undefined
  sessionByFile(file: string): SessionMeta | undefined
  /** Delete a session; one without a project loses its folder too (plans/W23 §3.4). */
  deleteSession(file: string): Promise<void>
  /** Conversations without a project, as one place: its sessions, "Ask first", no model of its
   *  own (plans/W23-no-project.md). Undefined until the host has said where they live. */
  noProject: ComputedRef<Workspace | undefined>
  /** Whether a session in `cwd` is a conversation without a project. */
  isNoProject(cwd: string): boolean
  /** The user's home folder, from Tauri; `''` until it is known. */
  home: Ref<string>
}

/** A git worktree's main checkout and branch, as the session index last read them. */
export interface Link {
  checkout: string
  branch: string | null
}

const DEFAULT_PREFS: WorkspacePrefs = { scope: 'write', extraDirs: [] }
/** The id conversations without a project share, for their overlay (`ws-no-project.yml`). */
export const NO_PROJECT = 'no-project'

/** A short, stable, filename-safe id for a folder however it is spelled (`sameFolder`; a path
 *  without a drive hashes as it is, so ids made on macOS stay): two independent 32-bit FNV-1a
 *  hashes, so two folders sharing a workspace overlay by collision is practically impossible. */
export function workspaceId(path: string): string {
  const key = sameFolder(path)
  const fnv = (seed: number) => {
    let h = seed
    for (let i = 0; i < key.length; i++) {
      h ^= key.charCodeAt(i)
      h = Math.imul(h, 0x01000193)
    }
    return (h >>> 0).toString(36).padStart(7, '0')
  }
  return `w${fnv(0x811c9dc5)}${fnv(0x050c5d1f)}`
}

let shared: Workspaces | undefined

export function useWorkspaces(): Workspaces {
  if (shared) return shared
  const omp = ref<OmpInfo>()
  const ompError = ref<string>()
  const sessions = shallowRef<SessionMeta[]>([])
  const home = ref('')
  const appSettings = useSettings()
  const projects = shallowRef<Project[]>([])
  const owners = shallowRef<Record<string, string>>({})
  const links = ref<Record<string, Link>>({})
  const homeOf = (cwd: string) => links.value[cwd]?.checkout ?? cwd
  /** Where conversations without a project keep their folders (the host's). */
  const noProjectRoot = ref<string>()
  const isNoProject = (cwd: string) => !!noProjectRoot.value && !!inside(noProjectRoot.value, cwd)
  const reserved = (path: string) => !!noProjectRoot.value && inside(noProjectRoot.value, path) !== undefined
  /** Keep the worktrees the index names, and save the ones not seen before. */
  function learn(list: readonly SessionMeta[]): void {
    const fresh = list.filter(s => s.checkout && (links.value[s.cwd]?.checkout !== s.checkout || links.value[s.cwd]?.branch !== (s.branch ?? null)))
    if (!fresh.length) return
    links.value = { ...links.value, ...Object.fromEntries(fresh.map(s => [s.cwd, { checkout: s.checkout!, branch: s.branch ?? null }])) }
    void persist().catch((e: unknown) => logError(`Couldn't save the projects: ${errorText(e)}`))
  }
  const loading = ref(true)
  let store: Store | undefined

  const index = computed(() => projectIndex(projects.value, owners.value, sessions.value, homeOf, isNoProject))
  const workspaces = computed(() => index.value.all.filter(w => !w.hidden))
  const hiddenWorkspaces = computed(() => index.value.all.filter(w => w.hidden))
  const noProject = computed<Workspace | undefined>(() => {
    const root = noProjectRoot.value
    if (!root) return undefined
    return { id: NO_PROJECT, path: root, name: 'No project', prefs: { scope: 'always-ask', extraDirs: [] }, sessions: index.value.oneOffs }
  })
  const byId = (id: string) => id === NO_PROJECT ? noProject.value : index.value.byId.get(id)

  async function persist(): Promise<void> {
    store ??= await openStore('workspaces.json')
    await store.set('projects', projects.value)
    await store.set('owners', owners.value)
    await store.set('links', links.value)
    await store.save()
  }

  async function saveProjects(next: Project[]): Promise<void> {
    const previous = projects.value
    projects.value = next
    try {
      await persist()
    }
    catch (e) {
      if (projects.value === next) projects.value = previous
      throw e
    }
  }

  function workingFolders(id: string) {
    const tabs = useTabs()
    const folders = new Map<string, string>()
    for (const t of tabs.tabs.value) {
      if (t.kind !== 'session') continue
      const target = tabs.sessionOf(t.id)?.target ?? t.target
      if (target.workspaceId === id) folders.set(sameFolder(homeOf(target.cwd)), target.cwd)
    }
    return folders
  }

  async function saveProject(id: string, path: string, prefs: Partial<WorkspacePrefs>): Promise<Workspace> {
    await ready
    const old = projects.value.find(p => p.id === id)
    const project = { ...old, id, path, prefs: { ...DEFAULT_PREFS, ...old?.prefs, ...prefs } }
    const paths = projectPaths(project)
    if (!project.prefs.name?.trim() || paths.some(p => !p.trim() || reserved(p))) throw new Error('Choose a project name and a folder outside No project.')
    const keys = new Set(paths.map(sameFolder))
    if (keys.size !== paths.length) throw new Error('Choose each folder only once.')
    if (old) {
      for (const [folder, cwd] of workingFolders(id)) {
        if (!keys.has(folder) && projectPaths(old).some(p => sameFolder(p) === folder)) throw new Error(`Close the sessions working in ${cwd} before removing that folder.`)
      }
    }
    await saveProjects(old ? projects.value.map(p => p === old ? project : p) : [project, ...projects.value])
    return byId(id)!
  }

  async function refresh(again = false): Promise<void> {
    loading.value = true
    try {
      if (again) omp.value = undefined
      if (!omp.value) omp.value = await (again ? host.ompRedetect() : host.ompInfo())
      ompError.value = undefined
      await appSettings.ready
      sessions.value = await host.sessionList(appSettings.settings.value.sidebar.deleteEmpty)
      learn(sessions.value)
    }
    catch (e) {
      ompError.value = errorText(e)
    }
    finally {
      loading.value = false
    }
  }

  const ready = restore()
  shared = {
    ready,
    outside: computed(() => index.value.outside),
    omp,
    ompError,
    sessions,
    workspaces,
    hiddenWorkspaces,
    loading,
    refresh: () => refresh(),
    recheck: () => refresh(true),
    createProject: (path, prefs) => saveProject(crypto.randomUUID(), path, prefs),
    updateProject: saveProject,
    workingFolders,
    async removeProject(id) {
      await saveProjects(projects.value.filter(p => p.id !== id))
    },
    async hideProject(id, hidden) {
      await saveProjects(projects.value.map(p => p.id === id ? { ...p, hidden } : p))
    },
    async deleteSessions(id) {
      const files = byId(id)?.sessions ?? []
      for (const s of files) {
        await host.deleteSession(s.file)
        useDrafts().forgetSession(s.file)
        if (isNoProject(s.cwd)) await host.noProjectRemove(s.cwd).catch(() => undefined)
      }
      const gone = new Set(files.map(s => s.file))
      sessions.value = sessions.value.filter(s => !gone.has(s.file))
    },
    async setPrefs(id, next) {
      await saveProjects(projects.value.map(p => p.id === id ? { ...p, prefs: { ...p.prefs, ...next } } : p))
    },
    remember(file, id) {
      if (id === NO_PROJECT || owners.value[file] === id) return
      const p = projects.value.find(p => p.id === id)
      if (!p) return
      owners.value = { ...owners.value, [file]: id }
      if (projects.value[0] !== p) projects.value = [p, ...projects.value.filter(other => other !== p)]
      void persist().catch((e: unknown) => logError(`Couldn't save the session's project: ${errorText(e)}`))
    },
    byId,
    byPath: (path, file) => (isNoProject(path) ? noProject.value : index.value.lookup(path, file)),
    homeOf,
    worktreeOf: cwd => links.value[cwd],
    sessionByFile: file => sessions.value.find(s => s.file === file),
    async deleteSession(file) {
      const cwd = sessions.value.find(s => s.file === file)?.cwd
      await host.deleteSession(file)
      useDrafts().forgetSession(file)
      sessions.value = sessions.value.filter(s => s.file !== file)
      // Its folder goes with it, unless a copy of the conversation still lives there.
      if (cwd && isNoProject(cwd) && !sessions.value.some(s => s.cwd === cwd)) await host.noProjectRemove(cwd).catch(() => undefined)
    },
    noProject,
    isNoProject,
    home,
  }

  async function restore() {
    noProjectRoot.value = await host.noProjectRoot().catch((e: unknown) => {
      logError(`Couldn't find the folder for conversations without a project: ${errorText(e)}`)
      return undefined
    })
    try {
      store = await openStore('workspaces.json')
      links.value = (await store.get<Record<string, Link>>('links')) ?? {}
      owners.value = (await store.get<Record<string, string>>('owners')) ?? {}
      const saved = await store.get<Project[]>('projects')
      projects.value = saved ?? migrateProjects(
        await store.get<string[]>('added') ?? [],
        await store.get<Record<string, WorkspacePrefs>>('prefs') ?? {},
        await store.get<string[]>('hidden') ?? [],
        workspaceId,
      ).filter(p => !reserved(p.path))
      if (!saved) await persist()
    }
    catch (e) {
      logError(`Couldn't restore the projects: ${errorText(e)}`)
    }
    void homeDir().then(h => (home.value = h ?? '')).catch((e: unknown) => logError(`Couldn't find the home folder: ${errorText(e)}`))
  }
  void ready.then(async () => {
    // Listen before listing, so nothing written in between is missed; the list then merges in.
    await host.onSessions((c) => {
      sessions.value = mergeSessions(sessions.value, c)
      learn(c.upserted)
    }).catch((e: unknown) => logError(`Couldn't listen for session changes: ${errorText(e)}`))
    await refresh()
  })
  return shared
}
