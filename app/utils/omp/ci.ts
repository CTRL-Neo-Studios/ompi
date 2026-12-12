// A CI watch as a card (plans/W44-watching.md §3.8): omp's `github` `run_watch` and `gitlab`
// `pipeline_watch` put `details.watch` on every partial result and on the last one; this turns
// either into workflows, their jobs and the logs of the ones that failed.
import type { ToolView } from './transcript'

export type CiState = 'queued' | 'running' | 'passed' | 'failed' | 'skipped' | 'cancelled'
export interface CiJob {
  name: string
  state: CiState
  durationMs?: number
  /** The step in progress, or the one that failed. GitHub only. */
  step?: string
  /** The last lines of a failed job's log. */
  tail?: string
}
export interface CiRun { name: string, jobs: CiJob[] }
export interface CiWatch {
  title: string
  url?: string
  /** Still being watched: omp polls until the run ends. */
  live: boolean
  runs: CiRun[]
}

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? v as Rec : undefined)
const recs = (v: unknown): Rec[] => (Array.isArray(v) ? v.map(rec).filter(r => r !== undefined) : [])
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const ms = (seconds: unknown) => (num(seconds) === undefined ? undefined : num(seconds)! * 1000)

const TAIL_LINES = 12
const lastLines = (t: unknown) => str(t)?.replace(/\n+$/, '').split('\n').slice(-TAIL_LINES).join('\n')

/** GitHub's `status` and `conclusion`, as one state. */
function githubState(status: unknown, conclusion: unknown): CiState {
  const s = str(status)?.toLowerCase()
  if (s === 'in_progress') return 'running'
  if (s !== 'completed') return 'queued'
  const c = str(conclusion)?.toLowerCase()
  return c === 'success' ? 'passed' : c === 'cancelled' ? 'cancelled' : c === 'skipped' || c === 'neutral' || c === 'stale' ? 'skipped' : 'failed'
}

/** GitLab's job `status`, as one state. */
function gitlabState(status: unknown): CiState {
  const s = str(status)?.toLowerCase()
  if (s === 'running' || s === 'preparing') return 'running'
  if (s === 'success') return 'passed'
  if (s === 'failed') return 'failed'
  if (s === 'canceled' || s === 'canceling') return 'cancelled'
  if (s === 'skipped' || s === 'manual') return 'skipped'
  return 'queued'
}

/** The CI watch a call carries, or undefined when it isn't one. */
export function ciWatch(call: ToolView): CiWatch | undefined {
  const details = rec(call.result?.details)
  const w = rec(details?.watch)
  if (!w) return undefined
  const live = str(w.state) === 'watching' || call.status === 'running'
  const logs = recs(w.failedLogs)
  const sourceUrl = str(details?.sourceUrl)

  if (call.name === 'github') {
    const repo = str(w.repo)
    const runs = w.mode === 'run' ? recs([w.run]) : recs(w.runs)
    const one = runs.length === 1 ? runs[0] : undefined
    const id = num(one?.id)
    const branch = str(w.branch) ?? str(one?.branch)
    const sha = str(w.headSha)?.slice(0, 7)
    const what = w.mode === 'run' && id !== undefined ? `run #${id}` : sha ?? 'run'
    return {
      // omp writes a repo as `owner/repo`, or `host/owner/repo` off github.com.
      url: sourceUrl ?? str(one?.url) ?? (repo && id !== undefined ? `https://${repo.split('/').length === 3 ? repo : `github.com/${repo}`}/actions/runs/${id}` : undefined),
      title: `CI · ${what}${branch ? ` on ${branch}` : ''}`,
      live,
      runs: runs.map(r => ({
        name: str(r.workflowName) ?? str(r.displayTitle) ?? `Run ${num(r.id) ?? ''}`.trim(),
        jobs: recs(r.jobs).map((j) => {
          const steps = recs(j.steps)
          const step = steps.find(s => str(s.status) === 'in_progress') ?? steps.find(s => githubState(s.status, s.conclusion) === 'failed')
          const log = logs.find(l => str(l.jobName) === str(j.name) && (l.runId === undefined || l.runId === r.id))
          return { name: str(j.name) ?? 'job', state: githubState(j.status, j.conclusion), durationMs: ms(j.durationSeconds), step: str(step?.name), tail: lastLines(log?.tail) }
        }),
      })),
    }
  }

  if (call.name === 'gitlab') {
    // GitLab has no workflows: a pipeline's stages stand for them, in the order its jobs come.
    const stages = new Map<string, CiJob[]>()
    for (const j of recs(w.jobs)) {
      const stage = str(j.stage) ?? 'jobs'
      const log = logs.find(l => (num(j.id) !== undefined && l.jobId === j.id) || str(l.jobName) === str(j.name))
      const job: CiJob = { name: str(j.name) ?? 'job', state: gitlabState(j.status), durationMs: ms(j.durationSeconds), tail: lastLines(log?.tail) }
      stages.set(stage, [...stages.get(stage) ?? [], job])
    }
    const id = num(w.pipelineId)
    const ref = str(w.ref)
    return {
      title: `Pipeline${id !== undefined ? ` #${id}` : ''}${ref ? ` on ${ref}` : ''}`,
      url: sourceUrl ?? str(w.url),
      live,
      runs: [...stages].map(([name, jobs]) => ({ name, jobs })),
    }
  }
  return undefined
}
