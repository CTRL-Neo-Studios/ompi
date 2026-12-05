// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import { parseDiff, toolCallView } from './tools'
import type { ToolView } from './transcript'

const call = (name: string, args: Record<string, unknown>, extra: Partial<ToolView> = {}): ToolView => ({ id: 't1', name, args, status: 'done', ...extra })

describe('tool call views', () => {
  test('bash shows its command, write its content, others their raw arguments', () => {
    expect(toolCallView(call('bash', { command: 'ls' }))).toMatchObject({ icon: 'i-lucide-square-terminal', subject: 'ls', command: 'ls', rawArgs: undefined })
    expect(toolCallView(call('write', { path: 'a.ts', content: 'x' }))).toMatchObject({ subject: 'a.ts', content: 'x', command: undefined })
    expect(toolCallView(call('mcp_thing', { q: 1 }, { intent: 'Looking up' }))).toMatchObject({ icon: 'i-lucide-wrench', subject: 'Looking up', rawArgs: { q: 1 } })
  })

  test('edit diffs and text output come from the result', () => {
    const v = toolCallView(call('edit', { path: 'a.ts' }, { result: { content: [{ type: 'text', text: 'ok' }], details: { diff: ' 1|a\n-2|b\n+2|c' } } }))
    expect(v.output).toBe('ok')
    expect(v.diff?.map(l => l.kind)).toEqual(['ctx', 'del', 'add'])
    expect(parseDiff('')).toEqual([{ text: '', kind: 'ctx' }])
  })

  test('rows read as a sentence with a running and a finished verb', () => {
    expect(toolCallView(call('read', { path: 'a.ts' }, { status: 'running' }))).toMatchObject({ verb: 'Reading', subject: 'a.ts' })
    expect(toolCallView(call('bash', { command: 'ls' }))).toMatchObject({ verb: 'Ran', subject: 'ls' })
    expect(toolCallView(call('browser', { url: 'http://localhost:3000' }))).toMatchObject({ verb: 'Opened', after: 'in the browser' })
    expect(toolCallView(call('mcp_thing', {}, { status: 'running' })).verb).toBe('Running mcp_thing')
    const edit = toolCallView(call('edit', { path: 'a.ts' }, { result: { content: [], details: { diff: ' 1|a\n-2|b\n+2|c\n+3|d' } } }))
    expect([edit.verb, edit.added, edit.removed]).toEqual(['Edited', 2, 1])
  })

  test('an edit patch names its file in a [path#hash] header', () => {
    expect(toolCallView(call('edit', { input: '[notes.md#B07E]\nPUT 2.:\n+gamma' })).subject).toBe('notes.md')
    expect(toolCallView(call('edit', { input: '[a.ts#1]\nX\n[b.ts#2]\nY\n[c.ts#3]\nZ' })).subject).toBe('a.ts and 2 more')
    expect(toolCallView(call('edit', { input: 'no header' }, { result: { content: [], details: { path: '/w/x.ts' } } })).subject).toBe('/w/x.ts')
  })
})

test('a write to another agent reads as a message', () => {
  const v = toolCallView({ id: 'w', name: 'write', args: { path: 'agent://Beta?progress', content: 'apple' }, status: 'done' })
  expect([v.verb, v.subject, v.content]).toEqual(['Sent a message to', 'Beta', 'apple'])
  expect(toolCallView({ id: 'x', name: 'wait', args: {}, status: 'running' }).verb).toBe('Waiting for the agents')
})
