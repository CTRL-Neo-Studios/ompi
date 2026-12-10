// bun test app/utils/omp/work.test.ts
import { describe, expect, test } from 'bun:test'
import type { Item, Part, ToolView } from './transcript'
import { runSummary, workRuns } from './work'

let n = 0
const step = (parts: Part[], extra: Partial<Extract<Item, { kind: 'assistant' }>> = {}, time = '2026-12-09T10:00:00Z'): Item =>
  ({ kind: 'assistant', entryId: `e${n++}`, parts, model: 'm', aborted: false, siblings: { index: 0, count: 1, ids: [] }, time, ...extra })
const call = (name: string, args: Record<string, unknown> = {}, extra: Partial<ToolView> = {}): Part =>
  ({ kind: 'tool', call: { id: `c${n++}`, name, args, status: 'done', ...extra } })
const think = (text = 'hm'): Part => ({ kind: 'thinking', text })
const say = (text = 'Done.'): Part => ({ kind: 'text', text })

describe('runs of work', () => {
  test('two or more calls in a row of thinking-and-calls steps fold; text ends a run', () => {
    const steps = [step([think(), call('read')]), step([call('grep')]), step([think(), call('edit')]), step([say()])]
    expect(workRuns(steps)).toEqual([{ kind: 'run', from: 0, to: 3 }, { kind: 'step', index: 3 }])
  })
  test('a single call stays a step', () => {
    expect(workRuns([step([call('read')]), step([say()])])).toEqual([{ kind: 'step', index: 0 }, { kind: 'step', index: 1 }])
  })
  test('what the model asks or fails at is never folded, and splits the run; a change to an artifact is work', () => {
    const steps = [
      step([call('read')]),
      step([call('bash')]),
      step([call('ask', { questions: [] })]),
      step([call('write', { path: 'local://artifacts/notes.md', content: '#' })]),
      step([call('read')]),
      step([call('bash')], { error: 'overloaded' }),
      step([call('read')]),
      step([call('write', { path: 'local://artifacts/notes.md', content: '#' }, { status: 'running' })]),
    ]
    expect(workRuns(steps)).toEqual([
      { kind: 'run', from: 0, to: 2 },
      { kind: 'step', index: 2 },
      { kind: 'run', from: 3, to: 5 },
      { kind: 'step', index: 5 },
      { kind: 'step', index: 6 },
      { kind: 'step', index: 7 },
    ])
  })
  test('a run still going on at the end of the reply is one run', () => {
    expect(workRuns([step([say()]), step([call('read')]), step([think(), call('read')])])).toEqual([{ kind: 'step', index: 0 }, { kind: 'run', from: 1, to: 3 }])
  })
})

test('a run reads as its kinds of step, its rows, its lines and its time', () => {
  const diff = '+1|a\n+2|b\n-3|c'
  const steps = [
    step([think(), call('bash', { command: 'ls' })], {}, '2026-12-09T10:00:00Z'),
    step([think(''), call('edit', { input: '[a.ts#1]' }, { result: { content: [], details: { diff } } })], {}, '2026-12-09T10:00:30Z'),
    step([call('bash', { command: 'bun test' })], {}, '2026-12-09T10:02:05Z'),
  ]
  expect(runSummary(steps)).toEqual({ icons: ['i-lucide-brain', 'i-lucide-square-terminal', 'i-lucide-file-pen'], rows: 4, added: 2, removed: 1, ms: 125_000 })
})
