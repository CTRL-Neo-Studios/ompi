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
})
