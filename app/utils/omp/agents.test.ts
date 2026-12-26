// bun test app/utils/omp
import { describe, expect, it } from 'bun:test'
import { agentFileFacts, agentsFromItems, agentsOnFrame, agentsStopped, clockText, doingOf, emptyAgents, mergeAgents, modelText, mergeMail, runOf, stepText, workedMs } from './agents'
import type { AgentsState } from './agents'
import { parseFrame } from './frames'
import type { Item } from './transcript'

const CALL = 'call_1'
const progress = (id: string, index: number, more: Record<string, unknown> = {}) => ({
  index, id, agent: 'task', agentSource: 'bundled', status: 'running', task: `Complete assignment thoroughly:\n\nDo ${id}`, assignment: `Do ${id}`,
  recentTools: [], recentOutput: [], toolCount: 0, requests: 0, tokens: 0, cost: 0, durationMs: 0, ...more,
})
const lifecycle = (id: string, index: number, status: string) => ({ type: 'subagent_lifecycle', payload: { id, index, agent: 'task', status, parentToolCallId: CALL, sessionFile: `/s/${id}.jsonl` } })
const feed = (frames: [number, unknown][], s: AgentsState = emptyAgents()) => frames.reduce((acc, [at, raw]) => agentsOnFrame(acc, parseFrame(raw), at) ?? acc, s)

describe('agents from frames', () => {
  it('follows an agent through stretches of work', () => {
    const s = feed([
      [1000, lifecycle('Alpha', 0, 'started')],
      [1500, { type: 'subagent_progress', payload: { parentToolCallId: CALL, progress: progress('Alpha', 0, { resolvedModel: 'ollama/gemma4:latest:low', recentTools: [{ tool: 'write', args: 'agent://Beta', isError: false, endMs: 1400 }] }) } }],
      [4000, lifecycle('Alpha', 0, 'completed')],
      // A message wakes it again.
      [6000, lifecycle('Alpha', 0, 'started')],
    ])
    const a = s.byId.Alpha!
    expect(a).toMatchObject({ status: 'running', callId: CALL, assignment: 'Do Alpha', sessionFile: '/s/Alpha.jsonl', model: 'ollama/gemma4:latest:low' })
    expect(a.spans).toEqual([[1000, 4000], [6000, null]])
    expect(workedMs(a, 7000)).toBe(4000)
    expect(doingOf(a)).toBe('Sent a message to Beta')
    expect(s.bus).toBe(true)
  })

  it('keeps the last output when a new stretch starts with none', () => {
    const s = feed([
      [1, { type: 'subagent_progress', payload: { progress: progress('A', 0, { status: 'completed', recentOutput: ['Line one\nThe answer is red.'] }) } }],
      [2, { type: 'subagent_progress', payload: { progress: progress('A', 0, { streaming: { kind: 'thinking' } }) } }],
    ])
    expect(s.byId.A!.output).toBe('Line one\nThe answer is red.')
    expect(doingOf(s.byId.A!)).toBe('Thinking')
    expect(doingOf({ ...s.byId.A!, status: 'completed' })).toBe('The answer is red.')
  })

  it('reads the task tool\'s own progress only when omp sends no agent frames', () => {
    const update = { type: 'tool_execution_update', toolCallId: CALL, toolName: 'task', partialResult: { content: [], details: { progress: [progress('A', 0), progress('B', 1, { status: 'pending' })] } } }
    const s = feed([[10, update]])
    expect(Object.values(s.byId).map(a => [a.id, a.status, a.callId])).toEqual([['A', 'running', CALL], ['B', 'pending', CALL]])
    // With the bus, the tool's copy (which lags) is left alone.
    const bus = feed([[10, lifecycle('A', 0, 'completed')], [20, update]])
    expect(bus.byId.A!.status).toBe('completed')
    expect(bus.byId.B).toBeUndefined()
  })

  it('collects messages once each, and ends agents with the process', () => {
    const irc = { type: 'irc_message', message: { role: 'custom', customType: 'irc:relay', details: { from: 'A', to: 'B', body: 'apple' }, timestamp: 500 } }
    const s = feed([[1, lifecycle('A', 0, 'started')], [2, irc], [3, irc]])
    expect(s.mail).toEqual([{ from: 'A', to: 'B', body: 'apple', at: 500 }])
    // To the main conversation: omp's other shape is read, and left to the line its saved entry draws.
    const main = parseFrame({ type: 'irc_message', message: { role: 'custom', customType: 'irc:incoming', content: '<irc>…', details: { id: 'x', from: 'A', message: 'pear' }, timestamp: 600 } })
    expect(main.type).toBe('irc_message')
    expect(agentsOnFrame(s, main, 4)).toBe(s)
    const stopped = agentsStopped(s, 900)
    expect(stopped.byId.A).toMatchObject({ status: 'ended', spans: [[1, 900]] })
  })

  it('ignores frames about anything else', () => {
    expect(agentsOnFrame(emptyAgents(), parseFrame({ type: 'turn_end' }), 1)).toBeUndefined()
    expect(agentsOnFrame(emptyAgents(), parseFrame({ type: 'tool_execution_update', toolCallId: 'x', toolName: 'bash', partialResult: { content: [] } }), 1)).toBeUndefined()
  })
})

describe('agents from a saved conversation', () => {
  const tool = (id: string, name: string, details: unknown, status: 'done' | 'error' = 'done') => ({ kind: 'tool' as const, call: { id, name, args: {}, status, result: { content: [], details: details as Record<string, unknown> } } })
  const reply = (parts: ReturnType<typeof tool>[], time: string): Item => ({ kind: 'assistant', entryId: time, parts, model: 'm', aborted: false, siblings: { index: 0, count: 1, ids: [] }, time })

  it('takes agents from the task result and how they ended from wait results', () => {
    const items = [
      reply([tool(CALL, 'task', { progress: [progress('A', 0, { status: 'pending' }), progress('B', 1, { status: 'pending' })] })], '2026-01-01T00:00:00.000Z'),
      reply([tool('w', 'wait', { op: 'wait', jobs: [{ id: 'A', type: 'task', status: 'completed', durationMs: 42_000, settledAtMs: Date.parse('2026-01-01T00:00:45.000Z'), resolvedModel: 'p/m:low', resultText: '<task-result id="A">\n<output>\nAll done.\n</output>\n</task-result>\n\nA is now idle' }] })], '2026-01-01T00:00:50.000Z'),
    ]
    const [a, b] = agentsFromItems(items)
    expect(a).toMatchObject({ id: 'A', callId: CALL, status: 'completed', output: 'All done.', model: 'p/m:low', durationMs: 42_000 })
    expect(a!.spans).toEqual([[Date.parse('2026-01-01T00:00:00.000Z'), Date.parse('2026-01-01T00:00:45.000Z')]])
    // Nothing says how B finished.
    expect(b).toMatchObject({ id: 'B', status: 'ended' })
    expect(doingOf(b!)).toBe('Ended with the session')
  })

  it('skips a task call that failed before starting anything', () => {
    expect(agentsFromItems([reply([tool(CALL, 'task', undefined, 'error')], '2026-01-01T00:00:00.000Z')])).toEqual([])
  })

  it('reads an agent\'s file for its messages, span and answer', () => {
    const facts = agentFileFacts('B', [
      { type: 'model_change', timestamp: '2026-01-01T00:00:01.000Z' },
      { type: 'message', timestamp: '2026-01-01T00:00:02.000Z', message: { role: 'user', content: 'Do B' } },
      { type: 'message', timestamp: '2026-01-01T00:00:03.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'Waiting.' }] } },
      { type: 'custom_message', customType: 'irc:incoming', details: { id: 'x', from: 'A', message: 'apple' }, timestamp: '2026-01-01T00:00:05.000Z' },
      { type: 'message', timestamp: '2026-01-01T00:00:09.000Z', message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'Apple is red.' }] } },
      { type: 'custom', customType: 'session_exit', timestamp: '2026-01-01T00:09:00.000Z' },
      'junk',
    ])
    const t = (s: number) => Date.parse(`2026-01-01T00:00:0${s}.000Z`)
    expect(facts).toEqual({ spans: [[t(1), t(1)], [t(2), t(3)], [t(5), t(9)]], output: 'Apple is red.', mail: [{ from: 'A', to: 'B', body: 'apple', at: Date.parse('2026-01-01T00:00:05.000Z') }] })
  })

  it('lets the live copy win, and lists mail once', () => {
    const saved = agentsFromItems([reply([tool(CALL, 'task', { progress: [progress('A', 0, { status: 'pending' })] })], '2026-01-01T00:00:00.000Z')])
    const live = feed([[5, { type: 'subagent_lifecycle', payload: { id: 'A', index: 0, agent: 'task', status: 'started' } }]])
    expect(mergeAgents(saved, live)).toMatchObject([{ id: 'A', status: 'running', callId: CALL, assignment: 'Do A' }])
    expect(mergeMail([{ from: 'A', to: 'B', body: 'x', at: 10 }], [{ from: 'A', to: 'B', body: 'x', at: 12 }, { from: 'B', to: 'A', body: 'y', at: 5 }]).map(m => m.body)).toEqual(['y', 'x'])
    // Nothing to add: the live agent itself, so rebuilt lists compare equal member by member.
    const own = feed([[5, lifecycle('B', 1, 'started')]])
    expect(mergeAgents([], own)[0]).toBe(own.byId.B!)
  })
})

describe('a run', () => {
  it('spans its agents\' work and mail', () => {
    const s = feed([[1000, lifecycle('B', 1, 'started')], [1200, lifecycle('A', 0, 'started')], [3000, lifecycle('A', 0, 'completed')]])
    const run = runOf(CALL, Object.values(s.byId), [{ from: 'A', to: 'B', body: 'hi', at: 2000 }, { from: 'X', to: 'Y', body: 'other', at: 1 }], 5000)!
    expect(run.agents.map(a => a.id)).toEqual(['A', 'B'])
    expect(run.mail).toHaveLength(1)
    expect([run.from, run.to]).toEqual([1000, 5000])
    expect(runOf('other', Object.values(s.byId), [], 5000)).toBeUndefined()
  })

  it('words steps and times', () => {
    expect(stepText({ tool: 'write', target: 'agent://Beta?progress', error: false, at: 0 })).toBe('Sent a message to Beta')
    expect(stepText({ tool: 'read', target: 'src/a.ts', error: false, at: 0 })).toBe('read src/a.ts')
    expect([clockText(4400), clockText(185_000)]).toEqual(['4s', '3m 05s'])
    expect([modelText('ollama/gemma4:latest:low'), modelText('ollama/gemma4:latest'), modelText('anthropic/claude-opus-5-5:high')]).toEqual(['gemma4:latest · low', 'gemma4:latest', 'claude-opus-5-5 · high'])
  })
})
