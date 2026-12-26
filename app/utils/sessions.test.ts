// bun test app/utils
import { expect, test } from 'bun:test'
import type { SessionMeta } from './omp/types'
import { ACTIVITY_DAYS, activityByDay, conversationOf, conversations, mergeSessions, projectFacts, shortAgo, sidebarPage } from './sessions'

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

test('a conversation that went back sixteen times is one row, opening its newest file', () => {
  // The user's NeoGameLib chain (plans/W29 §2.1): each file a fork of the one before, with no
  // `forkTrigger`, written by an omp that didn't record it.
  const chain = Array.from({ length: 17 }, (_, i) => meta(`C:\\s\\f${i}.jsonl`, i, i ? `C:\\s\\f${i - 1}.jsonl` : null, 'NeoGameLib'))
  const rows = conversations([...chain, meta('C:\\s\\other.jsonl', 5, null, 'Other')])
  expect(rows.map(n => n.meta.file)).toEqual(['C:\\s\\f16.jsonl', 'C:\\s\\other.jsonl'])
  expect(rows[0]!.versions).toHaveLength(16)
  expect(rows[0]!.copies).toEqual([])
})

test('a pinned conversation lists first, pinned by any of its files', () => {
  const rows = conversations([meta('new', 9), meta('old', 1, null, 'Old'), meta('older', 0, null, 'Older'), meta('b', 2, 'older', null, { pinned: true })])
  expect(rows.map(n => [n.meta.file, n.pinned])).toEqual([['b', true], ['new', false], ['old', false]])
})

test('a short sidebar page keeps selected and waiting conversations without duplicating copies or displacing pins', () => {
  const threads = conversations([
    meta('pin', 1, null, 'Pinned', { pinned: true }), meta('recent', 9), meta('other', 8),
    meta('a', 2), meta('copy', 5, 'a', null, { continuationOf: 'a' }),
    meta('/b.jsonl', 3), meta('/edit.jsonl', 4, '/b.jsonl'),
  ])
  const keep = new Set(['recent', 'a', 'copy', '/b.jsonl'])
  expect(sidebarPage(threads, 2, keep).map(n => n.meta.file)).toEqual(['pin', 'recent', 'copy', '/edit.jsonl'])
  expect(sidebarPage(threads, 2).map(n => n.meta.file)).toEqual(['pin', 'recent'])
  expect(sidebarPage(threads, 4, keep).map(n => n.meta.file)).toEqual(['pin', 'recent', 'other', 'copy', '/edit.jsonl'])
})

test('a fork names its origin however the path is spelled', () => {
  const rows = conversations([meta('C:\\s\\a.jsonl', 1), meta('C:\\s\\b.jsonl', 2, 'c:/s/a.jsonl')])
  expect(rows.map(n => [n.meta.file, n.versions.map(v => v.file)])).toEqual([['C:\\s\\b.jsonl', ['C:\\s\\a.jsonl']]])
})

test('a fork made on purpose is a conversation of its own, forked from the other', () => {
  const a = meta('/s/a.jsonl', 5, null, 'Plan the API')
  const retry = meta('/s/r.jsonl', 6, '/s/a.jsonl', 'Plan the API', { forkTrigger: 'retry' })
  const fork = meta('/s/f.jsonl', 3, '/s/a.jsonl', 'Plan the API', { forkTrigger: 'fork', lastPrompt: 'Try GraphQL instead' })
  const rows = conversations([a, retry, fork])
  expect(rows.map(n => [n.meta.file, n.label])).toEqual([['/s/r.jsonl', 'Plan the API'], ['/s/f.jsonl', 'Try GraphQL instead']])
  expect(rows[1]!.forkedFrom).toBe(rows[0])
})

test('duplicate sessions stay separate by id even with identical titles and history', () => {
  const source = meta('/s/a.jsonl', 5, null, 'T', { id: 'original' })
  const copies = ['b', 'c'].map(id => meta(`/s/${id}.jsonl`, 5, source.id, 'Copy of T', { id, forkTrigger: 'fork' }))
  const rows = conversations([...copies, source])
  expect(rows.filter(n => n.forkedFrom?.meta === source).map(n => n.meta.id)).toEqual(['b', 'c'])
})

test('copies fold too, and stay told apart from versions', () => {
  const original = meta('/s/a.jsonl', 5, null, 'T', { id: 'id-a', created: '2026-12-01' })
  const copy = meta('/s/b.jsonl', 5, 'id-a', 'T', { id: 'id-b', created: '2026-12-02', continuationOf: 'id-a' })
  const back = meta('/s/c.jsonl', 8, '/s/b.jsonl', 'T', { id: 'id-c' })
  const [row] = conversations([original, copy, back])
  expect(row!.meta.file).toBe('/s/c.jsonl')
  expect(row!.copies.map(s => s.file)).toEqual(['/s/b.jsonl'])
  expect(row!.versions.map(s => s.file)).toEqual(['/s/a.jsonl'])
  expect(conversationOf([original, copy, back], '/s/a.jsonl')?.meta.file).toBe('/s/c.jsonl')
})

test('copies with the same history show the newest file, which omp resumes', () => {
  const a = meta('/s/a.jsonl', 5, null, 'T', { id: 'id-a', created: '2026-12-01' })
  const b = meta('/s/b.jsonl', 5, 'id-a', 'T', { id: 'id-b', created: '2026-12-02' })
  expect(conversations([a, b])[0]!.meta.file).toBe('/s/b.jsonl')
})

test('an origin that is gone, or a cycle, hides no session', () => {
  expect(conversations([meta('/s/orphan', 6, '/s/gone')]).map(n => n.meta.file)).toEqual(['/s/orphan'])
  const rows = conversations([meta('/s/a', 1, '/s/b'), meta('/s/b', 2, '/s/a')])
  expect(rows.flatMap(n => [n.meta.file, ...n.versions.map(v => v.file)]).sort()).toEqual(['/s/a', '/s/b'])
})

test('shortAgo rounds down to the largest whole unit', () => {
  const now = Date.UTC(2026, 11, 5, 12)
  const ago = (min: number) => shortAgo(now - min * 60_000, now)
  expect([ago(0.5), ago(5), ago(59), ago(60), ago(23 * 60 + 59), ago(24 * 60), ago(6 * 1440), ago(7 * 1440), ago(400 * 1440)])
    .toEqual(['now', '5m', '59m', '1h', '23h', '1d', '6d', '1w', '1y'])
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

test('project facts include member folders and fold copies', () => {
  const now = Date.UTC(2026, 11, 6, 12)
  const facts = projectFacts([
    meta('/s/a', now - 1000, null, null, { cwd: '/p/one', created: new Date(now).toISOString() }),
    meta('/s/b', now - 5000, null, null, { cwd: '/p/one', created: new Date(now).toISOString(), continuationOf: 'a' }),
    meta('/s/c', now - 9000, null, null, { cwd: '/p/two', created: new Date(now).toISOString() }),
  ], now)
  expect(facts).toMatchObject({ sessions: 2, lastActivityMs: now - 1000 })
  expect(projectFacts([], now)).toBeUndefined()
})
