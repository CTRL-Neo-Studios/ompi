// bun test app/utils
import { expect, test } from 'bun:test'
import type { SessionMeta } from './omp/types'
import { mergeSessions, nestSessions, shortAgo } from './sessions'

const meta = (file: string, modifiedMs: number, parentSession: string | null = null, title: string | null = null): SessionMeta =>
  ({ file, id: file, cwd: '/p', title, created: '', modifiedMs, parentSession })

test('watcher reports replace, add and remove sessions, newest first', () => {
  const list = [meta('a', 3), meta('b', 2), meta('c', 1)]
  const out = mergeSessions(list, { upserted: [meta('c', 9, null, 'Renamed in the TUI'), meta('d', 5)], removed: ['b', 'x'] })
  expect(out.map(s => s.file)).toEqual(['c', 'd', 'a'])
  expect(out[0]!.title).toBe('Renamed in the TUI')
})

test('forks nest under their parent; an active fork lifts its parent', () => {
  const tree = nestSessions([meta('a', 5), meta('b', 4), meta('a1', 2, 'a'), meta('b1', 9, 'b'), meta('b1x', 7, 'b1'), meta('orphan', 6, 'gone')])
  expect(tree.map(n => n.meta.file)).toEqual(['b', 'orphan', 'a'])
  expect(tree[0]!.latestMs).toBe(9)
  expect(tree[0]!.children[0]!.children.map(n => n.meta.file)).toEqual(['b1x'])
  expect(tree[2]!.children.map(n => n.meta.file)).toEqual(['a1'])
})

test('a continuation names its parent by session id, a fork by file', () => {
  const parent = { ...meta('/s/a.jsonl', 1), id: 'id-a' }
  const tree = nestSessions([parent, meta('/s/b.jsonl', 3, 'id-a'), meta('/s/c.jsonl', 2, '/s/a.jsonl')])
  expect(tree.map(n => n.meta.file)).toEqual(['/s/a.jsonl'])
  expect(tree[0]!.children.map(n => n.meta.file)).toEqual(['/s/b.jsonl', '/s/c.jsonl'])
})

test('a parent cycle does not hide sessions', () => {
  const tree = nestSessions([meta('a', 1, 'b'), meta('b', 2, 'a')])
  const all = (ns: ReturnType<typeof nestSessions>): string[] => ns.flatMap(n => [n.meta.file, ...all(n.children)])
  expect(all(tree).sort()).toEqual(['a', 'b'])
})

test('shortAgo rounds down to the largest whole unit', () => {
  const now = Date.UTC(2026, 11, 5, 12)
  const ago = (min: number) => shortAgo(now - min * 60_000, now)
  expect([ago(0.5), ago(5), ago(59), ago(60), ago(23 * 60 + 59), ago(24 * 60), ago(6 * 1440), ago(7 * 1440), ago(400 * 1440)])
    .toEqual(['now', '5m', '59m', '1h', '23h', '1d', '6d', '1w', '1y'])
})
