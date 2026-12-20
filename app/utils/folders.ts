// A project's folders by name, and where a file is among them (plans/W66-multi-folder.md §3.1,
// §3.2). Pure, so every view names a folder and places a file the same way.
import { inside, isAbsolute, sameFolder, tilde } from './paths'

const sepOf = (path: string) => (path.includes('\\') && !path.includes('/') ? '\\' : '/')

/** Each folder's name: its last part, with as many parts before it as tell it from the others'
 *  (`hub/app`, `kit/app`). In the order given, spelled with each path's own separator. */
export function folderNames(paths: readonly string[]): string[] {
  const parts = paths.map(p => p.split(/[\\/]+/).filter(Boolean))
  const depth = paths.map(() => 1)
  for (;;) {
    const names = paths.map((p, i) => parts[i]!.slice(-depth[i]!).join(sepOf(p)) || p)
    let grew = false
    names.forEach((n, i) => {
      if (depth[i]! < parts[i]!.length && names.some((m, j) => j !== i && m === n)) {
        depth[i]!++
        grew = true
      }
    })
    if (!grew) return names
  }
}

/** Where a file is. */
export interface Place {
  /** The folder holding it: the nearest of the project's. Absent outside them all. */
  root?: string
  /** That folder's name, for one other than the main folder, or for a folder itself. */
  folder?: string
  /** The path below `root`; outside every folder, the whole path with the home folder as `~`. */
  rest: string
}

/** Where `path` is among `folders`, the main one first, named `names`. A relative path is the
 *  main folder's, as omp reads it. */
export function placeIn(path: string, folders: readonly string[], names: readonly string[], home?: string): Place {
  if (!isAbsolute(path)) return { root: folders[0], rest: path }
  let best = -1
  let rest = ''
  folders.forEach((f, i) => {
    const r = inside(f, path)
    if (r !== undefined && (best < 0 || sameFolder(f).length > sameFolder(folders[best]!).length)) {
      best = i
      rest = r
    }
  })
  if (best < 0) return { rest: tilde(path, home) }
  return { root: folders[best], rest, ...((best > 0 || !rest) && { folder: names[best] }) }
}

/** A place on one line: `src/a.ts`, `library › src/a.ts`, `library`. */
export const placeText = (p: Place): string => (p.folder ? (p.rest ? `${p.folder} › ${p.rest}` : p.folder) : p.rest)

/** A repository as `git status --porcelain=v2 --branch -z` prints it. */
export interface RepoState {
  /** Absent when detached or before the first commit. */
  branch?: string
  ahead: number
  behind: number
  /** Changed files, staged or not, untracked too, relative to the repository's root. */
  files: string[]
}

export function parseStatus(out: string): RepoState {
  const s: RepoState = { ahead: 0, behind: 0, files: [] }
  const items = out.split('\0')
  for (let i = 0; i < items.length; i++) {
    const t = items[i]!
    if (t.startsWith('# branch.head ')) {
      const head = t.slice('# branch.head '.length)
      if (head !== '(detached)') s.branch = head
    }
    else if (t.startsWith('# branch.ab ')) {
      const m = /\+(\d+) -(\d+)/.exec(t)
      s.ahead = Number(m?.[1] ?? 0)
      s.behind = Number(m?.[2] ?? 0)
    }
    // Fields before the path: 8 for a change, 9 for a rename (its old path follows), 10 for a conflict.
    else if (t[0] === '1' || t[0] === '2' || t[0] === 'u') {
      const before = t[0] === '1' ? 8 : t[0] === '2' ? 9 : 10
      s.files.push(t.split(' ').slice(before).join(' '))
      if (t[0] === '2') i++
    }
    else if (t.startsWith('? ')) s.files.push(t.slice(2))
  }
  return s
}
