import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, renameSync, rmSync, symlinkSync, truncateSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { existingFiles, inspectDocuments, lookAt, peekDocument, snapshotDocument } from '../src-tauri/resources/documents'

const root = mkdtempSync(join(tmpdir(), 'ompi-documents-'))
const cwd = mkdtempSync(join(root, 'working-'))
const signal = new AbortController().signal
afterAll(() => rmSync(root, { recursive: true, force: true }))

async function inspect(path: string, data: string | Buffer) {
  writeFileSync(join(cwd, path), data)
  const [file] = await inspectDocuments(cwd, [path], 0, signal)
  return file!
}

test('a look is a dozen lines around the one named, and says how long the file is', async () => {
  const dir = mkdtempSync(join(root, 'look-'))
  writeFileSync(join(dir, 'a.ts'), Array.from({ length: 40 }, (_, i) => `line ${i + 1}\n`).join(''))
  const at = async (line?: number) => {
    const l = await lookAt(dir, 'a.ts', line)
    return l.kind === 'text' ? [l.first, l.text.split('\n').at(0), l.text.split('\n').length, l.count] : l
  }
  expect(await at()).toEqual([1, 'line 1', 12, 40])
  expect(await at(20)).toEqual([17, 'line 17', 12, 40])
  // Shorter than when it was named.
  expect(await at(900)).toEqual([29, 'line 29', 12, 40])
  writeFileSync(join(dir, 'a.ts'), 'x'.repeat(5000))
  expect(await lookAt(dir, 'a.ts', 1)).toMatchObject({ text: 'x'.repeat(300), first: 1, count: 1 })
  await expect(lookAt(root, dir)).rejects.toThrow('folder')
  expect(await existingFiles([join(dir, 'a.ts'), dir, join(dir, 'gone.ts')])).toEqual([true, false, false])
})

test('a preview is bounded, follows a link, and names what it cannot show', async () => {
  const dir = mkdtempSync(join(root, 'peek-'))
  const put = (name: string, data: string | Buffer) => writeFileSync(join(dir, name), data)
  put('a.ts', 'one\r\ntwo é\n')
  const text = await peekDocument(dir, 'a.ts')
  expect(text).toMatchObject({ kind: 'text', text: 'one\r\ntwo é\n', cut: false })
  put('a.ts', 'one\r\ntwo é!\n')
  const changed = await peekDocument(dir, 'a.ts')
  expect(changed.kind === 'text' && text.kind === 'text' && changed.stamp !== text.stamp).toBe(true)
  // Cut on a whole character, never half of one.
  put('big.txt', 'é'.repeat(700_000))
  const big = await peekDocument(dir, join(dir, 'big.txt'))
  expect(big.kind === 'text' && big.cut && /^é+$/.test(big.text)).toBe(true)
  put('p.png', Buffer.from('89504e47', 'hex'))
  expect(await peekDocument(dir, 'p.png')).toMatchObject({ kind: 'picture', mimeType: 'image/png', data: 'iVBORw==' })
  put('b.dat', Buffer.from([1, 0, 2]))
  expect(await peekDocument(dir, 'b.dat')).toEqual({ kind: 'other', size: 3 })
  put('empty.txt', '')
  expect(await peekDocument(dir, 'empty.txt')).toMatchObject({ kind: 'text', text: '' })
  if (process.platform !== 'win32') {
    symlinkSync(join(dir, 'a.ts'), join(dir, 'link.ts'))
    expect(await peekDocument(dir, 'link.ts')).toMatchObject({ kind: 'text' })
  }
  const folder = await peekDocument(root, dir)
  expect(folder.kind === 'folder' && folder.entries.includes('a.ts') && folder.more === 0).toBe(true)
  await expect(peekDocument(dir, 'gone.txt')).rejects.toThrow('isn’t there')
})

test('the finite limit is inclusive and precedes reading; native attachments retain their own limits and order', async () => {
  const limit = 5 * 1024 * 1024
  const paths = ['over.txt', 'picture.JPG', 'exact.txt', 'book.pdf', 'clip.webm', 'sound.aiff', 'short.txt']
  for (const path of paths) {
    const name = join(cwd, path)
    const delta = path === 'exact.txt' ? 0 : path === 'short.txt' ? -1 : 1
    if (delta > 0) {
      writeFileSync(name, '\0')
      truncateSync(name, limit + 1)
    }
    else writeFileSync(name, Buffer.alloc(limit + delta, 97))
  }
  const files = await inspectDocuments(cwd, paths, 5, signal)
  expect(files.map(f => f.path)).toEqual(paths)
  expect(files.map(f => f.kind)).toEqual(['over', 'native', 'text', 'native', 'native', 'native', 'text'])
  expect(files[2]).toMatchObject({ size: limit, tokens: Math.ceil(limit / 3) })
  await expect(snapshotDocument(cwd, files[0]!, 'preview', signal)).rejects.toThrow(/UTF-8/)
  expect((await inspectDocuments(cwd, ['over.txt'], 0, signal))[0]?.kind).toBe('binary')
})

test('images recognized by omp without extensions are not blocked as binary text', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  expect((await inspect('clipboard', png)).kind).toBe('native')
})

test('full delivery starts at zero above 5 MiB, preserving BOM, CRLF, split UTF-8, huge lines and literal mentions', async () => {
  const path = join(root, 'outside handoff.txt')
  const text = '\uFEFF' + 'x'.repeat(124_995) + '𠀀文\r\n' + 'z'.repeat(5 * 1024 * 1024) + '\r\n'.repeat(3001) + '@secret.txt\r\n/help'
  writeFileSync(path, text)
  const [file] = await inspectDocuments(cwd, [path], 0, signal)
  const snapshot = await snapshotDocument(cwd, file!, 'full', signal)
  try {
    expect(snapshot.end).toBe(Buffer.byteLength(text))
    expect(snapshot.blocks.every(b => b.type === 'text' && b.text.length <= 125_000 && b.text === Buffer.from(b.text).toString())).toBe(true)
    expect(snapshot.blocks.map(b => b.text).join('') === text).toBe(true)
  }
  finally { await snapshot.close() }
})

test('preview never sends the tail or cuts a four-byte character; progressive reads preserve the inspected bytes after edits and deletion', async () => {
  const first = 'a'.repeat(8191)
  const text = first + '𠀀' + 'b'.repeat(8187) + '\r\n' + '文'.repeat(43_000) + 'EOF'
  const file = await inspect('ranges.txt', text)
  const preview = await snapshotDocument(cwd, file, 'preview', signal)
  expect(preview.end).toBe(8191)
  expect(preview.blocks).toEqual([{ type: 'text', text: first }])
  await expect(preview.read(preview.end)).rejects.toThrow(/progressive/)
  await preview.close()

  const snapshot = await snapshotDocument(cwd, file, 'progressive', signal)
  try {
    writeFileSync(join(cwd, file.path), 'different')
    unlinkSync(join(cwd, file.path))
    expect(snapshot.end).toBe(preview.end)
    await expect(snapshot.read(8192)).rejects.toThrow(/UTF-8/)
    for (const offset of [-1, 1.5, Number.NaN, file.size]) await expect(snapshot.read(offset)).rejects.toThrow(/offset/)
    await expect(snapshot.read(snapshot.end, AbortSignal.abort())).rejects.toThrow()
    const parts = snapshot.blocks.map(b => b.text)
    for (let offset = snapshot.end; offset < file.size;) {
      const range = await snapshot.read(offset)
      expect(range.end - offset).toBeGreaterThan(0)
      expect(range.end - offset).toBeLessThanOrEqual(8192)
      expect(Buffer.byteLength(range.text)).toBe(range.end - offset)
      parts.push(range.text)
      offset = range.end
    }
    expect(parts.join('') === text).toBe(true)
    expect((await snapshot.read(0)).text).toBe(first)
  }
  finally { await snapshot.close() }
  await snapshot.close()
  await expect(snapshot.read(snapshot.end)).rejects.toThrow(/progressive/)
})

test('empty, exact-range and one-byte-over files retain the right exclusive byte end', async () => {
  for (const size of [0, 8192, 8193]) {
    const file = await inspect(`edge-${size}`, 'a'.repeat(size))
    const snapshot = await snapshotDocument(cwd, file, 'preview', signal)
    expect(snapshot.end).toBe(Math.min(8192, size))
    expect(snapshot.blocks.map(b => b.text).join('')).toBe('a'.repeat(snapshot.end))
    await snapshot.close()
  }
})

test('invalid UTF-8 and NUL beyond the first block disqualify the whole file, even for preview', async () => {
  for (const [i, tail] of [[0], [0xe2, 0x82], [0xff], [0xc0, 0x80], [0xed, 0xa0, 0x80]].entries()) {
    const file = await inspect(`binary-${i}.txt`, Buffer.concat([Buffer.alloc(125_001, 97), Buffer.from(tail)]))
    expect(file.kind).toBe('binary')
    await expect(snapshotDocument(cwd, file, 'preview', signal)).rejects.toThrow(/UTF-8/)
  }
})

test('refuse replaced files, same-size edits outside preview and changes racing preparation', async () => {
  const name = join(cwd, 'edit')
  const text = 'a'.repeat(250_000)
  const file = await inspect('edit', text)
  writeFileSync(name, text.slice(1) + 'b')
  await expect(snapshotDocument(cwd, file, 'preview', signal)).rejects.toThrow(/changed/)
  const again = await inspect('edit', text)
  writeFileSync(`${name}-replacement`, text)
  renameSync(`${name}-replacement`, name)
  await expect(snapshotDocument(cwd, again, 'full', signal)).rejects.toThrow(/changed/)
  const [fresh] = await inspectDocuments(cwd, ['edit'], 0, signal)
  const pending = snapshotDocument(cwd, fresh!, 'progressive', signal)
  writeFileSync(name, 'shortened')
  await expect(pending).rejects.toThrow(/changed/)
})

test('cancelling inspection or preparation cannot yield a snapshot, and a later send is independent', async () => {
  const file = await inspect('stop', 'text'.repeat(125_000))
  const controller = new AbortController()
  const inspection = inspectDocuments(cwd, [file.path], 5, controller.signal)
  const pending = snapshotDocument(cwd, file, 'progressive', controller.signal)
  controller.abort()
  // Not `rejects` one by one: either may stop first, and Bun fails a test for a rejection nobody
  // listens to yet.
  expect((await Promise.allSettled([inspection, pending])).map(r => r.status)).toEqual(['rejected', 'rejected'])
  const retry = await snapshotDocument(cwd, file, 'progressive', signal)
  try {
    expect((await retry.read(retry.end)).text).toBe('text'.repeat(2048))
  }
  finally { await retry.close() }
})

test('reject directories, links, special files and missing paths without disclosing filesystem inputs', async () => {
  await expect(inspectDocuments(cwd, [cwd], 0, signal)).rejects.toThrow(/regular/)
  const missing = await inspectDocuments(cwd, ['private-name'], 0, signal).catch(e => e)
  expect(missing).toBeInstanceOf(Error)
  expect(missing.message).not.toContain('private-name')
  if (process.platform !== 'win32') {
    writeFileSync(join(root, 'target'), 'secret')
    symlinkSync(join(root, 'target'), join(cwd, 'link.txt'))
    for (const path of ['link.txt', '/dev/null']) await expect(inspectDocuments(cwd, [path], 5, signal)).rejects.toThrow(/regular/)
  }
})
