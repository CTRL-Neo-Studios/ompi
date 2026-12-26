// Files and commits a reply names in code (plans/W79-whats-new-and-quick-looks.md §3, §5). A name
// is a link only when it is clear which file it means: one that exists as written in the project's
// folders, or a short name of the one file omp touched by that name. Pure; `useFileLinks` asks the
// bridge which of the paths exist.
import { baseName, inside, isAbsolute, join, sameFolder } from '../paths'
import { editTargets } from './artifacts'
import type { Item } from './transcript'

export interface FileName { path: string, from?: number, to?: number }

/** `src/a.ts`, `a.ts:42`, `a.ts:42-60`, `a.ts:42:7`, `a.ts#L42-L60`. Anything with a separator or
 *  an extension could be one; whether it is, the disk says. */
export function fileName(text: string): FileName | undefined {
  const m = /^(.+?)(?::(\d+)(?:[-–](\d+)|:\d+)?|#L(\d+)(?:-L?(\d+))?)?$/.exec(text.trim())
  const path = m?.[1]
  if (!path || path.length > 300 || /[\n\r\t*?"<>|\0]|:\/\//.test(path) || /[\\/]$/.test(path)) return
  if (!/[\\/]/.test(path) && !/\.[A-Za-z]\w{0,9}$/.test(path)) return
  const from = Number(m[2] ?? m[4]) || undefined
  const to = Number(m[3] ?? m[5]) || undefined
  return { path, ...(from ? { from } : {}), ...(from && to && to > from ? { to } : {}) }
}

/** A name that could be a commit's: a hash of 7 to 40 characters. Without a letter it is a
 *  number, without a digit a word. */
export const commitName = (text: string): string | undefined =>
  /^(?=[a-f]*\d)(?=\d*[a-f])[0-9a-f]{7,40}$/.test(text.trim()) ? text.trim() : undefined

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const kept = new WeakMap<Item, string[]>()
/** The files a message's calls read or changed, as the calls name them. */
function touchedBy(item: Item): string[] {
  const have = kept.get(item)
  if (have) return have
  const out: string[] = []
  const add = (v: unknown) => {
    // A read's range (`a.ts:1-50`) isn't in the name; omp's own URLs are no files.
    if (typeof v === 'string' && v && !v.includes('://')) out.push(v.replace(/(?::raw|:[\d,+-]+)+$/, ''))
  }
  for (const part of item.kind === 'assistant' ? item.parts : []) {
    if (part.kind !== 'tool') continue
    const { name, args, result } = part.call
    if (name === 'read' || name === 'write' || name === 'edit') {
      add(args.path)
      if (typeof args.input === 'string') editTargets(args.input).forEach(add)
    }
    const d = result?.details
    for (const c of [d, ...['perFileResults', 'changes'].flatMap(k => (Array.isArray(d?.[k]) ? d[k] as unknown[] : []))]) {
      if (isRec(c)) for (const k of ['path', 'resolvedPath', 'move']) add(c[k])
    }
  }
  kept.set(item, out)
  return out
}
/** Every file omp touched in these messages, as absolute paths. `before` is given back when it
 *  still holds. */
export function touchedFiles(items: readonly Item[], cwd: string, before?: string[]): string[] {
  const out = new Map<string, string>()
  for (const item of items) {
    for (const p of touchedBy(item)) {
      const path = isAbsolute(p) ? p : join(cwd, p.replace(/^\.[\\/]/, ''))
      out.set(sameFolder(path), path)
    }
  }
  const next = [...out.values()]
  return before?.length === next.length && before.every((p, i) => p === next[i]) ? before : next
}

/** Where a name may point: in each of the project's folders as written, and the touched files it
 *  is the end of. */
function places(path: string, roots: readonly string[], touched: readonly string[]): { written: string[], ends: string[] } {
  const rel = path.replace(/^\.[\\/]/, '')
  const outside = /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(rel)
  if (isAbsolute(path)) {
    return { written: !outside && (roots.some(r => inside(r, path)) || touched.some(t => sameFolder(t) === sameFolder(path))) ? [path] : [], ends: [] }
  }
  if (outside) return { written: [], ends: [] }
  const end = `/${sameFolder(rel)}`
  return {
    written: roots.flatMap((r) => {
      // `library/src/a.ts` as well as `src/a.ts`, for a folder named library.
      const named = inside(baseName(r), rel)
      return named ? [join(r, rel), join(r, named)] : [join(r, rel)]
    }),
    ends: touched.filter(t => sameFolder(t).endsWith(end)),
  }
}

/** Every path to ask about. */
export const candidates = (path: string, roots: readonly string[], touched: readonly string[]): string[] => {
  const { written, ends } = places(path, roots, touched)
  return [...new Set([...written, ...ends])]
}

/** The file `path` means, if that is clear. `exists` as the disk said; a path not asked about yet
 *  doesn't exist. */
export function resolveFile(path: string, roots: readonly string[], touched: readonly string[], exists: (path: string) => boolean): string | undefined {
  const { written, ends } = places(path, roots, touched)
  const here = written.filter(exists)
  // A path from the session's folder is what omp means by it, as its tools read one.
  if (/[\\/]/.test(path) && here[0] && here[0] === written[0]) return here[0]
  // A touched file counts though it is gone now: the name may have meant that one.
  const all = new Map([...here, ...ends].map(p => [sameFolder(p), p]))
  const only = all.size === 1 ? [...all.values()][0]! : undefined
  return only && exists(only) ? only : undefined
}
