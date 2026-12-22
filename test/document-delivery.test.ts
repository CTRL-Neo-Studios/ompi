import { afterAll, afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { documentDelivery, type Destination } from '../src-tauri/resources/document-delivery'
import { buildItems, buildTree } from '../app/utils/omp/transcript'
import { parseEntries } from '../app/utils/omp/schema'
import { chipOf } from '../app/utils/omp/mentions'

const cwd = mkdtempSync(join(tmpdir(), 'ompi-delivery-'))
const sessionId = 'fixture'
const route: Destination = { provider: 'fixture', sessionId, modelId: 'a', window: 8_000_000, used: 200, progressive: true }
let destination = route
const docs = documentDelivery(() => destination)
afterAll(() => rmSync(cwd, { recursive: true, force: true }))
afterEach(() => {
  destination = route
  docs.clear()
})
const id = () => crypto.randomUUID()
const marker = (key: string) => `[ompi-document:${key}]`
async function inspect(body: string) {
  const inspection = id()
  await Bun.write(join(cwd, 'doc.txt'), body)
  await docs.inspect(cwd, { id: inspection, paths: ['doc.txt'], limit: 0 })
  return { id: id(), inspection, tokens: 200 + Math.ceil(Buffer.byteLength(body) / 3), mode: 'full' }
}

test('only the intended session and one matching message can receive the snapshot', async () => {
  const args = await inspect('only this owner')
  await docs.prepare(cwd, args)
  expect(docs.consume(marker(args.id), 'other')).toBeUndefined()
  expect(docs.consume('an unrelated prompt', sessionId)).toBeUndefined()
  const msg = docs.consume(marker(args.id), sessionId)
  expect(msg?.content.at(-1)?.text).toBe('only this owner')
  expect(docs.consume(marker(args.id), sessionId)).toBeUndefined()
  const pending = { ...args, id: id() }
  await docs.prepare(cwd, pending)
  docs.cancel(pending.id)
  expect(docs.consume(marker(pending.id), sessionId)).toBeUndefined()
})

test('changed contents, cancelled work, model and budget changes prevent silent delivery', async () => {
  const args = await inspect('first')
  await Bun.write(join(cwd, 'doc.txt'), 'second')
  await expect(docs.prepare(cwd, args)).rejects.toThrow(/changed/)
  const more = await inspect('x'.repeat(300_000))
  const preparing = docs.prepare(cwd, more)
  docs.cancel(more.id)
  await expect(preparing).rejects.toThrow()
  expect(docs.consume(marker(more.id), sessionId)).toBeUndefined()
  destination = { ...route, modelId: 'other' }
  await expect(docs.prepare(cwd, more)).rejects.toThrow(/changed/)
  destination = route
  await docs.prepare(cwd, more)
  destination = { ...route, used: route.window - more.tokens + 1 }
  expect(() => docs.verify(more.id)).toThrow(/changed/)
})

test('full text at each old boundary, including a single long line and the first byte past 5 MiB', async () => {
  for (const delta of [-1, 0, 1]) {
    for (const body of ['!'.repeat(51200 + delta), 'x\n'.repeat(2999 + delta) + 'z', 'M'.repeat(5 * 1048576 + delta)]) {
      const args = await inspect(body)
      if (body.length > 5 * 1048576) await expect(docs.prepare(cwd, args)).rejects.toThrow(/Confirm/)
      await docs.prepare(cwd, { ...args, confirmed: true })
      const delivered = docs.consume(marker(args.id), sessionId)!
      expect(delivered.content.slice(1).map(b => b.text).join('') === body).toBe(true)
    }
  }
})

test('two documents above the old combined cap retain order and complete contents', async () => {
  const paths = ['left.txt', 'right.txt']
  const left = 'L'.repeat(3 * 1048576)
  const right = 'R'.repeat(3 * 1048576)
  await Bun.write(join(cwd, paths[0]!), left)
  await Bun.write(join(cwd, paths[1]!), right)
  const inspection = id()
  await docs.inspect(cwd, { id: inspection, paths, limit: 5 })
  const key = id()
  await docs.prepare(cwd, { id: key, inspection, mode: 'full', tokens: 2_100_000 })
  const sent = docs.consume(marker(key), sessionId)!
  expect(sent.details.files.map(f => f.path)).toEqual(paths)
  expect(sent.content.filter(b => !b.text.startsWith('Complete file')).map(b => b.text).join('') === left + right).toBe(true)
})

test('a progressive capability cannot read past the turn budget or survive closing the session', async () => {
  const args = await inspect('x'.repeat(96_000))
  await docs.prepare(cwd, { ...args, mode: 'progressive' })
  const first = docs.consume(marker(args.id), sessionId)!
  const key = first.details.files[0]!.id
  for (let i = 1; i <= 8; i++) expect((await docs.read(key, sessionId)).details.documentRange.start).toBe(i * 8192)
  await expect(docs.read(key, sessionId)).rejects.toThrow(/budget/)
  docs.clear()
  await expect(docs.resume({ id: id(), key, start: 9 * 8192 })).rejects.toThrow(/no longer available/)
})

test('progressive delivery is contiguous across an interrupted turn; preview grants no range access', async () => {
  const body = 'x'.repeat(8191) + '𐐀' + 'y'.repeat(14900) + 'LAST'
  const args = await inspect(body)
  await docs.prepare(cwd, { ...args, mode: 'preview' })
  const preview = docs.consume(marker(args.id), sessionId)!
  expect(preview.content.at(-1)?.text).toBe(body.slice(0, 8191))
  await expect(docs.read(preview.details.files[0]!.id, sessionId)).rejects.toThrow()
  const first = id()
  await docs.prepare(cwd, { ...args, id: first, mode: 'progressive' })
  const start = docs.consume(marker(first), sessionId)!
  const key = start.details.files[0]!.id
  await Bun.write(join(cwd, 'doc.txt'), 'replaced')
  await expect(docs.read(key, 'other')).rejects.toThrow()
  await expect(docs.read(key, sessionId, AbortSignal.abort())).rejects.toThrow()
  const read = await docs.read(key, sessionId)
  const range = read.details.documentRange
  expect(range.start).toBe(8191)
  expect(read.content[0]!.text).toContain('𐐀')
  docs.end()
  await expect(docs.read(key, sessionId)).rejects.toThrow()
  await expect(docs.resume({ id: id(), key, start: range.end + 1 })).rejects.toThrow()
  const next = id()
  await docs.resume({ id: next, key, start: range.end })
  const end = docs.consume(marker(next), sessionId)!
  expect(end.content[0]!.text.endsWith('LAST')).toBe(true)
  await expect(docs.resume({ id: id(), key, start: end.details.files[0]!.end })).rejects.toThrow()
  const history = [
    { type: 'message', message: { role: 'user', content: marker(first) } },
    { ...start, type: 'custom_message' },
    { type: 'message', message: { role: 'toolResult', toolName: 'read_attachment', toolCallId: 'abc', content: [], details: read.details } },
    { type: 'message', message: { role: 'user', content: marker(next) } },
    { ...end, type: 'custom_message' },
  ]
  const note = (skip: boolean) => {
    const entries = parseEntries(history.filter((_, i) => !skip || i !== 2).map((e, i) => ({ ...e, parentId: i ? String(i - 1) : null, id: String(i) })))
    const [item] = buildItems(buildTree(entries), entries.at(-1)!.id)
    return item?.kind === 'user' && chipOf(item.read?.['doc.txt'], 'doc.txt').note
  }
  expect(note(false)).toBe('Full')
  expect(note(true)).toContain('Partial')
})
