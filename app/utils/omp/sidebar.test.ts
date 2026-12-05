// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import { parseEntries } from './schema'
import { buildTree } from './transcript'
import { chainOf, contextDots, contextParts, turnOf, turnTree } from './sidebar'

const msg = (id: string, parentId: string | null, role: string, content: unknown, extra: object = {}) => ({
  type: 'message',
  id,
  parentId,
  timestamp: 't',
  message: { role, content, model: 'm', provider: 'p', ...extra },
})

// u1 → a1 → r1 → a2 → u2 → a3        (the path)
//                    ↘ u3 → a4      (an edit of u2: a hollow branch)
const ENTRIES = parseEntries([
  msg('u1', null, 'user', 'Explore the repository\nmore'),
  msg('a1', 'u1', 'assistant', [{ type: 'toolCall', id: 'c1', name: 'read', arguments: {} }]),
  msg('r1', 'a1', 'toolResult', [{ type: 'text', text: 'ok' }], { toolCallId: 'c1', toolName: 'read', isError: false }),
  msg('a2', 'r1', 'assistant', [{ type: 'text', text: 'done' }]),
  msg('u2', 'a2', 'user', 'Plan the overhaul'),
  msg('a3', 'u2', 'assistant', [{ type: 'text', text: 'plan' }]),
  msg('u3', 'a2', 'user', 'Try a serif title'),
  msg('a4', 'u3', 'assistant', [{ type: 'text', text: 'serif' }]),
])

describe('session tree as turns', () => {
  test('turns nest under the turn they followed, with steps, path and here', () => {
    const tree = buildTree(ENTRIES)
    const roots = turnTree(tree, 'a3', new Map([['u3', 'first pass']]))
    expect(roots.map(r => [r.id, r.text, r.steps, r.onPath, r.here])).toEqual([['u1', 'Explore the repository', 2, true, false]])
    const kids = roots[0]!.children
    expect(kids.map(k => [k.id, k.onPath, k.here, k.label])).toEqual([['u2', true, true, undefined], ['u3', false, false, 'first pass']])
    expect(turnOf(tree, 'r1')).toBe('u1')
    expect(turnOf(tree, 'a4')).toBe('u3')
  })

  test('a chain runs while each turn has one answer and stops at a branch point', () => {
    const tree = buildTree(ENTRIES)
    const c = chainOf(turnTree(tree, 'a3', new Map())[0]!)
    expect([c.turns.map(t => t.id), c.branches.map(t => t.id)]).toEqual([['u1'], ['u2', 'u3']])
  })
})

describe('context grid', () => {
  test('one dot per percent, shared among parts by size, each part together', () => {
    const dots = contextDots([{ tokens: 30_000 }, { tokens: 10_000 }, { tokens: 1_000 }], 100_000)
    expect(dots.length).toBe(100)
    expect(dots.filter(d => d.filled).length).toBe(41)
    expect([0, 1, 2].map(p => dots.filter(d => d.part === p).length)).toEqual([30, 10, 1])
    expect(dots.slice(0, 30).every(d => d.part === 0)).toBe(true)
    expect(contextDots([], 0).some(d => d.filled)).toBe(false)
    // Leftover dots go to the largest remainders: 1/3 each of 50 dots is 16.67.
    expect([0, 1, 2].map(p => contextDots([{ tokens: 1 }, { tokens: 1 }, { tokens: 1 }], 6).filter(d => d.part === p).length)).toEqual([17, 17, 16])
  })

  test('parts are the non-empty categories; the auto-compact buffer is room, not content', () => {
    expect(contextParts({ contextWindow: 10, usedTokens: 3, freeTokens: 7, autoCompactBufferTokens: 2, categories: [{ label: 'Messages', tokens: 1 }, { label: 'Tools', tokens: 0 }] }))
      .toEqual([{ label: 'Messages', tokens: 1 }])
  })
})
