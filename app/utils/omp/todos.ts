// The agent's to-do list (plans/JOBS-TODOS.md). omp sends the whole list each time: in
// `get_state.todoPhases`, and as `details.phases` on every `todo` tool result.
import { z } from 'zod'

export const TodoPhase = z.object({
  name: z.string().catch(''),
  tasks: z.array(z.object({
    content: z.string(),
    // omp 19.4: pending, in_progress, completed, abandoned. A newer state reads as pending.
    status: z.enum(['pending', 'in_progress', 'completed', 'abandoned']).catch('pending'),
    details: z.string().optional().catch(undefined),
  })).catch([]),
})
export type TodoPhase = z.infer<typeof TodoPhase>
export type TodoTask = TodoPhase['tasks'][number]

const Phases = z.object({ phases: z.array(TodoPhase) })

/** The list a `todo` tool result carries, if it carries one. */
export const todosOf = (details: unknown): TodoPhase[] | undefined => Phases.safeParse(details).data?.phases

export interface TodoSummary {
  done: number
  total: number
  /** The task in progress, else the next one waiting. */
  current?: string
  /** Some task is still waiting or in progress. */
  open: boolean
}

/** Abandoned tasks count as neither done nor open: they leave the total. */
export function todoSummary(phases: readonly TodoPhase[]): TodoSummary {
  const tasks = phases.flatMap(p => p.tasks).filter(t => t.status !== 'abandoned')
  const done = tasks.filter(t => t.status === 'completed').length
  const current = (tasks.find(t => t.status === 'in_progress') ?? tasks.find(t => t.status === 'pending'))?.content
  return { done, total: tasks.length, current, open: done < tasks.length }
}
