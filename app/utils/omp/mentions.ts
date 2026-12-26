// The composer's `@` list (plans/W15-mentions.md §3.1): the mention being typed at the caret,
// what picking a file puts in its place, and the list's order. omp resolves what is sent.
import { sameFolder } from '../paths'
import type { DocumentRange } from './documents'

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

/** Replace the whole mention, including any closing quote after the caret. A folder keeps
 *  the caret inside its quotes so typing can continue into a child. */
export function placeMention(insert: string, after: string, quoted: boolean) {
  const tail = (quoted ? /^[^"]*"?/ : /^[^\s@"]*/).exec(after)![0].length
  const put = /^\s/.test(after.slice(tail)) ? insert.trimEnd() : insert
  return { tail, put, caret: insert.endsWith('/"') ? put.length - 1 : put.length }
}

/** A file ends in a space; a folder ends in a slash and keeps the list open. */
export function mentionText(hit: FileHit): string {
  const path = hit.path.replaceAll('"', '') + (hit.dir ? '/' : '')
  const token = /[\s']/.test(path) ? `@"${path}"` : `@${path}`
  return hit.dir ? token : `${token} `
}

/** How well a path matches what is typed, as omp's list ranks it: lower is better. */
function tier(query: string, path: string): number {
  const q = /[^\\/]*$/.exec(query)![0].toLowerCase()
  if (!q) return 2
  const name = /[^\\/]*$/.exec(path)![0].toLowerCase()
  const stem = name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name
  if (name === q || stem === q) return 0
  if (name.startsWith(q) || name.includes(`-${q}`) || name.includes(`_${q}`) || name.includes(`.${q}`)) return 1
  return name.includes(q) || path.toLowerCase().includes(q) ? 2 : 3
}

/** The list's rows: omp's matches by how well the name matches, files with uncommitted changes
 *  first among equals, else omp's order. With nothing typed, the files this conversation
 *  changed come first (W15.D5). `dirty` holds `sameFolder` keys; a path spelled with `\` and
 *  with `/` is one row. */
export function rankFiles(query: string, found: readonly FileHit[], dirty: ReadonlySet<string>, changed: readonly string[], limit = 25): FileHit[] {
  const seen = new Set<string>()
  const rows = [...(query ? [] : changed.map(path => ({ path, dir: false }))), ...found]
    .filter(h => !seen.has(sameFolder(h.path)) && !!seen.add(sameFolder(h.path)))
    .map((h, i) => ({ ...h, dirty: dirty.has(sameFolder(h.path)), i, tier: query ? tier(query, h.path) : 0 }))
  if (query) rows.sort((a, b) => a.tier - b.tier || Number(b.dirty) - Number(a.dirty) || a.i - b.i)
  return rows.slice(0, limit).map(({ path, dir, dirty }) => ({ path, dir, dirty }))
}

// ── Sent messages (plans/W15 §3.2) ─────────────────────────────────────────────────────────

/** A mention as omp finds it in sent text (`utils/file-mentions.ts`): `@path`, `@"a path"`,
 *  `@'a path'`, at the start of a word. */
const SENT = /(^|[\s([{<"'`])@(?:"([^"]+)"|'([^']+)'|([^\s@]+))/g

export type Piece = string | { path: string, raw: string }

/** `text` cut at its mentions. A bare one leaves its trailing punctuation to the text, as omp
 *  does; a bare `@word` with no `/` or `.` is prose. */
export function mentionPieces(text: string): Piece[] {
  const out: Piece[] = []
  let from = 0
  for (const m of text.matchAll(SENT)) {
    const start = m.index + m[1]!.length
    const bare = m[4]
    const path = bare === undefined ? (m[2] ?? m[3])! : bare.replace(/[)\]}>.,;:!?"'`]+$/, '')
    if (bare !== undefined && !/[/.]/.test(path)) continue
    const raw = bare === undefined ? m[0].slice(m[1]!.length) : `@${path}`
    if (start > from) out.push(text.slice(from, start))
    out.push({ path, raw })
    from = start + raw.length
  }
  if (from < text.length) out.push(text.slice(from))
  return out
}

/** Preserve the attachment paragraph on edits and retries as well as the initial send. */
export function withAttachments(text: string, paths: string[]): string {
  if (!paths.length) return text
  const paragraph = paths.map((path) => {
    const quote = path.includes('"') ? '\'' : '"'
    if (/[\r\n]/.test(path) || path.includes(quote)) throw new Error('Rename the file so its path can be quoted for omp.')
    return `@${quote}${path}${quote}`
  }).join(' ')
  return text ? `${text}\n\n${paragraph}` : paragraph
}

/** The files the paperclip attached: the composer sends them as a last paragraph of mentions
 *  alone. Mentions written in the text stay in it. */
export function splitAttachments(text: string): { text: string, files: string[] } {
  const cut = text.lastIndexOf('\n\n')
  const last = cut < 0 ? text : text.slice(cut + 2)
  const pieces = mentionPieces(last)
  if (!pieces.some(p => typeof p !== 'string') || pieces.some(p => typeof p === 'string' && p.trim())) return { text: text.trim(), files: [] }
  return { text: cut < 0 ? '' : text.slice(0, cut).trim(), files: pieces.flatMap(p => (typeof p === 'string' ? [] : [p.path])) }
}

/** What omp did with a mentioned file, from its `fileMention` message. */
export type ReadKind = 'file' | 'partial' | 'folder' | 'picture' | 'audio' | 'tooLarge' | 'binary'
export interface FileRead { kind: ReadKind, lines?: number, document?: DocumentRange, pathOnly?: boolean }

/** What omp attached for one mention (a `fileMention` file). Its text reads as a folder unless
 *  it opens with omp's numbered-lines header (`[notes.txt#0127]`) or the name has an extension.
 *  ponytail: a guess from the text, as omp doesn't say; a file without an extension read with
 *  numbered lines off reads as a folder. */
export function readKind(f: { path: string, content: string, skippedReason?: string, image?: unknown, audio?: unknown }): ReadKind {
  if (f.skippedReason === 'tooLarge' || f.skippedReason === 'binary') return f.skippedReason
  if (f.image) return 'picture'
  if (f.audio) return 'audio'
  if (/\n\n\[(?:Showing lines 1-\d+ of \d+\. Use :\d+- to continue|Line 1 is [^\n]+exceeds [^\n]+limit\.[^\n]*)\]$/.test(f.content)) return 'partial'
  if (/^\[[^\]\n]+#[0-9A-Z]{4}\]/.test(f.content)) return 'file'
  return /[\\/]$/.test(f.path) || !/\.[^\\/.]+$/.test(f.path) ? 'folder' : 'file'
}

/** A mention's chip: what it says after the name, and whether it needs the user's eye. */
export interface Chip { note: string, folder: boolean, warn?: boolean, title?: string }

/** The chip for mentioned `path`: from omp's read of it, or `undefined` when omp read nothing
 *  the message mentioned, as in a steer or a follow-up (§6). */
export function chipOf(read: FileRead | undefined, path: string): Chip {
  if (!read) return { note: 'not read', folder: /[\\/]$/.test(path), title: 'omp reads what a message mentions only when the message starts a turn, and only paths that exist. This one was sent while omp was working, or the path wasn\'t there.' }
  if (read.pathOnly) return { note: 'Path only', folder: false, title: 'Only the path was sent, without file contents.' }
  if (read.document) {
    const { size, end, mode } = read.document
    const note = end === size ? 'Full' : mode === 'preview' ? 'Preview' : 'Partial'
    const extent = `${end.toLocaleString()} of ${size.toLocaleString()} bytes provided`
    return { note: note === 'Partial' ? `Partial · ${end.toLocaleString()} B` : note, folder: false, title: extent, warn: end < size }
  }
  const n = read.lines
  const folder = read.kind === 'folder'
  switch (read.kind) {
    case 'folder': return { note: n === undefined ? 'folder' : `folder, ${n} ${n === 1 ? 'entry' : 'entries'}`, folder }
    case 'picture': return { note: 'picture', folder }
    case 'audio': return { note: 'audio', folder }
    case 'partial': return { note: 'partially attached', folder, warn: true, title: 'Only the beginning of this file was included in the message.' }
    case 'tooLarge': return { note: 'too large, not read', folder, warn: true }
    case 'binary': return { note: 'binary, not read', folder, warn: true }
    default: return { note: n === undefined ? 'read' : `${n} ${n === 1 ? 'line' : 'lines'}`, folder }
  }
}

/** The chip for `path` in a message omp read as `read`: with a read, a path it didn't resolve is
 *  text (undefined); without one (a steer, a follow-up, a message to an agent) every mention is
 *  a path omp didn't read. */
export const mentionChip = (read: Readonly<Record<string, FileRead>> | undefined, path: string): Chip | undefined =>
  (!read ? chipOf(undefined, path) : read[path] && chipOf(read[path], path))
