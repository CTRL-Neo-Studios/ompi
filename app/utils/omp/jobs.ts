// Background jobs (plans/JOBS-TODOS.md §3.2). omp's RPC has no job list; the bridge sends
// `getAsyncJobSnapshot()` as `ompi-jobs:<JSON>` when it changes, and answers the `jobs` op with
// the same shape. A backgrounded `bash` call also keeps sending `tool_execution_update` frames
// after it ends, with `details.async.jobId` and its output so far: that gives its latest line.
import { z } from 'zod'
import type { ToolResult } from './schema'
import type { AgentStatus } from './agents'

export const JOBS_PREFIX = 'ompi-jobs:'

const Job = z.object({
  id: z.string(),
  type: z.string().catch('job'),
  // omp 19.4: running, completed, failed, cancelled.
  status: z.string().catch('running'),
  label: z.string().catch(''),
  intent: z.string().optional().catch(undefined),
  caption: z.string().optional().catch(undefined),
  startTime: z.number(),
  endTime: z.number().optional().catch(undefined),
  completionPercent: z.number().optional().catch(undefined),
})
export type Job = z.infer<typeof Job>

export const Jobs = z.object({ running: z.array(Job).catch([]), recent: z.array(Job).catch([]) })
export type Jobs = z.infer<typeof Jobs>

/** The snapshot an `ompi-jobs:` notify carries. Subagent jobs (`task`) are left out: the
 *  Agents list already shows them, with more. */
export function jobsOf(body: unknown): Jobs | undefined {
  const jobs = Jobs.safeParse(body).data
  return jobs && { running: jobs.running.filter(j => j.type !== 'task'), recent: jobs.recent.filter(j => j.type !== 'task') }
}

/** A backgrounded call's update: its job and the last line it printed. omp's own notes on the
 *  output (`[took 5.08s]`, `[cancelled]`) are not the command's; an update with nothing new
 *  printed keeps the line already shown. */
export function jobOutput(result: ToolResult): { jobId: string, line: string } | undefined {
  const async = result.details?.async as { jobId?: unknown } | undefined
  if (typeof async?.jobId !== 'string') return undefined
  const text = result.content.map(b => (b.type === 'text' ? b.text : '')).join('')
  const line = text.split('\n').map(l => l.trim()).filter(l => l && !/^\[.*\]$/.test(l)).at(-1)
  return line ? { jobId: async.jobId, line } : undefined
}

/** What a job is for: the model's words when it gave them, else omp's label (the command). */
export const jobTitle = (j: Job): string => j.intent || j.label || j.id

const GLYPHS: Record<string, AgentStatus> = { running: 'running', completed: 'completed', failed: 'failed', cancelled: 'aborted' }
/** A job's status as the agents' glyph shows it. */
export const jobGlyph = (j: { status: string }): AgentStatus => GLYPHS[j.status] ?? 'ended'

/** How long a job ran, or has run so far; undefined for a settled job omp gave no end for. */
export const jobMs = (j: Job, now: number): number | undefined =>
  j.endTime ? j.endTime - j.startTime : j.status === 'running' ? now - j.startTime : undefined
