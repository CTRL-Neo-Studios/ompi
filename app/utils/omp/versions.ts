// Where a conversation's other versions sit in the one shown (plans/W29-conversations.md §3.2).
import type { Entry } from './schema'
import type { Version } from './types'

/** Each version at the prompt where it went another way: the first prompt on `path` after the
 *  entry it shares last. Files that left from the same entry the same way are one version, the
 *  one last active (`versions` is newest first). One leaving from a turn off this path, or past
 *  its end, shows nowhere. */
export function versionsAt(path: readonly Entry[], versions: readonly Version[]): Map<string, Version[]> {
  const out = new Map<string, Version[]>()
  if (!versions.length) return out
  const index = new Map(path.map((e, i) => [e.id, i]))
  const seen = new Set<string>()
  for (const v of versions) {
    if (seen.has(v.first)) continue
    seen.add(v.first)
    const from = v.branchAt === null ? 0 : index.get(v.branchAt)
    if (from === undefined) continue
    const at = path.slice(v.branchAt === null ? 0 : from + 1).find(e => e.type === 'message' && e.message.role === 'user')
    if (at) out.set(at.id, [...(out.get(at.id) ?? []), v])
  }
  return out
}
