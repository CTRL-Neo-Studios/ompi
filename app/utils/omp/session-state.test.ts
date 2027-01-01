// bun test app/utils/omp
// The session reducer, driven by recordings of real omp and by the fake's hand-made scenarios.
import { describe, expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { loadScenario, outputFrames } from '../../../test/recording'
import { parseFrame } from './frames'
import type { Effect, SessionCore, SessionEvent } from './session-state'
import type { SessionState } from './schema'
import { initialCore, reduce, statusOf } from './session-state'
import { todoSummary } from './todos'

const root = join(import.meta.dir, '../../../test')
const framesOf = (file: string) => outputFrames(loadScenario(readFileSync(join(root, file), 'utf8'))).map(parseFrame)
const recordings = readdirSync(join(root, 'recordings')).filter(f => f.endsWith('.jsonl')).map(f => `recordings/${f}`)

interface Run {
  state: SessionCore
  effects: Effect[]
  /** Activity after every event, with repeats collapsed. */
  activities: string[]
  /** The live assistant text at each `synced`, i.e. what was on screen when the entries replaced it. */
  liveAtSync: string[]
}

/** Feed events through the reducer, running `then` effects the way useSession does. */
function run(events: SessionEvent[], from: SessionCore = initialCore()): Run {
  const out: Run = { state: from, effects: [], activities: [from.activity], liveAtSync: [] }
  const dispatch = (e: SessionEvent) => {
    if (e.type === 'synced') {
      out.liveAtSync.push(out.state.live.messages.flatMap(m => m.parts).map(p => (p.kind === 'text' ? p.text : '')).join(''))
    }
    const r = reduce(out.state, e)
    out.state = r.state
    if (out.activities.at(-1) !== r.state.activity) out.activities.push(r.state.activity)
    for (const eff of r.effects) {
      if (eff.type === 'then') dispatch(eff.event)
      else out.effects.push(eff)
    }
  }
  for (const e of events) dispatch(e)
  return out
}

const frames = (list: unknown[]): SessionEvent[] => list.map(f => ({ type: 'frame', frame: parseFrame(f) }))
const started: SessionEvent[] = [{ type: 'starting' }, { type: 'started', activity: 'idle' }]

test('Ask more streams the latest turn and offers only its steering text', () => {
  const topic = { id: 'topic', question: 'First?', answer: 'One', status: 'complete' }
  const next = { question: 'Second?', answer: '', status: 'running' }
  const { state } = run(frames([
    { type: 'btw_record', record: topic, inject: 'Previous steering' },
    { type: 'btw_record', record: { ...topic, followUps: [next] } },
    { type: 'btw_delta', recordId: topic.id, delta: 'Tw' },
  ]))
  expect(state.btw).toMatchObject({ id: topic.id, question: 'Second?', answer: 'Tw', status: 'running' })
  expect(state.btw?.inject).toBeUndefined()
  const record = { ...topic, followUps: [{ ...next, answer: 'Two', status: 'complete' }] }
  const done = run(frames([{ type: 'btw_record', record, inject: 'Latest steering' }]), state)
  expect(done.state.btw).toMatchObject({ id: topic.id, answer: 'Two', status: 'complete', inject: 'Latest steering' })
})

describe.each(recordings)('replaying %s', (file) => {
  const recorded = framesOf(file)
  const r = run([...started, ...recorded.map(frame => ({ type: 'frame', frame }) as SessionEvent)])
  const finalText = recorded
    .flatMap(f => (f.type === 'message_end' && f.message.role === 'assistant' ? [f.message] : []))
    .map(m => (Array.isArray(m.content) ? m.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('') : ''))
    .at(-1)

  test('goes starting → idle → streaming → idle', () => {
    expect(r.activities).toEqual(['starting', 'idle', 'streaming', 'idle'])
  })

  test('the live view held the reply until the entries replaced it', () => {
    expect(finalText).toBeTruthy()
    expect(r.liveAtSync).toContain(finalText!)
    expect(r.state.live.messages).toEqual([])
  })

  test('ends settled, with one state refresh and entry syncs as effects', () => {
    expect(r.state.settled).toBe(true)
    expect(r.effects.filter(e => e.type === 'refresh-state')).toHaveLength(1)
    expect(r.effects.some(e => e.type === 'sync')).toBe(true)
    expect(r.effects.some(e => e.type === 'abort')).toBe(false)
    expect(statusOf(r.state)).toBe('idle')
  })
})

describe('session reducer', () => {
  test('omp\'s answer to /forget-approvals is a notice; other command output stays as text', () => {
    const r = run(frames([
      { type: 'command_output', text: 'Remembered approvals forgotten; the next read or write asks again.' },
      { type: 'command_output', text: 'compacted' },
    ]))
    expect(r.state.notices.map(n => [n.level, n.text])).toEqual([['info', 'Remembered approvals forgotten; the next read or write asks again.']])
    expect(r.state.commandOutput.map(o => o.text)).toEqual(['compacted'])
  })

  test('a frame of a kind ompi knows that doesn\'t fit is logged each time and said once; an unknown kind is neither (plans/W26 D8)', () => {
    const r = run(frames([
      { type: 'message_update' },
      { type: 'message_update', messageId: 3 },
      { type: 'brand_new_event', x: 1 },
    ]))
    expect(r.state.notices.map(n => [n.level, n.text])).toEqual([['warning', 'omp sent something ompi couldn\'t read (message_update). ompi may need an update.']])
    expect(r.effects.filter(e => e.type === 'log')).toHaveLength(2)
  })

  test('a move syncs the row omp saved and drops omp\'s report of it; a refusal stays', () => {
    const r = run(frames([
      { type: 'message_end', message: { role: 'custom', customType: 'session-move', content: 'moved', display: true, details: { fromCwd: '/p', cwd: '/w' } } },
      { type: 'command_output', text: 'Moved to worktree /Users/u/.omp/wt/x-1 on branch x (cloned via apfs).' },
      { type: 'command_output', text: 'Moved to /tmp/other.' },
      { type: 'command_output', text: 'Worktree creation failed: Branch \'x\' already exists; pick another name.' },
    ]))
    expect(r.effects).toEqual(expect.arrayContaining([{ type: 'sync' }, { type: 'refresh-state' }]))
    expect(r.state.commandOutput.map(o => o.text)).toEqual(['Worktree creation failed: Branch \'x\' already exists; pick another name.'])
  })

  test('omp\'s answer to a Share button goes to the button, once; a /share the user typed stays in the conversation', () => {
    const link = { type: 'command_output', text: 'Share URL: https://my.omp.sh/s/a#k' }
    const r = run([{ type: 'sharing', on: true }, ...frames([link, link])])
    expect(r.state.reports).toEqual(['Share URL: https://my.omp.sh/s/a#k'])
    expect(r.state.sharing).toBe(false)
    expect(r.state.commandOutput.map(o => o.text)).toEqual(['Share URL: https://my.omp.sh/s/a#k'])
  })

  test('repeated compactions leave no cards or toasts and do not displace command replies or failures', () => {
    const going = run(frames([
      { type: 'command_output', text: 'Share URL: https://example.org/s' },
      { type: 'auto_compaction_start', reason: 'threshold' },
    ]))
    expect(going.state.compacting).toBe(true)
    const done = run(frames([
      { type: 'command_output', text: 'Server compacted. Tokens: 139785 → 28124 (saved 111661).' },
      { type: 'auto_compaction_end' },
      { type: 'command_output', text: '\x1B[2mServer compacted. Tokens: 702393 → 47168 (saved 655225).\x1B[0m\n' },
      { type: 'command_output', text: 'Snapcompacted. Tokens: 8192 → 4096.' },
      { type: 'command_output', text: 'Soft compacted. Tokens: 142644 -> 26543 (saved 116101).' },
      { type: 'command_output', text: 'Server compaction failed: timed out' },
    ]), going.state)
    expect(done.state.compacting).toBe(false)
    expect(done.state.notices).toEqual([])
    expect(done.state.commandOutput.map(o => o.text)).toEqual(['Share URL: https://example.org/s', 'Server compaction failed: timed out'])
    expect(done.effects).toContainEqual({ type: 'reload' })
    const failed = run(frames([{ type: 'auto_compaction_end', errorMessage: 'offline' }]), going.state)
    expect(failed.state.notices).toMatchObject([{ level: 'error', text: 'Compaction failed: offline' }])
  })

  test('dropped content reads its line from the session; nothing to drop is a notice, not a card', () => {
    const dropped = run(frames([{ type: 'command_output', text: 'Shaken: 2 tool results + 3 thinking blocks (~35820 tokens freed).' }]))
    expect(dropped.effects).toContainEqual({ type: 'sync' })
    expect(dropped.state).toMatchObject({ commandOutput: [], notices: [] })
    const none = run(frames([{ type: 'command_output', text: 'Nothing to shake.' }]))
    expect(none.state).toMatchObject({ commandOutput: [], notices: [{ level: 'info' }] })
  })

  test('`/compact` is answered at once and shows Compacting… until it ends, however it ends', () => {
    const going = run(frames([{ type: 'manual_compaction_start' }]))
    expect(going.state.compacting).toBe(true)
    expect(going.state.notices).toEqual([])
    const done = run(frames([{ type: 'manual_compaction_end', result: { summary: 'x' }, aborted: false }]), going.state)
    expect(done.state.compacting).toBe(false)
    expect(done.effects).toContainEqual({ type: 'reload' })
    // The context figures in the header and the live line are of before.
    expect(done.effects).toContainEqual({ type: 'refresh-state' })
    for (const end of [{ aborted: false, skipped: true, errorMessage: 'Nothing to compact' }, { aborted: false, errorMessage: 'model refused' }, { aborted: true }]) {
      const r = run(frames([{ type: 'manual_compaction_end', ...end }]), going.state)
      expect(r.state).toMatchObject({ compacting: false, notices: going.state.notices })
      expect(r.effects).not.toContainEqual({ type: 'reload' })
    }
  })

  test('a crash mid-turn ends in exited with nothing live, open or stale', () => {
    const r = run([
      ...started,
      ...framesOf('scenarios/crash-mid-turn.jsonl').map(frame => ({ type: 'frame', frame }) as SessionEvent),
      ...frames([{ type: 'auto_retry_start', attempt: 1, maxAttempts: 3, delayMs: 2000, errorMessage: 'overloaded' }, { type: 'auto_compaction_start', reason: 'threshold' }]),
      { type: 'exited', exit: 'omp exited (exit status: 1)' },
    ])
    expect(r.activities).toEqual(['starting', 'idle', 'streaming', 'exited'])
    expect(r.state).toMatchObject({ exit: 'omp exited (exit status: 1)', dialogs: [], retry: undefined, compacting: false, settled: true })
    expect(r.state.live.messages).toEqual([])
  })

  test('an agent that yields with background work is idle but not settled', () => {
    const scenario = framesOf('scenarios/background-work.jsonl')
    const settledAt = scenario.findIndex(f => f.type === 'session_settled')
    const before = run([...started, ...scenario.slice(0, settledAt).map(frame => ({ type: 'frame', frame }) as SessionEvent)])
    expect(before.state).toMatchObject({ activity: 'idle', settled: false })
    const after = run(frames([{ type: 'session_settled' }]), before.state)
    expect(after.state.settled).toBe(true)
    expect(after.effects).toEqual([{ type: 'refresh-state' }])
  })

  test('the to-do list follows get_state, then each todo result, and ignores a failed one', () => {
    const recorded = framesOf('recordings/omp-19.4.8-jobs-todos.jsonl')
    const replayed = run([...started, ...recorded.map(frame => ({ type: 'frame', frame }) as SessionEvent)])
    expect(replayed.state.todos).toEqual([{ name: 'Tasks', tasks: [{ content: 'first', status: 'completed' }, { content: 'second', status: 'completed' }] }])

    const info: SessionState = { sessionId: 's', isStreaming: false, isCompacting: false, todoPhases: [{ name: 'P', tasks: [{ content: 'a', status: 'in_progress' }] }] }
    const fromState = run([{ type: 'state', info }], replayed.state)
    expect(fromState.state.todos).toEqual(info.todoPhases!)
    const failed = run(frames([{ type: 'tool_execution_end', toolCallId: 'c', toolName: 'todo', isError: true, result: { content: [], details: { phases: [] } } }]), fromState.state)
    expect(failed.state.todos).toEqual(fromState.state.todos)
    // Changed outside the tool: shown at once, an emptied list too; one that can't be read is left.
    const outside = run(frames([{ type: 'todo_updated', phases: [{ name: 'P', tasks: [{ content: 'a', status: 'completed' }] }] }]), fromState.state)
    expect(outside.state.todos).toEqual([{ name: 'P', tasks: [{ content: 'a', status: 'completed' }] }])
    expect(run(frames([{ type: 'todo_updated', phases: [] }]), outside.state).state.todos).toEqual([])
    expect(run(frames([{ type: 'todo_updated' }]), outside.state).state.todos).toEqual(outside.state.todos)
    const older = run([{ type: 'state', info: { ...info, todoPhases: undefined } }], fromState.state)
    expect(older.state.todos).toEqual(fromState.state.todos)
    // A dropped task leaves the count; the current task is the one in progress, else the next.
    const phases: SessionCore['todos'] = [{ name: 'P', tasks: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'abandoned' }, { content: 'c', status: 'pending' }] }]
    expect(todoSummary(phases)).toEqual({ done: 1, total: 2, current: 'c', open: true })
  })

  test('jobs follow the bridge\'s pushes, without subagent jobs, and end with the process', () => {
    const job = (id: string, type: string, status: string) => ({ id, type, status, label: `${id} label`, startTime: 1000 })
    const push = (body: unknown) => ({ type: 'extension_ui_request', id: 'n', method: 'notify', message: `ompi-jobs:${JSON.stringify(body)}` })
    const r = run([...started, ...frames([push({ running: [job('sleep', 'bash', 'running'), job('Scout', 'task', 'running')], recent: [job('ls', 'bash', 'completed')] })])])
    expect(r.state.jobs.running.map(j => j.id)).toEqual(['sleep'])
    expect(r.state.jobs.recent.map(j => j.id)).toEqual(['ls'])
    expect(r.state.notices).toEqual([])
    const garbled = run(frames([{ type: 'extension_ui_request', id: 'n', method: 'notify', message: 'ompi-jobs:{nope' }]), r.state)
    expect(garbled.state.jobs).toEqual(r.state.jobs)
    const exited = run([{ type: 'exited' }], r.state)
    expect(exited.state.jobs).toEqual({ running: [], recent: r.state.jobs.recent })
  })

  test('a backgrounded command\'s last printed line comes from its updates after the call ended', () => {
    const r = run([...started, ...framesOf('recordings/omp-19.4.8-jobs-todos.jsonl').map(frame => ({ type: 'frame', frame }) as SessionEvent)])
    expect(r.state.jobLines).toEqual({ sleep: 'finished' })
  })

  test('start reports the host\'s activity unless frames already moved it', () => {
    expect(run([{ type: 'starting' }, { type: 'started', activity: 'streaming' }]).state.activity).toBe('streaming')
    const midStart = run([{ type: 'starting' }, ...frames([{ type: 'agent_start' }, { type: 'agent_end' }]), { type: 'started', activity: 'streaming' }])
    expect(midStart.state.activity).toBe('idle')
    expect(run([{ type: 'starting' }, { type: 'failed', message: 'omp is too old' }]).state).toMatchObject({ activity: 'exited', exit: 'omp is too old' })
    expect(run([...started, { type: 'exited' }, { type: 'starting' }]).state).toMatchObject({ activity: 'starting', exit: undefined })
  })

  test('an open dialog means waiting; cancel and answer close it; repeats are ignored', () => {
    const approval = { type: 'extension_ui_request', id: 'd1', method: 'select', title: 'Allow tool: bash', options: ['Approve', 'Deny'] }
    const r = run([...started, ...frames([{ type: 'agent_start' }, approval, approval])])
    expect(statusOf(r.state)).toBe('waiting')
    expect(r.state.dialogs).toHaveLength(1)
    expect(statusOf(run([{ type: 'answered', dialogId: 'd1' }], r.state).state)).toBe('streaming')
    expect(run(frames([{ type: 'extension_ui_request', id: 'c1', method: 'cancel', targetId: 'd1' }]), r.state).state.dialogs).toEqual([])
  })

  test('a plan proposed while planning is captured and the turn is stopped', () => {
    const proposed = {
      type: 'tool_execution_end',
      toolCallId: 't1',
      toolName: 'bash',
      result: { content: [], details: { toolCommands: [{ tool: 'propose', inner: { planFilePath: 'local://PLAN.md', title: 'Add caching' } }] } },
    }
    const toolStart = { type: 'tool_execution_start', toolCallId: 't1', toolName: 'bash', args: { command: 'propose add-caching' } }
    const planning = run([...started, { type: 'plan', enabled: true, planFilePath: 'local://PLAN.md' }, ...frames([{ type: 'agent_start' }, toolStart, proposed])])
    expect(planning.state.pendingPlan).toEqual({ planFilePath: 'local://PLAN.md', title: 'Add caching' })
    expect(planning.effects).toContainEqual({ type: 'abort' })
    expect(run(frames([{ type: 'agent_end' }]), planning.state).effects).toContainEqual({ type: 'find-plan' })

    const notPlanning = run([...started, ...frames([{ type: 'agent_start' }, toolStart, proposed])])
    expect(notPlanning.state.pendingPlan).toBeUndefined()
    expect(notPlanning.effects).not.toContainEqual({ type: 'abort' })
    expect(run([{ type: 'plan', enabled: false }], planning.state).state.pendingPlan).toBeUndefined()
  })

  test('bridge replies are routed, other notifications become capped notices', () => {
    const r = run([...started, ...frames([
      { type: 'extension_ui_request', id: 'n0', method: 'notify', message: 'ompi:{"req":"r1","ok":true}' },
      ...Array.from({ length: 8 }, (_, i) => ({ type: 'extension_ui_request', id: `n${i + 1}`, method: 'notify', message: `note ${i + 1}`, notifyType: 'warning' })),
      { type: 'notice', level: 'info', message: 'MCP server mounted' },
    ])])
    expect(r.effects).toContainEqual({ type: 'bridge-reply', message: 'ompi:{"req":"r1","ok":true}' })
    const guard = run(frames([{ type: 'extension_ui_request', id: 'g1', method: 'notify', message: 'ompi-access:{"scope":"yolo"}' }]), r.state)
    expect(guard.effects).toEqual([{ type: 'full-access' }])
    expect(guard.state.notices).toEqual(r.state.notices)
    expect(r.state.notices.map(n => n.text)).toEqual(['note 3', 'note 4', 'note 5', 'note 6', 'note 7', 'note 8'])
  })

  test('a sign-in page omp asks for is offered with its web address, never anything else', () => {
    const r = run([...started, ...frames([
      { type: 'extension_ui_request', id: 'u1', method: 'open_url', url: 'https://auth.example.com/device', launchUrl: 'https://auth.example.com/device?code=AB12', instructions: 'Enter code AB12' },
      { type: 'extension_ui_request', id: 'u2', method: 'open_url', url: 'file:///etc/passwd' },
    ])])
    expect(r.state.notices.map(n => [n.text, n.url])).toEqual([
      ['Enter code AB12', 'https://auth.example.com/device?code=AB12'],
      ['Open file:///etc/passwd to continue.', undefined],
    ])
  })

  test('a prompt shows at once and goes when its entry is synced, omp is done with it, or it failed', () => {
    const sent = run([...started, { type: 'prompted', text: 'hi' }]).state
    expect(sent.pendingPrompt).toEqual({ text: 'hi', images: [] })
    // Still shown while streaming, until the first turn's entries are on disk.
    const streaming = run(frames([{ type: 'agent_start' }]), sent).state
    expect(streaming.pendingPrompt?.text).toBe('hi')
    expect(run(frames([{ type: 'turn_end' }]), streaming).state.pendingPrompt).toBeUndefined()
    // A slash command never reaches the agent; prompt_result clears it.
    expect(run(frames([{ type: 'prompt_result', agentInvoked: false }]), sent).state.pendingPrompt).toBeUndefined()
    // A bridge op's reply and result in between are not the prompt's.
    const bridged = run(frames([{ type: 'extension_ui_request', id: 'u1', method: 'notify', message: 'ompi:{"req":"r1","ok":true}' }, { type: 'prompt_result', agentInvoked: false }]), sent).state
    expect(bridged).toMatchObject({ pendingPrompt: { text: 'hi' }, bridgeResults: 0 })
    expect(run([{ type: 'prompted' }], sent).state.pendingPrompt).toBeUndefined()
    expect(run([{ type: 'exited' }], sent).state.pendingPrompt).toBeUndefined()
  })

  test('a delta never mutates the previous state\'s live turn', () => {
    const before = run([...started, ...frames([{ type: 'agent_start' }, { type: 'message_update', messageId: 'm1', assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'Hel' } }])]).state
    const snapshot = JSON.stringify(before.live.messages)
    const after = run(frames([{ type: 'message_update', messageId: 'm1', assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'lo' } }]), before).state
    expect(JSON.stringify(before.live.messages)).toBe(snapshot)
    expect(after.live.messages[0]!.parts).toEqual([{ kind: 'text', text: 'Hello' }])
  })

  const text = (messageId: string, delta: string, contentIndex?: number) => ({ type: 'message_update', messageId, assistantMessageEvent: { type: 'text_delta', contentIndex, delta } })
  const toolStart = (id: string) => ({ type: 'tool_execution_start', toolCallId: id, toolName: 'bash', args: { command: 'ls' } })
  /** m1: thinking, text, two tool calls; m2: text. With an agent, a dialog and a status chip. */
  const busy = () => run([...started, ...frames([
    { type: 'agent_start' },
    { type: 'subagent_lifecycle', payload: { id: 'A', index: 0, agent: 'task', status: 'started' } },
    { type: 'extension_ui_request', id: 'd1', method: 'confirm', title: 'Continue?', message: 'Go on' },
    { type: 'extension_ui_request', id: 's1', method: 'setStatus', statusKey: 'git', statusText: 'main' },
    { type: 'message_update', messageId: 'm1', assistantMessageEvent: { type: 'thinking_delta', contentIndex: 0, delta: 'hm' } },
    text('m1', 'Hel', 1),
    toolStart('t1'),
    toolStart('t2'),
    text('m2', 'next', 0),
  ])]).state

  // The render contract: what a frame doesn't change keeps its identity, so it doesn't re-render.
  test('a text delta copies only the message and part it lands in', () => {
    const before = busy()
    const snapshot = JSON.stringify(before.live.messages)
    const after = run(frames([text('m1', 'lo', 1)]), before).state
    expect(JSON.stringify(before.live.messages)).toBe(snapshot)
    expect(after.live.messages[0]!.parts[1]).toEqual({ kind: 'text', text: 'Hello' })
    for (const k of ['agents', 'dialogs', 'statusChips', 'widgets', 'notices', 'commands'] as const) expect(after[k]).toBe(before[k])
    expect(after.agents.byId.A).toBeDefined()
    expect(after.dialogs).toHaveLength(1)
    expect(after.live.tools).toBe(before.live.tools)
    expect(after.live.messages[1]).toBe(before.live.messages[1]!)
    const [thinking, , t1, t2] = before.live.messages[0]!.parts
    expect(after.live.messages[0]!.parts).toEqual([thinking!, { kind: 'text', text: 'Hello' }, t1!, t2!])
    after.live.messages[0]!.parts.forEach((p, i) => i !== 1 && expect(p).toBe(before.live.messages[0]!.parts[i]!))
  })

  test('a tool update copies only its own call', () => {
    const before = busy()
    const after = run(frames([{ type: 'tool_execution_update', toolCallId: 't1', toolName: 'bash', partialResult: { content: [{ type: 'text', text: 'a' }] } }]), before).state
    const t1 = after.live.tools.get('t1')!
    expect(t1.result).toEqual({ content: [{ type: 'text', text: 'a' }] })
    expect(before.live.tools.get('t1')!.result).toBeUndefined()
    expect(after.live.tools.get('t2')).toBe(before.live.tools.get('t2')!)
    expect(after.live.messages[0]!.parts[2]).toEqual({ kind: 'tool', call: t1 })
    for (const i of [0, 1, 3]) expect(after.live.messages[0]!.parts[i]).toBe(before.live.messages[0]!.parts[i]!)
    expect(after.live.messages[1]).toBe(before.live.messages[1]!)
    expect(after.agents).toBe(before.agents)
  })

  // Guards against copying the whole turn per frame: that costs O(parts) allocations per delta,
  // about 650 ms here (bun, M-series) against ~7 ms for copying only what changed.
  test('10,000 deltas into a turn of 2,000 parts reduce quickly', () => {
    const build: unknown[] = [{ type: 'agent_start' }]
    for (let m = 0; m < 200; m++) build.push(text(`m${m}`, `message ${m}`, 0), ...Array.from({ length: 9 }, (_, i) => toolStart(`t${m}-${i}`)))
    let state = run([...started, ...frames(build)]).state
    const delta = parseFrame(text('last', 'x', 0))
    const t0 = performance.now()
    for (let i = 0; i < 10_000; i++) state = reduce(state, { type: 'frame', frame: delta, at: 0 }).state
    const ms = performance.now() - t0
    expect(state.live.messages.at(-1)!.parts).toEqual([{ kind: 'text', text: 'x'.repeat(10_000) }])
    expect(ms).toBeLessThan(250)
  })

  test('status chips, widgets and command output', () => {
    const r = run([...started, ...frames([
      { type: 'extension_ui_request', id: 's1', method: 'setStatus', statusKey: 'git', statusText: '\u001B[32mmain\u001B[0m' },
      { type: 'extension_ui_request', id: 'w1', method: 'setWidget', widgetKey: 'todo', widgetLines: ['1. tests'] },
      { type: 'extension_ui_request', id: 'w2', method: 'setWidget', widgetKey: 'autoresearch' },
      { type: 'command_output', text: 'compacted' },
    ])])
    expect(r.state.statusChips).toEqual({ git: 'main' })
    expect(r.state.widgets).toEqual({ todo: ['1. tests'] })
    expect(r.state.commandOutput.map(c => c.text)).toEqual(['compacted'])
    expect(run(frames([{ type: 'extension_ui_request', id: 's2', method: 'setStatus', statusKey: 'git' }]), r.state).state.statusChips).toEqual({})
  })

  test('the goal follows omp\'s frames and state; the Advisor\'s and Prewalk\'s changes ask for their state again', () => {
    const goal = { id: 'g1', objective: 'o', status: 'active', tokensUsed: 10, timeUsedSeconds: 1, createdAt: 1, updatedAt: 1 }
    let r = run([...started, ...frames([{ type: 'goal_updated', goal, state: { enabled: true, mode: 'active', goal } }])])
    expect(r.state.goal).toMatchObject({ status: 'active', tokensUsed: 10 })
    r = run([{ type: 'state', info: { sessionId: 's', isStreaming: false, isCompacting: false, goal: null } as SessionState }], r.state)
    expect(r.state.goal).toBeUndefined()
    r = run(frames([
      { type: 'command_output', text: 'Advisor enabled.' },
      { type: 'advisor_yielded' },
      { type: 'notice', level: 'info', message: 'Prewalk: armed for a/b — will switch at the first edit/write once the todo list exists.', source: 'prewalk' },
      { type: 'command_output', text: 'Prewalk on: switching to a/b at the next edit/write (todo-gated).' },
      { type: 'command_output', text: 'Advisor setting enabled, but no model is assigned to the \'advisor\' role.' },
    ]), r.state)
    expect(r.effects.filter(e => e.type === 'refresh-modes')).toHaveLength(5)
    expect(r.state.notices.map(n => n.text)).toEqual(['Prewalk: armed for a/b — will switch at the first edit/write once the todo list exists.'])
    expect(r.state.commandOutput).toEqual([])
  })
})
