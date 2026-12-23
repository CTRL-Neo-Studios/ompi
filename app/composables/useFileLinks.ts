// Which file or commit a name in a reply is (plans/W79-whats-new-and-quick-looks.md §3, §5). The
// names in the blocks mounted are asked about together, once a reply is saved, and the answers
// kept for the session. A miss is asked again by a later message: omp may have made the file.
import { shallowReactive } from 'vue'
import type { InjectionKey } from 'vue'
import type { Session } from './useSession'
import { foldersOf } from './useFolders'
import { candidates, commitName, fileName, resolveFile, touchedFiles } from '~/utils/omp/file-names'
import type { FileName } from '~/utils/omp/file-names'
import { baseName, sameFolder } from '~/utils/paths'

export type Named = { kind: 'file' } & FileName | { kind: 'commit', sha: string }
type Links = (text: string) => Named | undefined

const KEY: InjectionKey<Links> = Symbol('file links')
const stores = new WeakMap<Session, Links>()
const BATCH = 500

function linksOf(s: Session): Links {
  const files = shallowReactive(new Map<string, boolean>())
  const commits = shallowReactive(new Map<string, string | null>())
  const roots = computed(() => [...new Set([s.target.cwd, ...foldersOf(s).map(f => f.path)])])
  const touched = computed<string[]>(before => touchedFiles(s.items.value, s.target.cwd, before))
  // By name, so a name doesn't look through every file.
  const named = computed(() => Map.groupBy(touched.value, p => sameFolder(baseName(p))))

  const asked = new Map<string, number>()
  const waiting = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  function want(name: string, known: unknown): void {
    if (known || asked.get(name) === s.items.value.length) return
    asked.set(name, s.items.value.length)
    waiting.add(name)
    timer ??= setTimeout(ask, 50)
  }
  async function ask(): Promise<void> {
    const batch = [...waiting].slice(0, BATCH)
    batch.forEach(n => waiting.delete(n))
    timer = waiting.size ? setTimeout(ask, 50) : undefined
    const hashes = batch.filter(n => commitName(n))
    const paths = batch.filter(n => !commitName(n))
    // Not running, or no longer: the names stay as they are.
    const found = await s.whichFiles(paths, hashes).catch(() => undefined)
    if (!found) return
    paths.forEach((p, i) => files.set(p, !!found.files[i]))
    hashes.forEach((h, i) => commits.set(h, found.commits[i] ?? null))
  }

  return (text) => {
    const hash = commitName(text)
    if (hash) {
      const sha = commits.get(hash)
      want(hash, sha)
      return sha ? { kind: 'commit', sha } : undefined
    }
    const f = fileName(text)
    if (!f) return
    const near = named.value.get(sameFolder(baseName(f.path))) ?? []
    for (const p of candidates(f.path, roots.value, near)) want(p, files.get(p))
    const path = resolveFile(f.path, roots.value, near, p => files.get(p) === true)
    return path ? { ...f, kind: 'file', path } : undefined
  }
}

/** Below this component, names of files and commits are links. */
export function provideFileLinks(s: Session): void {
  let links = stores.get(s)
  if (!links) stores.set(s, links = linksOf(s))
  provide(KEY, links)
}
export const useFileLinks = () => inject(KEY, undefined)
