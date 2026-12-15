// bun test app/utils/omp/work.test.ts
import { describe, expect, test } from 'bun:test'
import type { Item, Part, ToolView } from './transcript'
import { runSummary, segments, thoughtLine, underThought, workRuns, workingView } from './work'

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
  test('a failure or a call awaiting approval stays between two folded runs', () => {
    for (const status of ['error', 'running'] as const) {
      const pair = () => step([call('read'), call('grep')])
      expect(workRuns([pair(), step([call('bash', {}, { status })]), pair()])).toEqual([
        { kind: 'run', from: 0, to: 1 }, { kind: 'step', index: 1 }, { kind: 'run', from: 2, to: 3 },
      ])
    }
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

describe('a run\'s parts (plans/W32-work-rows.md §3.3)', () => {
  // t0: thought + read · c1: a call alone · t2: thought + edit · t3: thought + two calls
  const steps = [step([think('First **this**.'), call('read')]), step([call('grep')]), step([think('Then that.'), call('edit')]), step([think('Now `check`.'), call('bash'), call('bash')])]

  test('a thought opens a part; steps without one join the part before', () => {
    expect(segments(steps, 0, 4)).toEqual([{ from: 0, to: 2, thought: 'First **this**.' }, { from: 2, to: 3, thought: 'Then that.' }, { from: 3, to: 4, thought: 'Now `check`.' }])
    // Calls before a run's first thought are a part without one; an empty thought is none.
    expect(segments([step([call('read')]), step([think('  '), call('read')]), ...steps], 0, 3)).toEqual([{ from: 0, to: 2, thought: undefined }, { from: 2, to: 3, thought: 'First **this**.' }])
  })

  test('a thought\'s line is its words without the marks a line can\'t draw', () => {
    expect(thoughtLine('## Plan\n\nFirst **this**,\n  then `that`.\n> quoted')).toBe('Plan First this, then that. quoted')
    expect(thoughtLine('snake_case and 2 * 3 stay')).toBe('snake_case and 2 * 3 stay')
  })

  test('segments: earlier parts are lines, the newest is whole', () => {
    const v = workingView(steps, 0, 4, 'segments')
    expect([v.lines.map(l => l.from), v.whole]).toEqual([[0, 2], [3]])
    // At most five lines beside the newest part; a long newest part keeps its thought and its last three steps.
    const many = [...Array.from({ length: 8 }, (_, i) => step([think(`t${i}`), call('read')])), step([think('long'), call('read')]), ...Array.from({ length: 6 }, () => step([call('bash')]))]
    const m = workingView(many, 0, many.length, 'segments')
    expect([m.lines.map(l => l.from), m.whole]).toEqual([[3, 4, 5, 6, 7], [8, 12, 13, 14]])
  })

  test('thoughts: every part is a line and no call shows; steps: the last three whole', () => {
    expect(workingView(steps, 0, 4, 'thoughts')).toEqual({ lines: segments(steps, 0, 4), whole: [] })
    expect(workingView(steps, 0, 4, 'steps')).toEqual({ lines: [], whole: [1, 2, 3] })
  })

  test('a model that doesn\'t think aloud has no lines: its last three steps show, whatever the setting', () => {
    const silent = Array.from({ length: 5 }, () => step([call('bash')]))
    for (const mode of ['segments', 'thoughts', 'steps'] as const) expect(workingView(silent, 0, 5, mode)).toEqual({ lines: [], whole: [2, 3, 4] })
  })

  test('calls are set in under a thought of their own step or of the work just before', () => {
    expect([0, 1, 2].map(k => underThought(steps, k))).toEqual([true, true, true])
    const afterText = [step([think(), say()]), step([call('read')])]
    expect(underThought(afterText, 1)).toBe(false)
  })
})
