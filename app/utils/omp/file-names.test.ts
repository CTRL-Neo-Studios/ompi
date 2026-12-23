import { describe, expect, test } from 'bun:test'
import { candidates, commitName, fileName, resolveFile, touchedFiles } from './file-names'
import type { Item } from './transcript'

test('names with their lines, and what is none', () => {
  expect(fileName('src/a.ts')).toEqual({ path: 'src/a.ts' })
  expect(fileName('a.ts:42')).toEqual({ path: 'a.ts', from: 42 })
  expect(fileName('a.ts:42-60')).toEqual({ path: 'a.ts', from: 42, to: 60 })
  expect(fileName('a.ts:42:7')).toEqual({ path: 'a.ts', from: 42 })
  expect(fileName('src/a.ts#L4-L9')).toEqual({ path: 'src/a.ts', from: 4, to: 9 })
  expect(fileName('WebStorm Projects/[...slug].vue')).toEqual({ path: 'WebStorm Projects/[...slug].vue' })
  expect(fileName('C:\\code\\a.ts:3')).toEqual({ path: 'C:\\code\\a.ts', from: 3 })
  for (const no of ['npm', 'v1.5', 'src/', '**/*.ts', 'https://x.dev/a.ts', 'local://plan.md', '3.14', '']) expect(fileName(no)).toBeUndefined()
  expect(commitName('fb2a07e')).toBe('fb2a07e')
  for (const no of ['1234567', 'deadbee', 'fb2a0', 'FB2A07E', 'fb2a07g']) expect(commitName(no)).toBeUndefined()
})

describe('the file a name means', () => {
  const roots = ['/p/app', '/p/library']
  const link = (name: string, files: string[], touched: string[] = [], at = roots) => resolveFile(name, at, touched, p => files.includes(p))

  test('as written, from the session\'s folder first', () => {
    expect(link('src/a.ts', ['/p/app/src/a.ts'])).toBe('/p/app/src/a.ts')
    expect(link('./src/a.ts', ['/p/app/src/a.ts'])).toBe('/p/app/src/a.ts')
    expect(link('src/a.ts', ['/p/app/src/a.ts', '/p/library/src/a.ts'])).toBe('/p/app/src/a.ts')
    expect(link('src/a.ts', ['/p/library/src/a.ts'])).toBe('/p/library/src/a.ts')
    expect(link('library/src/a.ts', ['/p/library/src/a.ts'])).toBe('/p/library/src/a.ts')
    expect(link('/p/library/a.ts', ['/p/library/a.ts'])).toBe('/p/library/a.ts')
  })
  test('a short name: the one touched file it ends', () => {
    expect(link('a.ts', ['/p/app/src/a.ts'], ['/p/app/src/a.ts'])).toBe('/p/app/src/a.ts')
    expect(link('omp/a.ts', ['/p/app/src/omp/a.ts'], ['/p/app/src/omp/a.ts', '/p/app/src/a.ts'])).toBe('/p/app/src/omp/a.ts')
    // Not a name that only ends alike.
    expect(link('a.ts', ['/p/app/src/ba.ts'], ['/p/app/src/ba.ts'])).toBeUndefined()
  })
  test('several, or none: no link', () => {
    const two = ['/p/app/x/index.ts', '/p/app/y/index.ts']
    expect(link('index.ts', two, two)).toBeUndefined()
    // One at the top and another touched deeper.
    expect(link('package.json', ['/p/app/package.json', '/p/app/docs/package.json'], ['/p/app/docs/package.json'])).toBeUndefined()
    // The one meant may be the one that is gone.
    expect(link('index.ts', [two[0]!], two)).toBeUndefined()
    expect(link('a.ts', [], ['/p/app/src/a.ts'])).toBeUndefined()
    expect(link('gone.ts', [])).toBeUndefined()
  })
  test('nothing outside the project but what omp touched', () => {
    const ssh = '/Users/me/.ssh/config.txt'
    expect(link(ssh, [ssh])).toBeUndefined()
    expect(candidates(ssh, roots, [])).toEqual([])
    expect(link(ssh, [ssh], [ssh])).toBe(ssh)
    for (const up of ['../secret.txt', 'src/../../secret.txt', '/p/app/../secret.txt']) expect(candidates(up, roots, [])).toEqual([])
  })
  test('Windows paths', () => {
    const at = ['C:\\code\\app']
    expect(link('src/a.ts', ['C:\\code\\app\\src/a.ts'], [], at)).toBe('C:\\code\\app\\src/a.ts')
    expect(link('a.ts', ['C:\\code\\app\\src\\a.ts'], ['C:\\code\\app\\src\\a.ts'], at)).toBe('C:\\code\\app\\src\\a.ts')
    expect(link('c:/code/app/a.ts', ['c:/code/app/a.ts'], [], at)).toBe('c:/code/app/a.ts')
  })
})

test('what omp touched, from its calls and their results', () => {
  const item = (...calls: [string, Record<string, unknown>, Record<string, unknown>?][]) => ({
    kind: 'assistant', entryId: 'a',
    parts: calls.map(([name, args, details]) => ({ kind: 'tool', call: { id: 'c', name, args, status: 'done', result: { content: [], details } } })),
  }) as unknown as Item
  const items = [
    item(['read', { path: 'src/a.ts:1-50' }], ['read', { path: 'local://plan.md' }], ['grep', { path: 'src' }]),
    item(['edit', { input: '[src/b.ts#ABCD]\n' }, { perFileResults: [{ path: '/p/app/src/b.ts' }, { path: '/p/library/c.ts' }] }], ['bash', { command: 'x' }, { changes: [{ path: '/p/app/d.ts' }] }]),
  ]
  const files = touchedFiles(items, '/p/app')
  expect(files).toEqual(['/p/app/src/a.ts', '/p/app/src/b.ts', '/p/library/c.ts', '/p/app/d.ts'])
  expect(touchedFiles(items, '/p/app', files)).toBe(files)
})
