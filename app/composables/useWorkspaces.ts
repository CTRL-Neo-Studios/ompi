// Workspaces (folders ompi runs sessions in) and the session index read from omp's store.
// Workspaces are the union of project folders found in the store and folders the user added.
import { homeDir } from '@tauri-apps/api/path'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import type { Store } from '@tauri-apps/plugin-store'
import { computed, ref, shallowRef } from 'vue'
import type { ComputedRef, Ref, ShallowRef } from 'vue'
import { errorText, logError } from '~/utils/background'
import { host } from '~/utils/omp/host'
import { openStore } from '~/utils/store'
import { mergeSessions } from '~/utils/sessions'
import { baseName, inside, sameFolder } from '~/utils/paths'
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
  /** The name the user gave the project; its folder's name without one. */
  name?: string
  /** What the user says each folder is, by path, the project's own folder too: free words omp is
   *  told. A folder's tags belong to this project alone. */
  tags?: Record<string, string[]>
  /** Folders taken out of the project: sessions that still have them lose them when they start. */
  dropped?: string[]
  /** Per-tool approval overrides, e.g. "Always allow bash in this workspace". */
  rules?: Record<string, 'allow' | 'prompt' | 'deny'>
}

export interface Workspace {
  /** Stable id derived from the folder path; used for overlay file names. */
  id: string
  path: string
  name: string
  prefs: WorkspacePrefs
  sessions: SessionMeta[]
  added: boolean
}

/** What a session of a project is given (plans/W56-projects.md §3.3–3.4): its folders, its own
 *  first, with their tags, and the folders it no longer has. */
export interface ProjectInfo {
  name: string
  folders: { path: string, tags: string[] }[]
  drop: string[]
}

export function projectInfo(w: Workspace): ProjectInfo {
  const tags = w.prefs.tags ?? {}
  return {
    name: w.name,
    folders: [w.path, ...w.prefs.extraDirs].map(path => ({ path, tags: tags[path] ?? [] })),
    drop: w.prefs.dropped ?? [],
  }
}

export interface Workspaces {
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
  addFolder(path: string): Promise<Workspace>
  /** Out of the sidebar and Home, until shown again from Settings › Projects. Its sessions and
   *  settings stay. */
  hideFolder(path: string): Promise<void>
  showFolder(path: string): Promise<void>
  /** Delete every session of a project from omp's store. The folder itself isn't touched. */
  deleteSessions(path: string): Promise<void>
  setPrefs(path: string, prefs: Partial<WorkspacePrefs>): Promise<void>
  /** The project a folder belongs to; a worktree's is its main checkout's. */
  byPath(path: string): Workspace | undefined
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
  const added = ref<string[]>([])
  const hidden = ref<string[]>([])
  const prefs = ref<Record<string, WorkspacePrefs>>({})
  const links = ref<Record<string, Link>>({})
  const homeOf = (cwd: string) => links.value[cwd]?.checkout ?? cwd
  /** Where conversations without a project keep their folders (the host's). */
  const noProjectRoot = ref<string>()
  const isNoProject = (cwd: string) => !!noProjectRoot.value && !!inside(noProjectRoot.value, cwd)
  /** Keep the worktrees the index names, and save the ones not seen before. */
  function learn(list: readonly SessionMeta[]): void {
    const fresh = list.filter(s => s.checkout && (links.value[s.cwd]?.checkout !== s.checkout || links.value[s.cwd]?.branch !== (s.branch ?? null)))
    if (!fresh.length) return
    links.value = { ...links.value, ...Object.fromEntries(fresh.map(s => [s.cwd, { checkout: s.checkout!, branch: s.branch ?? null }])) }
    void persist().catch((e: unknown) => logError(`Couldn't save the projects: ${errorText(e)}`))
  }
  const loading = ref(true)
  let store: Store | undefined

  const all = computed<Workspace[]>(() => {
    // One folder, one project, however omp, git or the user spelled it; the project keeps the
    // spelling it was added with, or the first a session gave.
    const byPath = new Map<string, { path: string, list: SessionMeta[] }>()
    for (const p of added.value) if (!byPath.has(sameFolder(p))) byPath.set(sameFolder(p), { path: p, list: [] })
    for (const s of sessions.value) {
      if (isNoProject(s.cwd)) continue
      const path = homeOf(s.cwd)
      const found = byPath.get(sameFolder(path))
      if (found) found.list.push(s)
      else byPath.set(sameFolder(path), { path, list: [s] })
    }
    return [...byPath.values()]
      .map(({ path, list }) => ({
        id: workspaceId(path),
        path,
        name: prefs.value[path]?.name || baseName(path) || path,
        prefs: { ...DEFAULT_PREFS, ...prefs.value[path] },
        sessions: list,
        added: added.value.includes(path),
      }))
    // Temp dirs omp falls back to outside a project aren't useful workspaces: macOS' and Linux',
    // and Windows' `%TEMP%`.
      .filter(w => w.added || !(/^\/(private\/)?(tmp|var\/folders)\//.test(w.path) || /[\\/]AppData[\\/]Local[\\/]Temp[\\/]/i.test(w.path)))
      .sort((a, b) => (b.sessions[0]?.lastActivityMs ?? 0) - (a.sessions[0]?.lastActivityMs ?? 0) || a.name.localeCompare(b.name))
  })
  const workspaces = computed(() => all.value.filter(w => !hidden.value.includes(w.path)))
  const noProject = computed<Workspace | undefined>(() => {
    const root = noProjectRoot.value
    if (!root) return undefined
    return { id: NO_PROJECT, path: root, name: 'No project', prefs: { scope: 'always-ask', extraDirs: [] }, sessions: sessions.value.filter(s => isNoProject(s.cwd)), added: false }
  })
  const hiddenWorkspaces = computed(() => all.value.filter(w => hidden.value.includes(w.path)))

  async function persist(): Promise<void> {
    store ??= await openStore('workspaces.json')
    await store.set('added', added.value)
    await store.set('prefs', prefs.value)
    await store.set('hidden', hidden.value)
    await store.set('links', links.value)
    await store.save()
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

  shared = {
    omp,
    ompError,
    sessions,
    workspaces,
    hiddenWorkspaces,
    loading,
    refresh: () => refresh(),
    recheck: () => refresh(true),
    async addFolder(path) {
      if (!added.value.includes(path)) added.value = [...added.value, path]
      hidden.value = hidden.value.filter(p => p !== path)
      await persist()
      return workspaces.value.find(w => w.path === path)!
    },
    async hideFolder(path) {
      if (!hidden.value.includes(path)) hidden.value = [...hidden.value, path]
      await persist()
    },
    async showFolder(path) {
      hidden.value = hidden.value.filter(p => p !== path)
      await persist()
    },
    async deleteSessions(path) {
      // Every conversation without a project, when asked for theirs.
      const mine = (s: SessionMeta) => (path === noProjectRoot.value ? isNoProject(s.cwd) : sameFolder(homeOf(s.cwd)) === sameFolder(path))
      // ponytail: one host call per session; a project with hundreds takes a moment.
      for (const s of sessions.value.filter(mine)) {
        await host.deleteSession(s.file)
        if (isNoProject(s.cwd)) await host.noProjectRemove(s.cwd).catch(() => undefined)
      }
      sessions.value = sessions.value.filter(s => !mine(s))
    },
    async setPrefs(path, next) {
      prefs.value = { ...prefs.value, [path]: { ...DEFAULT_PREFS, ...prefs.value[path], ...next } }
      await persist()
    },
    byPath: path => (isNoProject(path) ? noProject.value : all.value.find(w => sameFolder(w.path) === sameFolder(homeOf(path)))),
    homeOf,
    worktreeOf: cwd => links.value[cwd],
    sessionByFile: file => sessions.value.find(s => s.file === file),
    async deleteSession(file) {
      const cwd = sessions.value.find(s => s.file === file)?.cwd
      await host.deleteSession(file)
      sessions.value = sessions.value.filter(s => s.file !== file)
      // Its folder goes with it, unless a copy of the conversation still lives there.
      if (cwd && isNoProject(cwd) && !sessions.value.some(s => s.cwd === cwd)) await host.noProjectRemove(cwd).catch(() => undefined)
    },
    noProject,
    isNoProject,
    home,
  }

  // Whatever fails, the sidebar lists what it can: the store's projects, then omp's sessions
  // (plans/W26-error-handling.md §3.5).
  void (async () => {
    try {
      store = await openStore('workspaces.json')
      added.value = (await store.get<string[]>('added')) ?? []
      prefs.value = (await store.get<Record<string, WorkspacePrefs>>('prefs')) ?? {}
      hidden.value = (await store.get<string[]>('hidden')) ?? []
      links.value = (await store.get<Record<string, Link>>('links')) ?? {}
    }
    catch (e) {
      logError(`Couldn't restore the projects: ${errorText(e)}`)
    }
    void homeDir().then(h => (home.value = h ?? '')).catch((e: unknown) => logError(`Couldn't find the home folder: ${errorText(e)}`))
    noProjectRoot.value = await host.noProjectRoot().catch((e: unknown) => {
      logError(`Couldn't find the folder for conversations without a project: ${errorText(e)}`)
      return undefined
    })
    // Listen before listing, so nothing written in between is missed; the list then merges in.
    await host.onSessions((c) => {
      sessions.value = mergeSessions(sessions.value, c)
      learn(c.upserted)
    }).catch((e: unknown) => logError(`Couldn't listen for session changes: ${errorText(e)}`))
    await refresh()
  })()
  return shared
}

export async function addWorkspaceFolder(): Promise<Workspace | undefined> {
  const picked = await openDialog({ directory: true, multiple: false, title: 'Add a workspace folder' })
  if (typeof picked !== 'string') return undefined
  return useWorkspaces().addFolder(picked)
}
