// The composer's `@` list (plans/W15-mentions.md §3.1): the mention being typed at the caret,
// what picking a file puts in its place, and the list's order. omp resolves what is sent.

/** A file or folder the list offers, relative to the session's folder. */
export interface FileHit {
  path: string
  dir: boolean
  /** git has uncommitted changes to it. */
  dirty?: boolean
}

// omp reads a mention only at the start of a word (`utils/file-mentions.ts`): after a space, an
// opening bracket or a quote. Quoted, it may hold spaces until its closing quote.
const TYPING = /(?:^|[\s([{<"'`])@("[^"]*|[^\s@"]*)$/

/** The mention being typed: the text before the caret ends in `@…`. `length` is how much of it
 *  is before the caret, `query` what to search for. */
export function mentionAt(before: string): { length: number, query: string, quoted: boolean } | undefined {
  const body = TYPING.exec(before)?.[1]
  if (body === undefined) return undefined
  const quoted = body.startsWith('"')
  return { length: body.length + 1, query: quoted ? body.slice(1) : body, quoted }
}

/** How much of the mention is after the caret, when it is moved back into one: picking replaces
 *  the whole word, its closing quote included. */
export const mentionTail = (after: string, quoted: boolean): number => (quoted ? /^[^"]*"?/ : /^[^\s@"]*/).exec(after)![0].length

/** `insert` for a place followed by `after`: a file's mention ends in a space, unless one follows. */
export const fitBefore = (insert: string, after: string): string => (/^\s/.test(after) ? insert.trimEnd() : insert)

/** What picking `hit` writes: `@path ` for a file; `@path/` for a folder, which keeps the list
 *  open inside it. A path with a space or a quote is quoted, as the composer's attachments are;
 *  a folder's quote stays open while its contents are listed. */
export function mentionText(hit: FileHit): string {
  const path = hit.path.replaceAll('"', '') + (hit.dir ? '/' : '')
  if (!/[\s']/.test(path)) return hit.dir ? `@${path}` : `@${path} `
  return hit.dir ? `@"${path}` : `@"${path}" `
}

/** How well a path matches what is typed, as omp's list ranks it: lower is better. */
function tier(query: string, path: string): number {
  const q = query.slice(query.lastIndexOf('/') + 1).toLowerCase()
  if (!q) return 2
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const stem = name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name
  if (name === q || stem === q) return 0
  if (name.startsWith(q) || name.includes(`-${q}`) || name.includes(`_${q}`) || name.includes(`.${q}`)) return 1
  return name.includes(q) || path.toLowerCase().includes(q) ? 2 : 3
}

/** The list's rows: omp's matches by how well the name matches, files with uncommitted changes
 *  first among equals, else omp's order. With nothing typed, the files this conversation
 *  changed come first (W15.D5). */
export function rankFiles(query: string, found: readonly FileHit[], dirty: ReadonlySet<string>, changed: readonly string[], limit = 25): FileHit[] {
  const seen = new Set<string>()
  const rows = [...(query ? [] : changed.map(path => ({ path, dir: false }))), ...found]
    .filter(h => !seen.has(h.path) && !!seen.add(h.path))
    .map((h, i) => ({ ...h, dirty: dirty.has(h.path), i, tier: query ? tier(query, h.path) : 0 }))
  if (query) rows.sort((a, b) => a.tier - b.tier || Number(b.dirty) - Number(a.dirty) || a.i - b.i)
  return rows.slice(0, limit).map(({ path, dir, dirty }) => ({ path, dir, dirty }))
}
