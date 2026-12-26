import { inspectDocuments, snapshotDocument, type FileInfo, type Snapshot } from './documents'

// Only metadata crosses the webview boundary. The bridge owns the private readers.
export interface Destination {
  sessionId: string
  provider: string
  modelId: string
  window: number
  used?: number
  progressive: boolean
}
interface Reader {
  snapshot: Snapshot
  sessionId: string
  path: string
  size: number
  end: number
  reading?: boolean
  timer?: ReturnType<typeof setTimeout>
}
interface Range { id: string, path: string, start: number, end: number, size: number, mode: 'full' | 'preview' | 'progressive' }
type Block = { type: 'text', text: string }
interface Pending {
  id: string
  destination: Destination
  files: Range[]
  content: Block[]
  readers: Map<string, Reader>
  continued?: Reader
  tokens: number
}
const requireString = (v: unknown) => {
  if (typeof v !== 'string' || !v || v.length > 8192 || v.includes('\0')) throw new Error('Invalid attachment reference.')
  return v
}
const text = (text: string): Block => ({ type: 'text', text })
const available = (d: Destination) => d.used === undefined || !d.window ? undefined : Math.max(0, d.window - d.used)
function sameDestination(a: Destination, b: Destination) {
  return a.sessionId === b.sessionId && a.provider === b.provider && a.modelId === b.modelId && a.window === b.window
}
const changed = 'The model, session or available context changed. Review the attachments again.'
const expired = 'The attachment snapshot is no longer available. Attach the file again.'
const ttl = 30 * 60_000

export function documentDelivery(current: () => Destination) {
  const work = new Map<string, AbortController>()
  const readers = new Map<string, Reader>()
  const active = new Set<string>()
  let rangesLeft = 0
  let newestInspection = ''
  let inspected: { id: string, files: FileInfo[], destination: Destination } | undefined
  let pending: Pending | undefined
  let expiry: ReturnType<typeof setTimeout> | undefined

  function release(id: string) {
    const reader = readers.get(id)
    if (!reader) return
    clearTimeout(reader.timer)
    readers.delete(id)
    active.delete(id)
    void reader.snapshot.close()
  }
  function retain(id: string, reader: Reader) {
    readers.set(id, reader)
    clearTimeout(reader.timer)
    reader.timer = setTimeout(() => release(id), ttl)
    reader.timer.unref()
  }
  function discard() {
    clearTimeout(expiry)
    if (pending) for (const r of pending.readers.values()) void r.snapshot.close()
    pending = undefined
  }
  function cancel(id: string) {
    work.get(id)?.abort()
    if (inspected?.id === id) inspected = undefined
    if (pending?.id === id) discard()
  }
  function clear() {
    for (const c of work.values()) c.abort()
    inspected = undefined
    discard()
    for (const id of readers.keys()) release(id)
  }
  async function run(id: string, job: (signal: AbortSignal) => Promise<object>) {
    if (!/^[a-f0-9-]{36}$/.test(id) || work.has(id)) throw new Error('Invalid attachment request.')
    const c = new AbortController()
    work.set(id, c)
    try {
      return await job(c.signal)
    }
    finally {
      work.delete(id)
    }
  }
  function stage(batch: Pending) {
    discard()
    pending = batch
    expiry = setTimeout(discard, 60_000)
    expiry.unref()
    return { marker: `[ompi-document:${batch.id}]` }
  }
  function verify(id: string) {
    const d = current()
    const left = available(d)
    if (!pending || pending.id !== id || !sameDestination(pending.destination, d)
      || (left === undefined ? available(pending.destination) !== undefined : pending.tokens > left)
      || (pending.continued && pending.continued !== readers.get(pending.files[0]!.id))) throw new Error(changed)
    return {}
  }
  function consume(prompt: string, sessionId: string) {
    active.clear()
    const batch = pending
    if (!batch || batch.destination.sessionId !== sessionId) return
    const marker = `[ompi-document:${batch.id}]`
    if (prompt !== marker && !prompt.endsWith(`\n\n${marker}`)) return
    const now = current()
    if (!sameDestination(batch.destination, now)) {
      discard()
      throw new Error(changed)
    }
    clearTimeout(expiry)
    pending = undefined
    rangesLeft = 8
    for (const range of batch.files) {
      const reader = batch.readers.get(range.id) ?? readers.get(range.id)
      if (!reader) continue
      reader.end = range.end
      if (range.end === range.size) release(range.id)
      else {
        active.add(range.id)
        retain(range.id, reader)
      }
    }
    return { customType: 'ompi-document', display: false, attribution: 'user' as const, content: batch.content, details: { id: batch.id, files: batch.files, continued: !!batch.continued } }
  }
  async function inspect(cwd: string, args: Record<string, unknown>) {
    const id = requireString(args.id)
    if (!Array.isArray(args.paths) || !args.paths.length || ![0, 5, 10, 25, 50].includes(Number(args.limit))) throw new Error('Invalid attachment selection.')
    const paths = args.paths.map(requireString)
    const destination = current()
    newestInspection = id
    inspected = undefined
    return run(id, async (signal) => {
      const files = await inspectDocuments(cwd, paths, Number(args.limit), signal)
      signal.throwIfAborted()
      if (id !== newestInspection || !sameDestination(destination, current())) throw new Error(changed)
      inspected = { id, files, destination }
      return { files, destination }
    })
  }
  async function prepare(cwd: string, args: Record<string, unknown>) {
    const id = requireString(args.id)
    const mode = args.mode
    const source = inspected
    if (!source || source.id !== args.inspection || (mode !== 'full' && mode !== 'preview' && mode !== 'progressive')) throw new Error('Check the attachments again before sending.')
    const files = source.files.filter(f => f.kind === 'text')
    if (!files.length || source.files.some(f => f.kind === 'over' || f.kind === 'binary')) throw new Error('Remove unavailable or over-limit attachments.')
    if (mode === 'full' && files.some(f => f.size > 5 * 1024 * 1024) && args.confirmed !== true) throw new Error('Confirm the large file before sending.')
    const bytes = files.reduce((n, f) => n + (mode === 'full' ? f.size : Math.min(8192, f.size)), 0)
    if (bytes > 16 * 1024 * 1024) throw new Error('Too much text for one request. Read progressively or send fewer files.')
    const needed = Number(args.tokens)
    if (needed < Math.ceil(bytes / 3) + files.length * 128) throw new Error('Check the estimated input before sending.')
    const check = () => {
      const d = current()
      const left = available(d)
      if (inspected !== source || !sameDestination(source.destination, d) || !Number.isSafeInteger(needed) || needed < 0 || (left === undefined ? args.confirmed !== true : left < needed)
        || (mode === 'progressive' && !d.progressive)) throw new Error(changed)
      return d
    }
    check()
    return run(id, async (signal) => {
      const batch: Pending = { id, destination: source.destination, files: [], content: [], readers: new Map(), tokens: needed }
      try {
        for (const f of files) {
          const snapshot = await snapshotDocument(cwd, f, mode, signal)
          const key = `${id}:${batch.files.length}`
          const { path, size } = f
          const { end } = snapshot
          if (mode === 'progressive' && end < size) batch.readers.set(key, { snapshot, sessionId: source.destination.sessionId, path, size, end })
          else await snapshot.close()
          signal.throwIfAborted()
          const note = end === size ? 'Complete file' : mode === 'preview' ? 'Preview only' : `Use read_attachment with id ${key} to read the remaining ranges in order through EOF before answering.`
          batch.content.push(text(`${note} · ${JSON.stringify(path)} · bytes [0, ${end}) of ${size}\n`), ...snapshot.blocks)
          batch.files.push({ id: key, path, size, start: 0, end, mode })
        }
        batch.destination = check()
        return stage(batch)
      }
      catch (e) {
        for (const r of batch.readers.values()) await r.snapshot.close()
        throw e
      }
    })
  }
  async function next(key: string, start: number, signal?: AbortSignal) {
    const reader = readers.get(key)
    const d = current()
    if (!reader || reader.sessionId !== d.sessionId || reader.reading || reader.end !== start) throw new Error(expired)
    const left = available(d)
    if (!d.progressive || (left !== undefined && left < Math.ceil(Math.min(8192, reader.size - start) / 3) + 128)) throw new Error('Not enough context for the next range. Choose a model with more available input.')
    reader.reading = true
    try {
      const chunk = await reader.snapshot.read(start, signal)
      signal?.throwIfAborted()
      if (reader !== readers.get(key) || !sameDestination(d, current())) throw new Error(expired)
      const range: Range = { id: key, path: reader.path, size: reader.size, start, end: chunk.end, mode: 'progressive' }
      const more = chunk.end < reader.size ? `Call read_attachment with id ${key} again for the next range.` : 'EOF'
      return { range, reader, content: [text(`${JSON.stringify(reader.path)} · bytes [${start}, ${chunk.end}) of ${reader.size}. ${more}\n${chunk.text}`)] }
    }
    finally {
      reader.reading = false
    }
  }
  async function read(key: string, sessionId: string, signal?: AbortSignal) {
    if (sessionId !== current().sessionId || !active.has(key)) throw new Error(expired)
    if (rangesLeft <= 0) throw new Error('Range budget reached. Stop here and let the user choose Continue reading.')
    rangesLeft--
    const result = await next(key, readers.get(key)!.end, signal)
    if (!active.has(key)) throw new Error(expired)
    const { range, reader, content } = result
    reader.end = range.end
    if (range.end === range.size) release(key)
    else retain(key, reader)
    if (rangesLeft === 0 && range.end < range.size) content.push(text('Range budget reached. Stop here; the user can choose Continue reading.'))
    return { content, details: { documentRange: range } }
  }
  async function resume(args: Record<string, unknown>) {
    const id = requireString(args.id)
    return run(id, async (signal) => {
      const { range, reader, content } = await next(requireString(args.key), Number(args.start), signal)
      return stage({ id, destination: current(), files: [range], content, readers: new Map(), continued: reader, tokens: Math.ceil((range.end - range.start) / 3) + 128 })
    })
  }
  return { inspect, prepare, verify, consume, resume, read, cancel, clear, end: () => active.clear() }
}
