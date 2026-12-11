// Paths as omp, git and Windows spell them (plans/W27-windows.md §3.1): read with `/` and `\`
// alike and never rewritten, so each gets back the spelling it gave.

const DRIVE = /^[a-z]:/i

/** `path` without trailing separators, a root (`/`, `C:\`) kept whole. */
const trimEnd = (path: string) => path.replace(/([^\\/:])[\\/]+$/, '$1')
const lastSep = (path: string) => Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))

/** The last part of a path, trailing separators ignored. */
export function baseName(path: string): string {
  const p = trimEnd(path)
  return p.slice(lastSep(p) + 1)
}

/** The folder a path is in: everything before its last part, `''` for a bare name. */
export function parentOf(path: string): string {
  const p = trimEnd(path)
  return p.slice(0, Math.max(0, lastSep(p)))
}

/** `/…`, `\\server\…`, `C:\…` or `C:/…`. */
export const isAbsolute = (path: string): boolean => /^([\\/]|[a-z]:[\\/])/i.test(path)

/** One text per folder however it is spelled: separators as `/`, no trailing one, and letter
 *  case folded on a drive (Windows' names ignore it). A path without a drive keeps its text.
 *  ponytail: a Windows short name (`RUNNER~1`) stays apart from its long one; only the file
 *  system can tell them (plans/W27-windows.md §6.2). */
export function sameFolder(path: string): string {
  const p = trimEnd(path).replaceAll('\\', '/')
  return DRIVE.test(p) ? p.toLowerCase() : p
}

/** The rest of `path` below `folder` (`''` for the folder itself), as `path` spells it;
 *  undefined when it is outside. */
export function inside(folder: string, path: string): string | undefined {
  const f = sameFolder(folder)
  const p = sameFolder(path)
  if (p === f) return ''
  const prefix = f.endsWith('/') ? f : `${f}/`
  return p.startsWith(prefix) ? path.slice(prefix.length) : undefined
}

/** `rel` below `base`, joined with the separator `base` uses. */
export function join(base: string, rel: string): string {
  const i = lastSep(base)
  const sep = i >= 0 ? base[i]! : DRIVE.test(base) ? '\\' : '/'
  return `${base.replace(/[\\/]+$/, '')}${sep}${rel}`
}

/** `path` with the home folder as `~`, so it fits. */
export function tilde(path: string, home: string | undefined): string {
  const rest = home ? inside(home, path) : undefined
  if (rest === undefined) return path
  return rest ? `~${path.slice(path.length - rest.length - 1)}` : '~'
}
