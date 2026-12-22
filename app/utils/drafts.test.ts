import { describe, expect, test } from 'bun:test'
import { KEEP_PER_PROJECT, delivered, draftFor, keptIn, readDrafts, secret, tidy, worthKeeping } from './drafts'
import type { SavedDraft } from './drafts'
import { parseEntries } from './omp/schema'

const draft = (id: string, extra: Partial<SavedDraft> = {}): SavedDraft => ({ id, at: 1000, workspaceId: 'w', text: 'some words here', files: [], pastes: [], images: [], ...extra })
const DAY = 24 * 60 * 60_000

describe('saved drafts', () => {
  test('one unreadable file loses only itself', () => {
    const good = draft('a', { pastes: [[2, { text: 'x', wrapped: true }]] })
    expect(readDrafts([JSON.stringify(good), '{"text":', '{"id":"b"}'])).toEqual([good])
  })

  test('a session finds its own draft: by reopened tab, tab, file, then id after a move', () => {
    const all = [draft('tab', { tab: 't1' }), draft('file', { tab: 'gone', file: '/s/a.jsonl', sessionId: 's1' }), draft('kept', { tab: 't1', kept: true })]
    expect(draftFor(all, { hint: 'kept', tab: 'new' })?.id).toBe('kept')
    expect(draftFor(all, { tab: 't1' })?.id).toBe('tab')
    expect(draftFor(all, { tab: 'x', file: '/s/a.jsonl' })?.id).toBe('file')
    expect(draftFor(all, { tab: 'x', file: '/moved/a.jsonl', sessionId: 's1' })?.id).toBe('file')
    // Another tab of the same project gets nobody else's text.
    expect(draftFor(all, { tab: 'x', file: '/s/b.jsonl', sessionId: 's2' })).toBeUndefined()
    expect(draftFor([draft('n')], { tab: 'x' })).toBeUndefined()
  })

  test('↑ offers what was cleared or closed in this project, newest first', () => {
    const all = [draft('old', { kept: true }), draft('new', { kept: true, at: 2000, text: 'other words here' }), draft('again', { kept: true, at: 500 }), draft('open'), draft('other', { kept: true, workspaceId: 'v' })]
    expect(keptIn(all, 'w').map(d => d.id)).toEqual(['new', 'old'])
  })

  test('a send counts as delivered only by its own copy in the conversation', () => {
    const at = Date.parse('2026-12-22T10:00:00.000Z')
    const user = (id: string, timestamp: string, content: unknown) => ({ type: 'message', id, parentId: null, timestamp, message: { role: 'user', content } })
    const before = parseEntries([user('1', '2026-12-22T09:00:00.000Z', 'Go on')])
    const after = parseEntries([user('2', '2026-12-22T10:00:01.000Z', [{ type: 'text', text: 'Go on' }])])
    expect(delivered(before, { message: 'Go on', at })).toBe(false)
    expect(delivered(after, { message: 'Go on', at })).toBe(true)
    expect(delivered(after, { message: 'Go', at })).toBe(false)
  })

  test('a secret is never kept, nor a word or two', () => {
    expect(secret(' /secrets add KEY=abc')).toBe(true)
    expect(secret('what are /secrets?')).toBe(false)
    expect(worthKeeping(draft('a', { text: '/secrets add KEY=abcdefgh' }))).toBe(false)
    expect(worthKeeping(draft('a', { text: 'hi' }))).toBe(false)
    expect(worthKeeping(draft('a', { text: '', files: ['/a'] }))).toBe(true)
  })

  test('startup keeps open tabs\' drafts whatever their age, and limits the rest', () => {
    const now = 100 * DAY
    const many = Array.from({ length: KEEP_PER_PROJECT + 2 }, (_, i) => draft(`k${i}`, { kept: true, at: now - i }))
    const { keep, drop } = tidy([draft('open', { tab: 't', at: 0 }), draft('stale', { kept: true, at: now - 31 * DAY, workspaceId: 'v' }), draft('lost', { tab: 'gone', at: now, workspaceId: 'v' }), draft('session', { tab: 'gone', file: '/s', at: now, workspaceId: 'v' }), ...many], new Set(['t']), now)
    expect(drop.map(d => d.id).sort()).toEqual(['k20', 'k21', 'stale'])
    expect(keep.find(d => d.id === 'open')?.kept).toBeUndefined()
    expect(keep.find(d => d.id === 'lost')?.kept).toBe(true)
    // A closed session's draft waits for its session, not for ↑.
    expect(keep.find(d => d.id === 'session')?.kept).toBeUndefined()
  })
})
