import type { ProjectInfo, Workspace, WorkspacePrefs } from '../composables/useWorkspaces'
import type { SessionMeta } from './omp/types'
import { baseName, sameFolder } from './paths'

/** The first folder is the starting directory, not the project's identity. */
export interface Project {
  id: string
  path: string
  prefs: WorkspacePrefs
  hidden?: boolean
}

/** Keep explicitly opened and configured projects and their overlay ids. An omp history
 *  directory alone isn't consent to start working there. */
export function migrateProjects(added: string[], prefs: Record<string, WorkspacePrefs>, hidden: string[], idOf: (path: string) => string): Project[] {
  const projects = new Map<string, Project>()
  for (const path of [...added, ...Object.keys(prefs), ...hidden]) {
    if (!path) continue
    const id = idOf(path)
    const saved = prefs[path]
    if (!projects.has(id)) projects.set(id, { id, path, prefs: { scope: 'write', extraDirs: [] }, hidden: hidden.includes(path) })
    const p = projects.get(id)!
    if (saved) p.prefs = { ...p.prefs, ...saved }
    p.prefs.name ||= baseName(p.path) || p.path
  }
  return [...projects.values()]
}

export function projectPaths(p: Project): string[] {
  return [p.path, ...p.prefs.extraDirs]
}

/** A resumed session can start in any member folder. Substitute a worktree only for its
 *  checkout, and never give omp its working directory twice. */
export function projectInfo(w: Workspace, cwd: string, checkout: string): ProjectInfo {
  const tags = w.prefs.tags ?? {}
  const key = sameFolder(checkout)
  const working = { path: cwd, tags: [] as string[] }
  const folders = [working]
  for (const path of projectPaths(w)) {
    if (sameFolder(path) === key) working.tags = tags[path] ?? []
    else folders.push({ path, tags: tags[path] ?? [] })
  }
  return { name: w.name, folders, drop: w.prefs.dropped ?? [] }
}

/** Projects are stored most recently used first. Explicit ownership wins over a matching
 *  main folder, which wins over an additional folder. Each session has exactly one row. */
export function projectIndex(projects: Project[], owners: Record<string, string>, sessions: SessionMeta[], homeOf: (cwd: string) => string, isNoProject: (cwd: string) => boolean) {
  const byId = new Map<string, Workspace>()
  const folders = new Map<string, Workspace>()
  const outside = new Map<string, { path: string, sessions: SessionMeta[] }>()
  const oneOffs: SessionMeta[] = []
  for (const p of projects) {
    const w: Workspace = { ...p, name: p.prefs.name || baseName(p.path) || p.path, sessions: [] }
    byId.set(p.id, w)
    const key = sameFolder(w.path)
    if (!folders.has(key)) folders.set(key, w)
  }
  for (const w of byId.values()) {
    for (const path of w.prefs.extraDirs) {
      const key = sameFolder(path)
      if (!folders.has(key)) folders.set(key, w)
    }
  }
  function lookup(cwd: string, file?: string) {
    const key = sameFolder(homeOf(cwd))
    const owner = file && owners[file]
    const w = owner && byId.get(owner)
    if (w && (sameFolder(w.path) === key || w.prefs.extraDirs.some(p => sameFolder(p) === key))) return w
    return folders.get(key)
  }
  for (const s of sessions) {
    if (isNoProject(s.cwd)) {
      oneOffs.push(s)
      continue
    }
    const w = lookup(s.cwd, s.file)
    if (w) w.sessions.push(s)
    else {
      const path = homeOf(s.cwd)
      const key = sameFolder(path)
      const group = outside.get(key)
      if (group) group.sessions.push(s)
      else outside.set(key, { path, sessions: [s] })
    }
  }
  const all = [...byId.values()].sort((a, b) => (b.sessions[0]?.lastActivityMs ?? 0) - (a.sessions[0]?.lastActivityMs ?? 0))
  return { all, byId, lookup, outside: [...outside.values()], oneOffs }
}
