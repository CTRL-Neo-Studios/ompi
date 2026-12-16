// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import { browserActivity, changedFiles, reviewFiles, reviewSteps, searchEntries } from './insights'
import { parseEntries } from './schema'
import { activePath, buildItems, buildTree, groupItems } from './transcript'

let n = 0
const msg = (role: string, content: unknown, extra: object = {}) => ({
  type: 'message',
  id: `e${++n}`,
  parentId: n > 1 ? `e${n - 1}` : null,
  timestamp: 't',
  message: { role, content, model: 'm', provider: 'p', ...extra },
})
const call = (id: string, name: string, args: object) => msg('assistant', [{ type: 'toolCall', id, name, arguments: args }])
const result = (id: string, toolName: string, details: object, extra: object = {}) =>
  msg('toolResult', [{ type: 'text', text: 'ok' }], { toolCallId: id, toolName, details, isError: false, ...extra })

describe('changedFiles', () => {
  test('aggregates edits, writes, moves and deletes along the path', () => {
    n = 0
    const entries = parseEntries([
      msg('user', 'go'),
      call('c1', 'edit', { input: '…' }),
      result('c1', 'edit', { path: '/w/a.ts', op: 'update', diff: ' 1|x\n-2|old\n+2|new\n+3|more' }),
      call('c2', 'write', { path: 'b.md', content: 'one\ntwo' }),
      result('c2', 'write', { resolvedPath: '/w/b.md' }),
      call('c3', 'edit', { input: '…' }),
      result('c3', 'edit', { path: '/w/b.md', op: 'update', diff: '+3|three' }),
      // Plan files and processes go through `write` too; they are not file changes.
      call('c4', 'write', { path: 'local://PLAN.md', content: 'x' }),
      result('c4', 'write', { resolvedPath: '/agent/sessions/p/s/local/PLAN.md' }),
      call('c5', 'write', { path: 'proc://dev' }),
      result('c5', 'write', { proc: {}, touchesNoFiles: true }),
      // So do edits of them: an artifact or the plan, named by the edit's input header.
      call('c9', 'edit', { input: '[local://artifacts/page.html#AB12]\nPUT 1.=1:\n+x' }),
      result('c9', 'edit', { path: '/agent/sessions/p/s/local/artifacts/page.html', op: 'update', diff: '+1|x' }),
      call('c6', 'edit', { input: '…' }),
      result('c6', 'edit', { diff: '', perFileResults: [
        { path: '/w/new/c.ts', move: '/w/new/c.ts', sourcePath: '/w/c.ts', op: 'update', diff: '' },
        { path: '/w/gone.ts', op: 'delete', diff: '' },
      ] }),
      call('c7', 'edit', { input: '…' }),
      result('c7', 'edit', { diff: '', errorKind: 'out_of_range' }),
      call('c8', 'edit', { input: '…' }),
      result('c8', 'edit', { path: '/w/a.ts', op: 'update', diff: '-9|z' }, { isError: true }),
    ])
    const files = changedFiles(entries)
    expect(files.map(f => [f.path, f.kind, f.adds, f.dels, f.changes])).toEqual([
      ['/w/gone.ts', 'deleted', 0, 0, 1],
      ['/w/new/c.ts', 'moved', 0, 0, 1],
      ['/w/b.md', 'created', 3, 0, 2],
      ['/w/a.ts', 'modified', 2, 1, 1],
    ])
    expect(files[1]!.from).toBe('/w/c.ts')
    expect(files.at(-1)!.entryId).toBe('e2')
  })

  test('a file created then deleted is no change', () => {
    n = 0
    const entries = parseEntries([
      call('c1', 'write', { path: 't.txt', content: 'x' }),
      result('c1', 'write', { resolvedPath: '/w/t.txt' }),
      call('c2', 'edit', { input: '…' }),
      result('c2', 'edit', { path: '/w/t.txt', op: 'delete', diff: '' }),
    ])
    expect(changedFiles(entries)).toEqual([])
  })
})

test('turn review keeps the saved patches across events but never includes another turn', () => {
  n = 0
  const entries = parseEntries([
    msg('user', 'first'),
    call('old', 'write', { path: 'old.ts', content: 'older' }),
    result('old', 'write', { resolvedPath: '/w/old.ts' }),
    msg('user', 'second'),
    call('new', 'write', { path: 'a.ts', content: 'one\ntwo\n' }),
    result('new', 'write', { resolvedPath: '/w/a.ts' }),
    msg('assistant', [{ type: 'text', text: 'Next step' }]),
    call('move', 'edit', {}),
    result('move', 'edit', { sourcePath: '/w/a.ts', move: '/w/b.ts', diff: '-1|one\n+1|new' }),
    call('fail', 'edit', {}),
    result('fail', 'edit', { path: '/w/failed.ts', diff: '+1|ignored' }, { isError: true }),
    msg('assistant', [{ type: 'text', text: 'Done' }]),
  ])
  const items = buildItems(buildTree(entries), entries.at(-1)!.id)
  items.splice(4, 0, { kind: 'event', entryId: 'event', icon: 'i', text: 'Compacted' })
  const reviews = groupItems(items).flatMap((group) => {
    const steps = reviewSteps(items, group)
    return steps ? [reviewFiles(steps)] : []
  })
  expect(reviews.map(files => files.map(f => f.path))).toEqual([['/w/old.ts'], ['/w/b.ts']])
  expect(reviews[1]![0]).toMatchObject({ adds: 3, dels: 1, edits: [{ content: 'one\ntwo\n' }, { diff: '-1|one\n+1|new' }] })
})

describe('browserActivity', () => {
  test('collects opened URLs and the newest screenshot of each tab', () => {
    n = 0
    const cells = (...details: string[]) => ({ cells: [{ statusEvents: details.map(detail => ({ op: 'browser', detail })) }] })
    const img = (data: string) => ({ type: 'image', data, mimeType: 'image/png' })
    const entries = parseEntries([
      call('c1', 'eval', { code: 'browser.open(…)' }),
      result('c1', 'eval', cells('open page https://example.com/')),
      call('c2', 'eval', { code: '…' }),
      msg('toolResult', [{ type: 'text', text: 'Screenshot' }, img('AAA')], {
        toolCallId: 'c2', toolName: 'eval', isError: false, details: cells('page.screenshot({})', 'open page https://example.com/'),
      }),
      call('c3', 'eval', { code: '1+1' }),
      msg('toolResult', [img('PLOT')], { toolCallId: 'c3', toolName: 'eval', isError: false, details: { cells: [{ statusEvents: [] }] } }),
      // Two tabs in one cell: the images come in the order of their screenshot events.
      call('c4', 'eval', { code: '…' }),
      msg('toolResult', [img('TWO'), img('ONE')], {
        toolCallId: 'c4', toolName: 'eval', isError: false, details: cells('open one https://a.test/', 'two.screenshot({"fullPage":true})', 'one.goto("x").screenshot()'),
      }),
      call('c5', 'browser', { action: 'call', name: 'side' }),
      msg('toolResult', [img('SIDE')], { toolCallId: 'c5', toolName: 'browser', isError: false, details: { action: 'call', name: 'side' } }),
    ])
    const a = browserActivity(entries)
    expect(a.urls).toEqual(['https://example.com/', 'https://a.test/'])
    expect(Object.fromEntries(Object.entries(a.shots).map(([k, s]) => [k, s.image.data]))).toEqual({ page: 'AAA', two: 'TWO', one: 'ONE', side: 'SIDE' })
    expect(a.shots.page?.entryId).toBe('e3')
    expect(a.results).toBe(4)
  })
})

describe('searchEntries', () => {
  test('finds messages of the conversation shown and labelled entries, not the branch left', () => {
    n = 0
    const entries = parseEntries([
      msg('user', 'How do hash maps work?'),
      msg('assistant', [{ type: 'text', text: 'A HASH map buckets keys.' }]),
      { ...msg('user', 'Something else about hashes'), parentId: 'e1' },
      { ...msg('user', 'Go on'), parentId: 'e2' },
    ])
    const path = activePath(buildTree(entries), 'e4')
    expect(searchEntries(path, new Map(), 'hash').map(h => [h.entryId, h.role])).toEqual([['e1', 'user'], ['e2', 'assistant']])
    expect(searchEntries(path, new Map([['e4', 'detour']]), 'DETOUR')).toEqual([{ entryId: 'e4', role: 'user', snippet: 'Label: detour' }])
    expect(searchEntries(path, new Map(), '  ')).toEqual([])
  })
})

test('a command\'s changed files count, even when it failed', () => {
  n = 0
  const entries = parseEntries([
    msg('user', 'go'),
    call('c1', 'bash', { command: 'gen' }),
    result('c1', 'bash', { exitCode: 2, changes: [{ path: '/w/gen.ts', op: 'create', diff: '+1|a\n+2|b' }] }, { isError: true }),
    call('c2', 'bash', { command: 'ls' }),
    result('c2', 'bash', { wallTimeMs: 3 }),
  ])
  expect(changedFiles(entries).map(f => [f.path, f.kind, f.adds])).toEqual([['/w/gen.ts', 'created', 2]])
})
