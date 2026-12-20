import { expect, test } from 'bun:test'
import { ref } from 'vue'
import { liveParts } from './live-line'
import type { Entry } from './schema'
import { createTodoEditor } from './todo-edit'
import { todoSummary } from './todos'
import type { TodoPhase } from './todos'

const phases = (content: string, status: TodoPhase['tasks'][number]['status'] = 'pending') => [{ name: 'Work', tasks: [{ content, status }] }]
const entry = (id: string, parentId: string | null = null): Entry => ({ id, parentId, timestamp: '', type: 'message', message: { role: 'user', content: id } })

function session(initial: unknown) {
  const state = {
    sessionId: 'first', isStreaming: false, isCompacting: false, isSettled: true,
    hasPendingAsyncWork: false, queuedMessageCount: 0, todoPhases: initial,
  }
  const path: Entry[] = []
  let loaded: Entry[] = []
  const writes: unknown[] = []
  const controlBusy = ref(false)
  const idle = ref(true)
  const live: { phases: TodoPhase[], afterWrite?: () => void } = { phases: [] }
  const editor = createTodoEditor({
    controlBusy,
    idle: () => idle.value,
    sessionId: () => 'first',
    path: () => loaded,
    leafId: () => loaded.at(-1)?.id ?? null,
    async syncEntries() {
      loaded = path.slice()
    },
    async request(command) {
      if ('type' in command && command.type === 'get_state') return state
      if (!('type' in command) || command.type !== 'set_todos' || !('phases' in command)) throw new Error('Unexpected operation')
      writes.push(command.phases)
      state.todoPhases = command.phases
      path.push({ id: `write${writes.length}`, parentId: path.at(-1)?.id ?? null, timestamp: '', type: 'custom', customType: 'user_todo_edit', data: { phases: command.phases } })
      live.afterWrite?.()
      return { todoPhases: command.phases }
    },
    apply(updated) {
      live.phases = updated
    },
  })
  return { editor, state, path, writes, live, idle, controlBusy }
}

test('pre-prompt list, duplicate names, reorder and statuses survive saving and reopening', async () => {
  const { editor, writes, live } = session([])
  await editor.open()
  const first = editor.draft.value![0]!
  first.name = 'Same'
  first.tasks[0]!.content = 'Duplicate'
  first.tasks.push(editor.task('Duplicate', 'completed'))
  first.tasks.reverse()
  editor.draft.value!.unshift(editor.phase('Same', [editor.task('Active', 'in_progress'), editor.task('Drop', 'abandoned')]))
  await Promise.all([editor.save(), editor.save()])
  expect(writes).toEqual([[
    { name: 'Same', tasks: [{ content: 'Active', status: 'in_progress' }, { content: 'Drop', status: 'abandoned' }] },
    { name: 'Same', tasks: [{ content: 'Duplicate', status: 'completed' }, { content: 'Duplicate', status: 'pending' }] },
  ]])
  expect(liveParts({ changed: 0, todo: todoSummary(live.phases) })).toEqual([{ kind: 'todo', text: '1 of 3 done' }])
  expect(editor.draft.value).toBeUndefined()
  await editor.open()
  expect(editor.draft.value![1]!.tasks.map(t => t.status)).toEqual(['completed', 'pending'])
  editor.cancel()
  expect(editor.draft.value).toBeUndefined()
})

test('an all-abandoned list remains editable; empty replacement requires consent', async () => {
  const { editor, writes, live } = session(phases('Old', 'abandoned'))
  await editor.open()
  expect(editor.draft.value![0]!.tasks[0]!.status).toBe('abandoned')
  editor.draft.value!.splice(0)
  await editor.save()
  expect(writes).toEqual([])
  await editor.save(true)
  expect(writes).toEqual([[]])
  expect(liveParts({ changed: 0, todo: todoSummary(live.phases) })).toEqual([])
})

test('metadata in raw state or stripped by omp on reopen requires explicit loss consent', async () => {
  const notes = [{ name: 'Work', tasks: [{ content: 'Old', status: 'pending', details: 'scope', notes: ['retain'] }] }]
  for (const source of ['state', 'tool', 'custom']) {
    const { editor, path, writes } = session(source === 'state' ? notes : phases('Old'))
    const base = { id: 'a', parentId: null, timestamp: '' }
    if (source === 'tool') path.push({ ...base, type: 'message', message: { role: 'toolResult', toolName: 'todo', toolCallId: 'tool', isError: false, content: [], details: { phases: notes } } })
    if (source === 'custom') path.push({ ...base, type: 'custom', customType: 'user_todo_edit', data: { phases: notes } })
    await editor.open()
    editor.draft.value![0]!.tasks[0]!.content = 'New'
    await editor.save()
    expect(writes).toEqual([])
    await editor.save(true)
    expect(writes).toEqual([phases('New')])
    await editor.open()
    expect(editor.base.value?.loss).toBe(false)
  }
})

test('invalid raw fields never become writable pending or empty rows, even after drafting', async () => {
  const unknown = [{ name: 'Work', tasks: [{ content: 'Unknown', status: 'paused' }] }]
  for (const raw of [undefined, {}, [{ name: 'Work' }], [{ name: 'Work', tasks: [{ status: 'pending' }] }], unknown]) {
    const { editor, state, writes } = session(raw)
    await editor.open()
    expect(editor.error.value).toContain('malformed')
    expect(editor.draft.value).toBeUndefined()
    state.todoPhases = phases('OK')
    await editor.open()
    state.todoPhases = raw
    await editor.save(true)
    expect(writes).toEqual([])
    expect(editor.draft.value![0]!.tasks[0]!.content).toBe('OK')
  }
})

test('draft mid-turn; appended messages stay on branch, busy snapshots cannot write', async () => {
  const { editor, path, idle, state, writes } = session(phases('Old'))
  path.push(entry('parent'))
  idle.value = false
  await editor.open()
  editor.draft.value![0]!.tasks[0]!.content = 'New'
  await editor.save()
  idle.value = true
  state.isSettled = false
  await editor.save()
  state.isSettled = true
  state.hasPendingAsyncWork = true
  await editor.save()
  expect(writes).toEqual([])
  path.push(entry('reply', 'parent'))
  state.hasPendingAsyncWork = false
  await editor.save()
  expect(writes).toEqual([phases('New')])
})

test('a session switch, diverged path or explicit move while checking cancels the write', async () => {
  for (const change of ['session', 'path', 'navigation']) {
    const { editor, path, state, writes, controlBusy } = session(phases('Original'))
    path.push(entry('parent'))
    await editor.open()
    editor.draft.value![0]!.tasks[0]!.content = 'Keep me'
    if (change === 'path') path.splice(0, 1, entry('sibling'))
    const saving = editor.save()
    expect(controlBusy.value).toBe(true)
    if (change === 'session') state.sessionId = 'another'
    if (change === 'navigation') editor.branchChanged()
    await saving
    expect(writes).toEqual([])
    expect(editor.error.value).toContain('branch changed')
    expect(editor.draft.value![0]!.tasks[0]!.content).toBe('Keep me')
    expect(controlBusy.value).toBe(false)
  }
})

test('review keeps edits separate; a second change forces review again, then reload discards the draft', async () => {
  const { editor, state, writes } = session(phases('Old'))
  await editor.open()
  editor.draft.value![0]!.tasks[0]!.content = 'Mine'
  state.todoPhases = phases('Agent')
  await editor.save()
  await editor.save(true)
  expect(editor.latest.value?.phases).toEqual(phases('Agent'))
  editor.review()
  expect(editor.draft.value![0]!.tasks[0]!.content).toBe('Mine')
  state.todoPhases = phases('Another edit')
  await editor.save()
  expect(editor.conflict.value).toBe(true)
  editor.reload()
  expect(editor.draft.value![0]!.tasks[0]!.content).toBe('Another edit')
  expect(writes).toEqual([])
})

test('a notes-only change requires review and new consent before a reconciled save', async () => {
  const { editor, state, writes } = session(phases('Old'))
  await editor.open()
  editor.draft.value![0]!.tasks[0]!.content = 'Mine'
  state.todoPhases = [{ name: 'Work', tasks: [{ content: 'Old', status: 'pending', notes: ['New note'] }] }]
  await editor.save()
  expect(editor.conflict.value).toBe(true)
  editor.review()
  await editor.save()
  expect(writes).toEqual([])
  editor.draft.value![0]!.tasks[0]!.content = 'Mine · New note'
  await editor.save(true)
  expect(writes).toEqual([phases('Mine · New note')])
})

test('an ambiguous failure is never retried; post-write divergence updates the live list without losing edits', async () => {
  for (const fail of [true, false]) {
    const { editor, state, live, writes, controlBusy } = session(phases('Original'))
    await editor.open()
    editor.draft.value![0]!.tasks[0]!.content = 'Draft'
    live.afterWrite = () => {
      if (fail) throw new Error('timeout')
      state.todoPhases = phases('Later', 'completed')
    }
    await editor.save()
    expect(editor.error.value).toContain(fail ? 'timeout' : 'differs')
    expect(editor.draft.value![0]!.tasks[0]!.content).toBe('Draft')
    expect(controlBusy.value).toBe(false)
    expect(editor.conflict.value).toBe(true)
    await editor.save()
    expect(writes).toEqual([phases('Draft')])
    expect(state.todoPhases).toEqual(live.phases)
  }
})
