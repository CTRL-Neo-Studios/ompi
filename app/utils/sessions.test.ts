// bun test app/utils
import { expect, test } from 'bun:test'
import type { SessionMeta } from './omp/types'
import { ACTIVITY_DAYS, activityByDay, distinctSessions, mergeSessions, nestSessions, projectFacts, shortAgo, tildePath } from './sessions'

const meta = (file: string, lastActivityMs: number, parentSession: string | null = null, title: string | null = null, extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({ file, id: file, cwd: '/p', title, created: '', modifiedMs: lastActivityMs, lastActivityMs, lastPrompt: null, parentSession, continuationOf: null, ...extra })

test('watcher reports replace, add and remove sessions, most recently active first', () => {
  const list = [meta('a', 3), meta('b', 2), meta('c', 1)]
  const out = mergeSessions(list, { upserted: [meta('c', 9, null, 'Renamed in the TUI'), meta('d', 5)], removed: ['b', 'x'] })
  expect(out.map(s => s.file)).toEqual(['c', 'd', 'a'])
  expect(out[0]!.title).toBe('Renamed in the TUI')
})

test('opening a session touches its file but does not move it', () => {
  const touched = { ...meta('a', 1), modifiedMs: 99 }
  expect(mergeSessions([meta('b', 5)], { upserted: [touched], removed: [] }).map(s => s.file)).toEqual(['b', 'a'])
})

test('forks nest under their parent; an active fork lifts its parent', () => {
  const tree = nestSessions([meta('/s/a', 5), meta('/s/b', 4), meta('/s/a1', 2, '/s/a'), meta('/s/b1', 9, '/s/b'), meta('/s/b1x', 7, '/s/b1'), meta('/s/orphan', 6, '/s/gone')])
  expect(tree.map(n => n.meta.file)).toEqual(['/s/b', '/s/orphan', '/s/a'])
  expect(tree[0]!.latestMs).toBe(9)
  expect(tree[0]!.children[0]!.children.map(n => n.meta.file)).toEqual(['/s/b1x'])
  expect(tree[2]!.children.map(n => n.meta.file)).toEqual(['/s/a1'])
})

test('copies of one conversation fold into one row showing the newest; forks of any copy stay children', () => {
  const original = meta('/s/a.jsonl', 5, null, 'Plan the API', { id: 'id-a', created: '2026-12-01' })
  // A chain: b copies a, c copies b. c has the newest turn.
  const b = meta('/s/b.jsonl', 5, 'id-a', 'Plan the API', { id: 'id-b', created: '2026-12-02', continuationOf: 'id-a' })
  const c = meta('/s/c.jsonl', 8, 'id-b', 'Plan the API', { id: 'id-c', created: '2026-12-03' })
  const fork = meta('/s/f.jsonl', 3, '/s/b.jsonl', 'Plan the API', { lastPrompt: 'Try GraphQL instead' })
  const tree = nestSessions([original, b, c, fork, meta('/s/other.jsonl', 1)])
  expect(tree.map(n => n.meta.file)).toEqual(['/s/c.jsonl', '/s/other.jsonl'])
  expect(tree[0]!.copies.map(s => s.file)).toEqual(['/s/b.jsonl', '/s/a.jsonl'])
  expect(tree[0]!.children.map(n => [n.meta.file, n.label])).toEqual([['/s/f.jsonl', 'Try GraphQL instead']])
})

test('copies with the same history show the newest file, which omp resumes', () => {
  const a = meta('/s/a.jsonl', 5, null, 'T', { id: 'id-a', created: '2026-12-01' })
  const b = meta('/s/b.jsonl', 5, 'id-a', 'T', { id: 'id-b', created: '2026-12-02' })
  expect(nestSessions([a, b])[0]!.meta.file).toBe('/s/b.jsonl')
})

test('flat lists show each conversation once, forks included', () => {
  const a = meta('/s/a.jsonl', 5, null, 'T', { id: 'id-a' })
  const b = meta('/s/b.jsonl', 6, 'id-a', 'T', { id: 'id-b' })
  const f = meta('/s/f.jsonl', 9, '/s/a.jsonl', 'F')
  expect(distinctSessions([a, b, f]).map(n => n.meta.file)).toEqual(['/s/f.jsonl', '/s/b.jsonl'])
})

test('a fork with its own title keeps it', () => {
  const tree = nestSessions([meta('/s/a', 5, null, 'Parent'), meta('/s/f', 3, '/s/a', 'Own name', { lastPrompt: 'later ask' })])
  expect(tree[0]!.children[0]!.label).toBe('Own name')
})

test('a parent cycle does not hide sessions', () => {
  const tree = nestSessions([meta('/s/a', 1, '/s/b'), meta('/s/b', 2, '/s/a')])
  const all = (ns: ReturnType<typeof nestSessions>): string[] => ns.flatMap(n => [n.meta.file, ...all(n.children)])
  expect(all(tree).sort()).toEqual(['/s/a', '/s/b'])
  const copies = nestSessions([meta('/s/a', 1, 'b', null, { id: 'a' }), meta('/s/b', 2, 'a', null, { id: 'b' })])
  expect(copies.flatMap(n => [n.meta.file, ...n.copies.map(c => c.file)]).sort()).toEqual(['/s/a', '/s/b'])
})

test('shortAgo rounds down to the largest whole unit', () => {
  const now = Date.UTC(2026, 11, 5, 12)
  const ago = (min: number) => shortAgo(now - min * 60_000, now)
  expect([ago(0.5), ago(5), ago(59), ago(60), ago(23 * 60 + 59), ago(24 * 60), ago(6 * 1440), ago(7 * 1440), ago(400 * 1440)])
    .toEqual(['now', '5m', '59m', '1h', '23h', '1d', '6d', '1w', '1y'])
})

test('tildePath shortens only the home folder itself and what is inside it', () => {
  const agent = '/Users/ada/.omp/agent'
  expect(['/Users/ada/code/x', '/Users/ada', '/Users/adam/x', '/tmp/x'].map(p => tildePath(p, agent))).toEqual(['~/code/x', '~', '/Users/adam/x', '/tmp/x'])
  expect(tildePath('/Users/ada/x', undefined)).toBe('/Users/ada/x')
})

test('activity counts a session on the day it was made and the day it was last active, once each', () => {
  const now = new Date(2026, 11, 6, 15).getTime()
  const at = (daysAgo: number, hour = 10) => new Date(2026, 11, 6 - daysAgo, hour).getTime()
  const iso = (ms: number) => new Date(ms).toISOString()
  const days = activityByDay([
    meta('/s/a', at(0), null, null, { created: iso(at(3)) }),
    // Made and last active the same day: one.
    meta('/s/b', at(0, 14), null, null, { created: iso(at(0, 9)) }),
    // A copy of `a`: the same conversation, not counted.
    meta('/s/c', at(0), null, null, { created: iso(at(0)), continuationOf: 'a' }),
    // Older than the strip, and a date omp couldn't read.
    meta('/s/d', at(200), null, null, { created: iso(at(200)) }),
    meta('/s/e', at(1), null, null, { created: 'garbage' }),
  ], now)
  expect(days).toHaveLength(ACTIVITY_DAYS)
  expect(days.slice(-4)).toEqual([1, 0, 1, 2])
  expect(days.reduce((a, b) => a + b, 0)).toBe(4)
})

test('project facts group by folder and fold copies', () => {
  const now = Date.UTC(2026, 11, 6, 12)
  const facts = projectFacts([
    meta('/s/a', now - 1000, null, null, { cwd: '/p/one', created: new Date(now).toISOString() }),
    meta('/s/b', now - 5000, null, null, { cwd: '/p/one', created: new Date(now).toISOString(), continuationOf: 'a' }),
    meta('/s/c', now - 9000, null, null, { cwd: '/p/two', created: new Date(now).toISOString() }),
  ], now)
  expect(facts.get('/p/one')).toMatchObject({ sessions: 1, lastActivityMs: now - 1000 })
  expect(facts.get('/p/two')?.sessions).toBe(1)
  expect(facts.get('/p/three')).toBeUndefined()
})
