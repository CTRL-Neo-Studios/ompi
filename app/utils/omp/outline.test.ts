// bun test app/utils/omp/outline.test.ts
import { describe, expect, test } from 'bun:test'
import { parseEntries } from './schema'
import { branchOf, outlineOf, stepsOf, turnIndex } from './outline'
import { buildItems, buildTree } from './transcript'

const at = (min: number) => `2026-12-09T10:${String(min).padStart(2, '0')}:00Z`
const msg = (id: string, parentId: string | null, role: string, content: unknown, extra: object = {}, min = 0) =>
  ({ type: 'message', id, parentId, timestamp: at(min), message: { role, content, model: 'm', provider: 'p', ...extra } })
const call = (id: string, name: string, args: object) => ({ type: 'toolCall', id, name, arguments: args })
const result = (id: string, parentId: string, callId: string, toolName: string, details: object = {}, isError = false) =>
  msg(id, parentId, 'toolResult', [{ type: 'text', text: isError ? 'failed' : 'ok' }], { toolCallId: callId, toolName, details, isError })

// u1 → a1 (read, bash failed) → a2 → u2 → a3 (edit) → c1 (compaction keeping from u3) → u3 → a4
//                                  ↘ u2b → a5 → u2c (aborted)       (another way at u2, in the file)
const ENTRIES = parseEntries([
  msg('u1', null, 'user', 'Explore the repository\nmore'),
  msg('a1', 'u1', 'assistant', [call('c1', 'read', { path: 'a.ts' }), call('c2', 'bash', { command: 'ls' })]),
  result('r1', 'a1', 'c1', 'read'),
  result('r2', 'r1', 'c2', 'bash', {}, true),
  msg('a2', 'r2', 'assistant', [{ type: 'text', text: 'Done.\nIn detail' }], {}, 1),
  msg('u2', 'a2', 'user', 'Plan the overhaul', {}, 2),
  msg('a3', 'u2', 'assistant', [call('c3', 'edit', { path: 'b.ts' })], {}, 3),
  result('r3', 'a3', 'c3', 'edit', { path: 'b.ts', diff: '+1|a\n+2|b\n-3|c' }),
  { type: 'compaction', id: 'k1', parentId: 'r3', timestamp: at(4), summary: 's', tokensBefore: 9, firstKeptEntryId: 'u3' },
  msg('u3', 'k1', 'user', 'Ship it', {}, 5),
  msg('a4', 'u3', 'assistant', [{ type: 'text', text: 'Shipped.' }], {}, 6),
  msg('u2b', 'a2', 'user', 'Try a serif title', {}, 7),
  msg('a5', 'u2b', 'assistant', [{ type: 'text', text: 'serif' }], {}, 8),
  msg('u2c', 'a5', 'user', 'Bigger', {}, 9),
  msg('a6', 'u2c', 'assistant', [], { stopReason: 'aborted' }, 9),
])

describe('the outline', () => {
  const tree = buildTree(ENTRIES)
  const items = buildItems(tree, 'a4')
  const turns = outlineOf(items)

  test('one row per prompt on the path, oldest first, with the fold head\'s strip and lines', () => {
    expect(turns.map(t => [t.id, t.text, t.failed, t.edits, t.kept])).toEqual([
      ['u1', 'Explore the repository', 1, 0, false],
      ['u2', 'Plan the overhaul', 0, 1, false],
      ['u3', 'Ship it', 0, 0, true],
    ])
    expect(turns[0]!.summary.icons).toEqual(['i-lucide-file-text', 'i-lucide-square-terminal'])
    expect([turns[1]!.summary.added, turns[1]!.summary.removed]).toEqual([2, 1])
    expect(turns[1]!.prompt.siblings.count).toBe(2)
    expect(turns.map(t => t.index)).toEqual(items.flatMap((i, k) => (i.kind === 'user' ? [k] : [])))
  })

  test('a turn opens to its steps: what omp said and each call, failures marked', () => {
    expect(stepsOf(turns[0]!).map(s => [s.entryId, s.text, s.failed])).toEqual([
      ['a1', 'Read a.ts', false],
      ['a1', 'Ran ls', true],
      ['a2', 'Done.', false],
    ])
    expect(stepsOf(turns[1]!).map(s => s.edit)).toEqual([true])
  })

  test('every entry of a turn finds its row; a sync reuses the turns it didn\'t change', () => {
    const index = turnIndex(turns)
    expect(['u1', 'a2', 'a3', 'a4'].map(id => index.get(id))).toEqual([0, 0, 1, 2])
    const again = outlineOf(buildItems(tree, 'a4', items), turns)
    expect(again.every((t, i) => t === turns[i])).toBe(true)
  })

  test('another way taken in the file says how far it went and whether it was answered', () => {
    expect(branchOf(tree, 'u2b')).toEqual({ id: 'u2b', text: 'Try a serif title', lastMs: Date.parse(at(9)), turns: 2, answered: false })
    expect(branchOf(tree, 'u2')).toMatchObject({ turns: 2, answered: true })
  })
})
