// A to-do edit belongs to the session, not to a mount of its details panel.
import { computed, ref, shallowRef } from 'vue'
import type { Ref } from 'vue'
import { z } from 'zod'
import { errorText } from '../background'
import type { Entry } from './schema'
import type { TodoPhase } from './todos'

// The display parser repairs unknown statuses and missing fields. Never write those repairs back.
const Task = z.object({ content: z.string(), status: z.enum(['pending', 'in_progress', 'completed', 'abandoned']) })
const Payload = z.array(z.object({ name: z.string(), tasks: z.array(Task) }))
const List = z.array(z.looseObject({ name: z.string(), tasks: z.array(z.looseObject(Task.shape)) }))
const Reply = z.object({ todoPhases: z.unknown() })
const State = Reply.extend({
  sessionId: z.string(),
  isStreaming: z.boolean(),
  isCompacting: z.boolean(),
  isSettled: z.boolean(),
  hasPendingAsyncWork: z.boolean(),
  queuedMessageCount: z.number(),
})

function list(raw: unknown) {
  const result = List.safeParse(raw)
  if (!result.success) throw new Error('This list has an unknown task status or malformed data. It can’t be replaced safely.')
  return result.data
}

// Some versions strip notes and details even from get_state. Look at the current branch's
// last write too, never a view, a failed call, or an older list with similar task text.
function recorded(path: readonly Entry[]) {
  for (let i = path.length - 1; i >= 0; i--) {
    const e = path[i]!
    if (e.type === 'custom' && e.customType === 'user_todo_edit') return list(e.data.phases)
    if (e.type !== 'message') continue
    const m = e.message
    if (m.role === 'toolResult' && m.toolName === 'todo' && !m.isError && m.details?.op !== 'view' && m.details?.phases !== undefined) return list(m.details.phases)
  }
}

const extras = (phases: z.infer<typeof List>) => phases.some(p => Object.keys(p).length > 2 || p.tasks.some(t => Object.keys(t).length > 2))

interface Snapshot {
  phases: z.infer<typeof List>
  hidden?: z.infer<typeof List>
  loss: boolean
  fingerprint: string
}

interface DraftPhase {
  key: number
  name: string
  tasks: (z.infer<typeof Task> & { key: number })[]
}

function snapshot(raw: unknown, path: readonly Entry[]): Snapshot {
  const phases = list(raw)
  const previous = recorded(path)
  const hidden = previous && extras(previous) ? previous : undefined
  return { phases, hidden, loss: !!hidden || extras(phases), fingerprint: JSON.stringify([phases, hidden]) }
}

interface TodoHost {
  controlBusy: Ref<boolean>
  idle: () => boolean
  sessionId: () => string | undefined
  request: (command: object) => Promise<unknown>
  syncEntries: () => Promise<void>
  path: () => readonly Entry[]
  leafId: () => string | null
  apply: (phases: TodoPhase[]) => void
}

const moved = 'The session or branch changed. This draft belongs to the previous branch. Copy any edits you need before cancelling.'
const working = 'Wait until omp finishes its work before saving.'

export function createTodoEditor(host: TodoHost) {
  // Render keys live only in the draft. Equal task text and phase names are valid.
  let key = 0
  const task = (content = '', status: z.infer<typeof Task>['status'] = 'pending') => ({ key: ++key, content, status })
  const phase = (name = '', tasks = [task()]) => ({ key: ++key, name, tasks })
  const draft = ref<DraftPhase[]>()
  const base = shallowRef<Snapshot>()
  const latest = shallowRef<Snapshot>()
  const conflict = computed(() => !!latest.value && latest.value !== base.value)
  const busy = ref(false)
  const error = ref('')
  const revision = ref(0)
  let origin: { session: string, revision: number, leaf: string | null } | undefined
  const detached = computed(() => !!draft.value && !!origin && (origin.revision !== revision.value || origin.session !== host.sessionId()))
  const empty = computed(() => !draft.value?.some(p => p.tasks.length))
  const invalid = computed(() => draft.value?.some(p => !p.name.trim() || p.tasks.some(t => !t.content.trim())))
  const blocked = computed(() => {
    if (detached.value) return moved
    if (conflict.value) return 'Review the changed list before saving.'
    if (invalid.value) return 'Give each phase and task a name.'
    if (!host.idle() || host.controlBusy.value) return working
    return ''
  })

  function reset() {
    origin = undefined
    draft.value = base.value = latest.value = undefined
    error.value = ''
  }

  function load(s: Snapshot) {
    base.value = s
    latest.value = undefined
    draft.value = s.phases.map(p => phase(p.name, p.tasks.map(t => task(t.content, t.status))))
    error.value = ''
  }

  function checkBranch(session: string, expected: number) {
    if (expected !== revision.value || session !== host.sessionId()) throw new Error(moved)
    // A growing transcript isn't a switch: its original tip stays on the active path.
    const leaf = origin?.leaf
    if (leaf && leaf !== host.leafId() && !host.path().some(e => e.id === leaf)) {
      revision.value++
      throw new Error(moved)
    }
  }

  async function read(session: string, expected: number, beforeWrite = false) {
    await host.syncEntries()
    checkBranch(session, expected)
    const state = State.safeParse(await host.request({ type: 'get_state' }))
    checkBranch(session, expected)
    if (!state.success) throw new Error('omp didn’t return enough information to edit this list safely.')
    const s = state.data
    if (s.sessionId !== session) {
      revision.value++
      throw new Error(moved)
    }
    if (beforeWrite && (!s.isSettled || s.isStreaming || s.isCompacting || s.hasPendingAsyncWork || s.queuedMessageCount !== 0 || !host.idle())) throw new Error(working)
    const result = snapshot(s.todoPhases, host.path())
    if (host.idle()) host.apply(result.phases)
    return result
  }

  async function open() {
    const session = host.sessionId()
    if (!session || busy.value || draft.value || host.controlBusy.value) return
    busy.value = true
    error.value = ''
    const expected = revision.value
    try {
      const current = await read(session, expected)
      checkBranch(session, expected)
      origin = { session, revision: expected, leaf: host.leafId() }
      load(current)
      if (!current.phases.length) draft.value = [phase('Todos')]
    }
    catch (e) {
      error.value = errorText(e)
    }
    finally {
      busy.value = false
    }
  }

  async function save(confirmed = false) {
    if (busy.value || !draft.value || !base.value || !origin || blocked.value || ((empty.value || base.value.loss) && !confirmed)) return
    const payload = Payload.safeParse(draft.value)
    if (!payload.success) {
      error.value = 'Check the task names and statuses before saving.'
      return
    }
    const { session, revision: expected } = origin
    busy.value = host.controlBusy.value = true
    error.value = ''
    let attempted = false
    try {
      const current = await read(session, expected, true)
      if (current.fingerprint !== base.value.fingerprint) {
        latest.value = current
        return
      }
      checkBranch(session, expected)
      if (!host.idle()) throw new Error(working)
      attempted = true
      let saved: z.infer<typeof List> | undefined
      let failure: unknown
      try {
        const reply = await host.request({ type: 'set_todos', phases: payload.data })
        saved = list(Reply.safeParse(reply).data?.todoPhases)
      }
      catch (e) {
        failure = e
      }
      checkBranch(session, expected)
      if (saved && host.idle()) host.apply(saved)
      // No compare-and-set. Even a timeout can mean the write landed; read, never retry.
      const after = await read(session, expected)
      checkBranch(session, expected)
      if (!saved) {
        if (after.fingerprint !== current.fingerprint) latest.value = after
        throw failure
      }
      const wanted = JSON.stringify(payload.data)
      if (after.loss || JSON.stringify(saved) !== wanted || JSON.stringify(after.phases) !== wanted) {
        latest.value = after
        error.value = 'omp’s list differs from what you saved. Your draft is still here.'
        return
      }
      reset()
    }
    catch (e) {
      error.value = attempted ? `Couldn’t confirm the save. Your draft is still here. ${errorText(e)}` : errorText(e)
    }
    finally {
      busy.value = host.controlBusy.value = false
    }
  }

  return {
    draft, base, latest, conflict, busy, error, empty, blocked, detached, task, phase, open, save,
    branchChanged() {
      revision.value++
    },
    cancel() {
      if (!busy.value) reset()
    },
    reload() {
      if (!busy.value && latest.value && !detached.value) load(latest.value)
    },
    review() {
      if (!busy.value && latest.value && !detached.value) {
        base.value = latest.value
        error.value = ''
      }
    },
  }
}
