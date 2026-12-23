import { isUtf8 } from 'node:buffer'
import { createHash, randomUUID } from 'node:crypto'
import { constants, type BigIntStats } from 'node:fs'
import { lstat, open, readdir, stat, unlink, type FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'

export interface FileInfo {
  path: string
  kind: 'text' | 'native' | 'binary' | 'over'
  size: number
  stamp: string
  tokens: number
}

export interface Snapshot {
  blocks: { type: 'text', text: string }[]
  end: number
  read(offset: number, signal?: AbortSignal): Promise<{ text: string, end: number }>
  close(): Promise<void>
}

const MiB = 1024 * 1024
const RANGE = 8192
// omp clips a single long string on disk. This byte bound also bounds UTF-16 length.
const BLOCK = 125_000
// Leave images, audio, video and Markit conversions to omp's file-mention pipeline.
const NATIVE = /^\.(?:png|jpe?g|gif|webp|bmp|ico|avif|mp3|wav|m4a|ogg|opus|flac|aac|aiff?|wma|mp4|mov|mkv|webm|m4v|avi|wmv|pdf|docx|pptx|xlsx|epub)$/i
// omp also recognizes these image headers without a filename extension.
const IMAGE_HEADERS = [Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('ffd8ff', 'hex'), Buffer.from('GIF87a'), Buffer.from('GIF89a')]
const changed = () => new Error('An attachment changed. Review the files before sending again.')

// Never surface a system error containing a private path in a bridge reply or log.
function fileError(e: NodeJS.ErrnoException): never {
  if (e.code === 'ENOSPC' || e.code === 'EDQUOT') throw new Error('Not enough space for the attachment snapshot.')
  throw new Error('Cannot access an attachment. Check that the file is still available and readable.')
}

function identity(name: string, s: BigIntStats) {
  if (!s.isFile()) throw new Error('Only regular files can be attached. Choose a file, not a link or folder.')
  return createHash('sha256').update(`${name}\0${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`).digest('hex')
}

// Only shorten non-final chunks. A truncated sequence at EOF is invalid, not an excerpt.
function prefix(bytes: Buffer, length: number) {
  let i = length - 1
  while (i > 0 && length - i < 4 && (bytes[i]! & 0xc0) === 0x80) i--
  const lead = bytes[i]!
  const width = lead < 0xc0 ? 1 : lead < 0xe0 ? 2 : lead < 0xf0 ? 3 : 4
  return bytes.subarray(0, i + width > length ? i : length)
}

async function chunk(f: FileHandle, buffer: Buffer, offset: number, size: number, signal?: AbortSignal) {
  const length = Math.min(buffer.length, size - offset)
  let n = 0
  while (n < length) {
    signal?.throwIfAborted()
    const { bytesRead } = await f.read(buffer, n, length - n, offset + n).catch(fileError)
    if (!bytesRead) throw changed()
    n += bytesRead
  }
  signal?.throwIfAborted()
  return offset + n < size ? prefix(buffer, n) : buffer.subarray(0, n)
}

interface Admission {
  size: number
  stamp: string
  consume(bytes: Buffer, offset: number): Promise<void>
}

async function scan(cwd: string, path: string, limit: number, signal: AbortSignal, admission?: Admission): Promise<FileInfo> {
  signal.throwIfAborted()
  if (!path || path.includes('\0')) throw new Error('Invalid attachment path.')
  const name = resolve(cwd, path)
  const initial = await lstat(name, { bigint: true }).catch(fileError)
  const stamp = identity(name, initial)
  const size = Number(initial.size)
  if (!Number.isSafeInteger(size) || size < 0) throw new Error('Attachment size is unsupported.')
  if (admission && (admission.size !== size || !admission.stamp.startsWith(`${stamp}:`))) throw changed()
  if (NATIVE.test(extname(name))) return { path, size, stamp, kind: 'native', tokens: 0 }
  // Approximate mixed prose/code as three UTF-8 bytes per input token, not a provider count.
  const tokens = Math.ceil(size / 3)
  if (limit && size > limit * MiB) return { path, size, stamp, kind: 'over', tokens }

  const f = await open(name, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(fileError)
  try {
    const check = async () => {
      if (identity(name, await f.stat({ bigint: true }).catch(fileError)) !== stamp) throw changed()
    }
    await check()
    const hash = createHash('sha256')
    const buffer = Buffer.allocUnsafe(Math.min(BLOCK, size))
    let offset = 0
    let kind: FileInfo['kind'] = 'text'
    while (offset < size) {
      const bytes = await chunk(f, buffer, offset, size, signal)
      if (bytes.includes(0) || !isUtf8(bytes)) {
        const image = !offset && (IMAGE_HEADERS.some(header => bytes.subarray(0, header.length).equals(header))
          || (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP'))
        kind = image ? 'native' : 'binary'
        break
      }
      hash.update(bytes)
      if (admission) await admission.consume(bytes, offset)
      offset += bytes.length
    }
    await check()
    if (identity(name, await lstat(name, { bigint: true }).catch(fileError)) !== stamp) throw changed()
    if (kind !== 'text') return { path, size, stamp, kind, tokens: 0 }
    return { path, size, stamp: `${stamp}:${hash.digest('hex')}`, kind: 'text', tokens }
  }
  finally { await f.close() }
}

/** What a preview shows of one path (plans/W77-composer-drafts-and-tray.md §5). */
export type Peek
  = | { kind: 'text', text: string, size: number, stamp: string, cut: boolean }
    | { kind: 'picture', data: string, mimeType: string, size: number }
    | { kind: 'folder', entries: string[], more: number }
    | { kind: 'other', size: number }

const PICTURES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.avif': 'image/avif' }
const PEEK_TEXT = MiB
const PEEK_PICTURE = 8 * MiB
const PEEK_ENTRIES = 200

/** Read-only, bounded, with omp's own rights: the start of a text file, a picture, or a folder's
 *  first names. A link is followed, unlike an attachment's: nothing here is sent. */
export async function peekDocument(cwd: string, path: string): Promise<Peek> {
  if (!path || path.includes('\0')) throw new Error('Invalid path.')
  const name = resolve(cwd, path)
  const info = await stat(name, { bigint: true }).catch((e: NodeJS.ErrnoException) => {
    throw new Error(e.code === 'ENOENT' ? 'It isn’t there any more.' : 'omp can’t read it.')
  })
  if (info.isDirectory()) {
    const all = await readdir(name, { withFileTypes: true }).catch(fileError)
    const entries = all.map(e => `${e.name}${e.isDirectory() ? '/' : ''}`).sort((a, b) => Number(b.endsWith('/')) - Number(a.endsWith('/')) || a.localeCompare(b))
    return { kind: 'folder', entries: entries.slice(0, PEEK_ENTRIES), more: Math.max(0, entries.length - PEEK_ENTRIES) }
  }
  const size = Number(info.size)
  const mimeType = PICTURES[extname(name).toLowerCase()]
  // A device or a pipe could block for ever; anything but a file is only named.
  if (!info.isFile() || (mimeType && size > PEEK_PICTURE) || (!mimeType && NATIVE.test(extname(name)))) return { kind: 'other', size }
  const f = await open(name, constants.O_RDONLY | constants.O_NONBLOCK).catch(fileError)
  try {
    const bytes = await chunk(f, Buffer.allocUnsafe(Math.min(size, mimeType ? PEEK_PICTURE : PEEK_TEXT)), 0, size)
    if (mimeType) return { kind: 'picture', data: bytes.toString('base64'), mimeType, size }
    if (bytes.includes(0) || !isUtf8(bytes)) return { kind: 'other', size }
    return { kind: 'text', text: bytes.toString('utf8'), size, stamp: `${info.ino}:${info.size}:${info.mtimeNs}`, cut: bytes.length < size }
  }
  finally { await f.close() }
}

/** Which of these absolute paths are files now. */
export const existingFiles = (paths: string[]): Promise<boolean[]> =>
  Promise.all(paths.map(p => stat(p).then(s => s.isFile(), () => false)))

const LOOK_LINES = 12
const LOOK_PICTURE = MiB
export type Look = { kind: 'text', text: string, first: number, count: number, cut: boolean } | Exclude<Peek, { kind: 'text' | 'folder' }>
/** A few lines around `line` (the start without one) for a card, or a small picture. A line past
 *  the end shows the end: the file got shorter. */
export async function lookAt(cwd: string, path: string, line = 1): Promise<Look> {
  const peek = await peekDocument(cwd, path)
  if (peek.kind === 'folder') throw new Error('It’s a folder now.')
  if (peek.kind === 'picture' && peek.size > LOOK_PICTURE) return { kind: 'other', size: peek.size }
  if (peek.kind !== 'text') return peek
  const lines = peek.text.split(/\r\n?|\n/)
  if (lines.length > 1 && !lines.at(-1)) lines.pop()
  const first = Math.max(1, Math.min(line - 3, lines.length - LOOK_LINES + 1))
  // One line of a minified file can be the whole of it.
  const text = lines.slice(first - 1, first - 1 + LOOK_LINES).map(l => l.slice(0, 300)).join('\n')
  return { kind: 'text', text, first, count: lines.length, cut: peek.cut }
}

export async function inspectDocuments(cwd: string, paths: string[], limit: number, signal: AbortSignal): Promise<FileInfo[]> {
  if (![0, 5, 10, 25, 50].includes(limit)) throw new Error('Invalid text attachment limit.')
  const files: FileInfo[] = []
  for (const path of paths) files.push(await scan(cwd, path, limit, signal))
  signal.throwIfAborted()
  return files
}

// Unlink before writing a single byte. Only this descriptor can serve subsequent ranges;
// neither replacing the source nor restarting the app can reopen this snapshot.
async function privateCopy() {
  const name = join(tmpdir(), `ompi-document-${randomUUID()}`)
  const f = await open(name, 'wx+', 0o600).catch(fileError)
  try {
    await unlink(name)
  }
  catch (e) {
    await f.close()
    fileError(e as NodeJS.ErrnoException)
  }
  return f
}

export async function snapshotDocument(cwd: string, file: FileInfo, mode: 'full' | 'preview' | 'progressive', signal: AbortSignal): Promise<Snapshot> {
  signal.throwIfAborted()
  const { path, kind, size, stamp } = file
  if (kind !== 'text') throw new Error('Only inspected UTF-8 text can be attached as a document.')
  if (mode === 'full' && size > 16 * MiB) throw new Error('This document exceeds the full attachment transport limit.')
  const blocks: Snapshot['blocks'] = []
  let end = 0
  let copy = mode === 'progressive' ? await privateCopy() : undefined
  async function close() {
    const f = copy
    copy = undefined
    await f?.close()
  }
  try {
    const actual = await scan(cwd, path, 0, signal, {
      size, stamp,
      async consume(bytes, offset) {
        if (mode === 'full' || offset === 0) {
          const part = mode !== 'full' && bytes.length > RANGE ? prefix(bytes, RANGE) : bytes
          blocks.push({ type: 'text', text: part.toString('utf8') })
          end += part.length
        }
        if (!copy) return
        let n = 0
        while (n < bytes.length) {
          signal.throwIfAborted()
          const { bytesWritten } = await copy.write(bytes, n, bytes.length - n, offset + n).catch(fileError)
          if (!bytesWritten) throw new Error('Could not save the attachment snapshot.')
          n += bytesWritten
        }
      },
    })
    signal.throwIfAborted()
    if (actual.kind !== 'text' || actual.stamp !== stamp) throw changed()
    return {
      blocks, end, close,
      async read(offset, signal) {
        if (!copy) throw new Error('No progressive snapshot is available. Attach the file again.')
        if (!Number.isSafeInteger(offset) || offset < 0 || offset >= actual.size) throw new Error('Invalid attachment offset.')
        const bytes = await chunk(copy, Buffer.allocUnsafe(Math.min(RANGE, actual.size - offset)), offset, actual.size, signal)
        if (!copy) throw new Error('The attachment snapshot expired.')
        if (!isUtf8(bytes)) throw new Error('The offset splits a UTF-8 character.')
        return { text: bytes.toString('utf8'), end: offset + bytes.length }
      },
    }
  }
  catch (e) {
    await close()
    throw e
  }
}
