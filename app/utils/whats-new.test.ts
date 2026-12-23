import { describe, expect, test } from 'bun:test'
import { newLine, whatsNew } from './whats-new'
import type { Item } from './omp/transcript'

const at = new Date(2026, 11, 22, 14, 32).getTime()
const user = (entryId: string) => ({ kind: 'user', entryId, text: 'go', images: [], files: [] }) as unknown as Item
const event = (entryId: string) => ({ kind: 'event', entryId, icon: '', text: 'compacted' }) as unknown as Item
type Call = [name: string, details: Record<string, unknown>]
const reply = (entryId: string, ...calls: Call[]) => ({
  kind: 'assistant', entryId,
  parts: calls.map(([name, details], i) => ({ kind: 'tool', call: { id: `${entryId}-${i}`, name, args: {}, status: 'done', result: { content: [], details } } })),
}) as unknown as Item
const edit = (path: string): Call => ['edit', { path, diff: '+1|x' }]
const run = (st: number): Call => ['bash', { trace: { v: 1, units: [{ nodes: [{ k: 'simple', argv: ['bun', 'test'], st }] }] } }]
const since = (items: Item[], after?: string, working = false, asked = false) => whatsNew(items, { after, at }, working, asked)

describe('where the new part starts', () => {
  test('above the reply to the message sent before leaving', () => {
    expect(since([user('u1'), reply('a1'), user('u2'), reply('a2')], 'u2')).toMatchObject({ entryId: 'a2', replies: 1 })
    // The message wasn't saved yet when the user left.
    expect(since([user('u1'), reply('a1')])).toMatchObject({ entryId: 'a1' })
  })
  test('above the whole reply when leaving in the middle of it', () => {
    expect(since([user('u1'), reply('a1'), reply('a2'), reply('a3')], 'a2')).toMatchObject({ group: 'a1', entryId: 'a1', replies: 1 })
  })
  test('above an event that came first', () => {
    expect(since([user('u1'), reply('a1'), event('e1'), user('u2'), reply('a2')], 'a1')).toMatchObject({ group: 'ev-e1', entryId: 'e1', replies: 1 })
  })
})

describe('nothing to say', () => {
  test('nothing came, or only a message', () => {
    expect(since([user('u1'), reply('a1')], 'a1')).toBeUndefined()
    expect(since([user('u1'), reply('a1'), user('u2')], 'a1')).toBeUndefined()
  })
  test('the reply is still under way, unless it asks', () => {
    const items = [user('u1'), reply('a1')]
    expect(since(items, 'u1', true)).toBeUndefined()
    expect(since(items, 'u1', true, true)).toMatchObject({ entryId: 'a1', replies: 0 })
    // An earlier one ended.
    expect(since([...items, user('u2'), reply('a2')], 'u1', true)).toMatchObject({ entryId: 'a1', replies: 1 })
  })
  test('what was read last was rewound', () => {
    expect(since([user('u1'), reply('a1')], 'gone')).toBeUndefined()
  })
})

test('the line adds up several replies, and leaves one to say it itself', () => {
  const items = [user('u1'), reply('a1', edit('/p/a.ts'), run(0)), user('u2'), reply('a2', edit('/p/b.ts'), edit('/p/a.ts'), run(1)), user('u3'), reply('a3')]
  expect(newLine(since(items, 'u1')!, at)).toMatch(/^New since .*32.* · 3 replies · 2 files changed · bun test failed$/)
  expect(newLine(since(items, 'u3')!, at)).not.toContain('·')
  // A check from before a later edit isn't where things stand.
  expect(newLine(since([user('u1'), reply('a1', run(0)), user('u2'), reply('a2', edit('/p/a.ts'))], 'u1')!, at)).toEndWith('2 replies · 1 file changed')
  expect(newLine(since(items, 'u3')!, at + 86_400_000)).toContain('22')
})
