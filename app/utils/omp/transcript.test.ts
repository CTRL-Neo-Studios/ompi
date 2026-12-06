// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import { applyFrame, approvalsByCall, emptyLive } from './live'
import { parseFrame } from './frames'
import { ProposeDetails, parseEntries } from './schema'
import type { Dialog } from './schema'
import { activePath, buildItems, buildTree, continueTarget, groupItems, labels, newestLeaf, pendingCalls, planModeOnPath, proposedPlanOnPath, rewindPlan, splitMentions, stepPlace } from './transcript'
import type { Item, ToolView } from './transcript'

const msg = (id: string, parentId: string | null, role: string, content: unknown, extra: object = {}) => ({
  type: 'message',
  id,
  parentId,
  timestamp: 't',
  message: { role, content, model: 'm', provider: 'p', ...extra },
})

describe('transcript', () => {
  test('follows the active leaf and pairs tool results by id across a branch', () => {
    const entries = parseEntries([
      { type: 'model_change', id: 'm0', parentId: null, timestamp: 't', model: 'a/b' },
      msg('u1', 'm0', 'user', 'first'),
      msg('a1', 'u1', 'assistant', [{ type: 'toolCall', id: 'c1', name: 'read', arguments: { path: 'x' } }]),
      msg('r1', 'a1', 'toolResult', [{ type: 'text', text: 'ok' }], { toolCallId: 'c1', toolName: 'read', isError: false }),
      msg('u2', 'r1', 'user', 'old'),
      msg('u3', 'r1', 'user', 'edited'),
      msg('a3', 'u3', 'assistant', [{ type: 'text', text: 'answer' }]),
    ])
    const tree = buildTree(entries)
    const items = buildItems(tree, 'a3')
    expect(items.map(i => i.kind)).toEqual(['user', 'assistant', 'user', 'assistant'])
    const tool = items[1]!.kind === 'assistant' ? items[1]!.parts[0] : undefined
    expect(tool?.kind === 'tool' && tool.call.status).toBe('done')
    const edited = items[2]!
    expect(edited.kind === 'user' && [edited.text, edited.siblings.index, edited.siblings.count]).toEqual(['edited', 1, 2])
    expect(newestLeaf(tree, 'u2')).toBe('u2')
    expect(newestLeaf(tree, 'r1')).toBe('a3')
  })

  test('resends behind per-turn hidden entries are still siblings', () => {
    // Real omp shape: each prompt gets its own custom_message before the user message, so the
    // two user messages have different direct parents but the same visible branch point.
    const entries = parseEntries([
      msg('u1', null, 'user', 'apple'),
      msg('a1', 'u1', 'assistant', [{ type: 'text', text: 'apple' }]),
      { type: 'custom_message', id: 'c1', parentId: 'a1', timestamp: 't', customType: 'xdev-mount-notice', content: 'x', display: false },
      msg('u2', 'c1', 'user', 'kiwi'),
      msg('a2', 'u2', 'assistant', [{ type: 'text', text: 'kiwi' }]),
      { type: 'custom_message', id: 'c2', parentId: 'a1', timestamp: 't', customType: 'xdev-mount-notice', content: 'x', display: false },
      msg('u3', 'c2', 'user', 'mango'),
      msg('a3', 'u3', 'assistant', [{ type: 'text', text: 'mango' }]),
    ])
    const items = buildItems(buildTree(entries), 'a3')
    const edited = items[2]!
    expect(edited.kind === 'user' && [edited.text, edited.siblings.index, edited.siblings.count, edited.siblings.ids]).toEqual(['mango', 1, 2, ['u2', 'u3']])
  })

  test('survives cycles, missing parents and unknown entry types', () => {
    const entries = parseEntries([
      { type: 'message', id: 'a', parentId: 'b', timestamp: 't', message: { role: 'user', content: 'x' } },
      { type: 'message', id: 'b', parentId: 'a', timestamp: 't', message: { role: 'user', content: 'y' } },
      { type: 'future_thing', id: 'f', parentId: 'missing', timestamp: 't', whatever: 1 },
      { garbage: true },
    ])
    expect(entries.length).toBe(3)
    const tree = buildTree(entries)
    expect(activePath(tree, 'a').length).toBe(2)
    expect(activePath(tree, 'f').map(e => e.id)).toEqual(['f'])
  })

  test('plan mode and labels follow the last entry on the path', () => {
    const entries = parseEntries([
      msg('u1', null, 'user', 'x'),
      { type: 'mode_change', id: 'p1', parentId: 'u1', timestamp: 't', mode: 'plan', data: { planFilePath: 'local://PLAN.md' } },
      { type: 'label', id: 'l1', parentId: 'p1', timestamp: 't', targetId: 'u1', label: 'start' },
      { type: 'label', id: 'l2', parentId: 'l1', timestamp: 't', targetId: 'u1' },
      { type: 'mode_change', id: 'p2', parentId: 'l2', timestamp: 't', mode: 'none' },
    ])
    const tree = buildTree(entries)
    expect(planModeOnPath(tree, 'l2')).toEqual({ enabled: true, planFilePath: 'local://PLAN.md' })
    expect(planModeOnPath(tree, 'p2')).toEqual({ enabled: false })
    expect(labels(entries).has('u1')).toBe(false)
  })

  test('splits file mentions out of user text', () => {
    expect(splitMentions('look at @"my docs/a b.txt" and @src/x.ts, thanks @bob')).toEqual({
      text: 'look at  and , thanks @bob',
      files: ['my docs/a b.txt', 'src/x.ts'],
    })
  })

  test('live turn accumulates deltas per content block and tracks tools', () => {
    let live = emptyLive()
    const frames = [
      { type: 'message_update', messageId: 'm1', message: { role: 'assistant' }, assistantMessageEvent: { type: 'thinking_delta', contentIndex: 0, delta: 'hm' } },
      { type: 'message_update', messageId: 'm1', message: { role: 'assistant' }, assistantMessageEvent: { type: 'text_delta', contentIndex: 1, delta: 'Hel' } },
      { type: 'message_update', messageId: 'm1', message: { role: 'assistant' }, assistantMessageEvent: { type: 'text_delta', contentIndex: 1, delta: 'lo' } },
      { type: 'tool_execution_start', toolCallId: 'c1', toolName: 'bash', args: { command: 'ls' } },
      { type: 'tool_execution_end', toolCallId: 'c1', toolName: 'bash', result: { content: [{ type: 'text', text: 'a' }] }, isError: true },
    ]
    for (const f of frames) live = applyFrame(live, parseFrame(f)) ?? live
    const parts = live.messages[0]!.parts
    const describe = (p: (typeof parts)[number]) => (p.kind === 'tool' ? `tool:${p.call.status}` : p.kind === 'image' ? 'image' : `${p.kind}:${p.text}`)
    expect(parts.map(describe)).toEqual(['thinking:hm', 'text:Hello', 'tool:error'])
  })

  test('unknown or malformed frames are ignored', () => {
    expect(parseFrame({ type: 'brand_new_event', x: 1 }).type).toBe('ignored')
    expect(parseFrame({ type: 'message_update' }).type).toBe('ignored')
    expect(parseFrame({ type: 'extension_ui_request', id: 'd', method: 'select', title: 'Allow tool: bash', options: ['Approve', 'Deny'] }).type).toBe('dialog')
  })

  test('a proposed plan is found in both omp 18 and omp 19 result shapes', () => {
    const plan = { planFilePath: 'local://probe-plan.md', title: 'probe-plan' }
    expect(ProposeDetails.safeParse({ xdev: { tool: 'propose', inner: plan } }).data).toEqual(plan)
    const bash = (tool: string) => ({ toolCommands: [{ tool: 'ls', exitCode: 0, args: {} }, { tool, mode: 'execute', exitCode: 0, inner: { ...plan, planExists: true } }] })
    expect(ProposeDetails.safeParse(bash('propose')).data).toEqual(plan)
    expect(ProposeDetails.safeParse(bash('cat')).data).toBeUndefined()
    expect(ProposeDetails.safeParse({ diff: 'x' }).data).toBeUndefined()
  })

  test('continue from a user message lands at the end of its reply, not on the message', () => {
    const tree = buildTree(parseEntries([
      msg('u1', null, 'user', 'q'),
      msg('a1', 'u1', 'assistant', [{ type: 'toolCall', id: 'c1', name: 'read', arguments: {} }]),
      msg('r1', 'a1', 'toolResult', [{ type: 'text', text: 'ok' }], { toolCallId: 'c1', toolName: 'read', isError: false }),
      msg('a2', 'r1', 'assistant', [{ type: 'text', text: 'done' }]),
      msg('u2', 'a2', 'user', 'next'),
      msg('u3', 'a2', 'user', 'no reply yet'),
    ]))
    expect(continueTarget(tree, 'u1')).toBe('a2')
    expect(continueTarget(tree, 'u3')).toBeUndefined()
    expect(continueTarget(tree, 'r1')).toBe('r1')
    expect(continueTarget(tree, 'gone')).toBeUndefined()
  })

  test('a proposed plan counts only since the last user message', () => {
    const proposed = (id: string, parentId: string, title: string) => msg(id, parentId, 'toolResult', [{ type: 'text', text: 'Plan ready for review.' }], {
      toolCallId: `c-${id}`, toolName: 'bash', isError: false,
      details: { toolCommands: [{ tool: 'propose', inner: { planFilePath: `local://${title}-plan.md`, title } }] },
    })
    const tree = buildTree(parseEntries([
      msg('u1', null, 'user', 'plan it'),
      proposed('p1', 'u1', 'old'),
      msg('u2', 'p1', 'user', 'refine'),
      msg('a2', 'u2', 'assistant', [{ type: 'text', text: 'thinking' }]),
      proposed('p2', 'a2', 'new'),
      msg('a3', 'p2', 'assistant', [{ type: 'text', text: 'submitted' }]),
    ]))
    expect(proposedPlanOnPath(tree, 'a3')?.title).toBe('new')
    expect(proposedPlanOnPath(tree, 'a2')).toBeUndefined()
  })

  test('approvals attach to the newest running call of their tool', () => {
    const tool = (id: string, name: string, status: ToolView['status']): ToolView => ({ id, name, args: {}, status })
    const ask = (id: string, title: string): Dialog => ({ id, method: 'select', title, options: ['Approve', 'Deny'] })
    const out = approvalsByCall(
      [ask('d1', 'Allow tool: bash\nCommand: ls'), ask('d2', 'Allow tool: bash\nCommand: pwd'), ask('d3', 'Pick a color'), ask('d4', 'Allow tool: eval')],
      [tool('b0', 'bash', 'done'), tool('b1', 'bash', 'running'), tool('w1', 'write', 'running'), tool('b2', 'bash', 'running')],
    )
    expect([...out].map(([call, d]) => `${call}:${d.id}`)).toEqual(['b2:d1', 'b1:d2'])
  })

  test('a tagged approval attaches to its own call, not the newest one', () => {
    const tool = (id: string): ToolView => ({ id, name: 'bash', args: {}, status: 'running' })
    const tagged: Dialog = { id: 'd1', method: 'select', title: 'Allow tool: bash\nCommand: ls', options: ['Approve', 'Deny'], approval: { approvalId: 'a1', toolCallId: 'b1', toolName: 'bash' } }
    const untagged: Dialog = { id: 'd2', method: 'select', title: 'Allow tool: bash\nCommand: pwd', options: ['Approve', 'Deny'] }
    const out = approvalsByCall([untagged, tagged], [tool('b1'), tool('b2')])
    expect([...out].map(([call, d]) => `${call}:${d.id}`).sort()).toEqual(['b1:d1', 'b2:d2'])
    // A tag whose call is not running (yet) shows as a loose dialog rather than on another call.
    expect(approvalsByCall([tagged], [tool('b2')]).size).toBe(0)
  })

  test('after a reload, a replayed approval finds its call in the persisted entries', () => {
    // The live turn is empty after a webview reload; the call is on disk with no result yet.
    const items = buildItems(buildTree(parseEntries([
      msg('u1', null, 'user', 'run ls'),
      msg('a1', 'u1', 'assistant', [{ type: 'toolCall', id: 'c1', name: 'bash', arguments: { command: 'ls' } }]),
    ])), 'a1')
    expect(pendingCalls(items).map(c => c.id)).toEqual(['c1'])
    const replayed: Dialog = { id: 'd1', method: 'select', title: 'Allow tool: bash\nCommand: ls', options: ['Approve', 'Deny'] }
    expect([...approvalsByCall([replayed], [...pendingCalls(items), ...emptyLive().tools.values()]).keys()]).toEqual(['c1'])
  })

  test('rewind keeps a reply and drops what follows; on a user message it hands the text back', () => {
    const entries = parseEntries([
      msg('u1', null, 'user', 'first'),
      msg('a1', 'u1', 'assistant', [{ type: 'toolCall', id: 'c1', name: 'read', arguments: { path: 'x' } }]),
      msg('r1', 'a1', 'toolResult', [{ type: 'text', text: 'ok' }], { toolCallId: 'c1', toolName: 'read', isError: false }),
      msg('a2', 'r1', 'assistant', [{ type: 'text', text: 'read it' }]),
      msg('u2', 'a2', 'user', 'second'),
      msg('a3', 'u2', 'assistant', [{ type: 'text', text: 'done' }]),
    ])
    const tree = buildTree(entries)
    const items = buildItems(tree, 'a3')
    expect(items.map(i => i.entryId)).toEqual(['u1', 'a1', 'a2', 'u2', 'a3'])
    // After a tool call, the reply ends at its tool result.
    expect(rewindPlan(tree, items, 1)).toEqual({ target: 'r1', drops: 3, draft: false })
    expect(rewindPlan(tree, items, 2)).toEqual({ target: 'a2', drops: 2, draft: false })
    expect(rewindPlan(tree, items, 3)).toEqual({ target: 'u2', drops: 2, draft: true })
    expect(rewindPlan(tree, items, 4)).toBeUndefined()
    expect(items[0]!.kind !== 'event' && items[0]!.time).toBe('t')
  })
})

describe('reply blocks', () => {
  const sib = { index: 0, count: 1, ids: [] as string[] }
  const user = (id: string) => ({ kind: 'user' as const, entryId: id, text: id, images: [], files: [], siblings: sib, time: '' })
  const step = (id: string) => ({ kind: 'assistant' as const, entryId: id, parts: [], model: 'm', aborted: false, siblings: sib, time: '' })
  const event = (id: string) => ({ kind: 'event' as const, entryId: id, icon: 'i', text: 'compacted' })

  test('the steps of one reply form one block; users and events stand alone', () => {
    const g = groupItems([user('u1'), step('a1'), step('a2'), step('a3'), user('u2'), step('b1'), event('e'), step('c1')] as Item[])
    expect(g.map(x => [x.id, x.role, x.start, x.steps.length])).toEqual([
      ['u1', 'user', 0, 1], ['a1', 'assistant', 1, 3], ['u2', 'user', 4, 1], ['b1', 'assistant', 5, 1], ['ev-e', 'assistant', 6, 1], ['c1', 'assistant', 7, 1],
    ])
  })

  test('the header goes on the first step and the actions on the last, unless the reply is still streaming', () => {
    expect([0, 1, 2].map(k => stepPlace(k, 3))).toEqual(['first', 'middle', 'last'])
    expect(stepPlace(0, 1)).toBe('only')
    expect(stepPlace(0, 1, true)).toBe('first')
    expect(stepPlace(1, 2, true)).toBe('middle')
  })
})
