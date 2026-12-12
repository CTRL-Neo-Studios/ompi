// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import { ciWatch } from './ci'
import type { ToolView } from './transcript'

const call = (name: string, op: string, details: Record<string, unknown>, status: ToolView['status'] = 'done'): ToolView =>
  ({ id: 't1', name, args: { op }, status, result: { content: [{ type: 'text', text: '' }], details } })

describe('CI watch cards', () => {
  test('a GitHub run being watched: jobs, the step in progress, a failed job\'s log tail', () => {
    const tail = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n') + '\n'
    const details = {
      repo: 'acme/app',
      runId: 812,
      watch: {
        mode: 'run',
        state: 'watching',
        repo: 'acme/app',
        branch: 'dev',
        headSha: '4f1c2d9e0b',
        pollCount: 3,
        run: {
          id: 812,
          workflowName: 'CI',
          status: 'in_progress',
          conclusion: null,
          branch: 'dev',
          jobs: [
            { id: 1, name: 'lint', status: 'completed', conclusion: 'success', durationSeconds: 41 },
            { id: 2, name: 'test', status: 'completed', conclusion: 'failure', durationSeconds: 123, steps: [
              { number: 1, name: 'Set up job', status: 'completed', conclusion: 'success' },
              { number: 2, name: 'bun test', status: 'completed', conclusion: 'failure' },
            ] },
            { id: 3, name: 'build', status: 'in_progress', conclusion: null, steps: [
              { number: 1, name: 'Set up job', status: 'completed', conclusion: 'success' },
              { number: 2, name: 'cargo build', status: 'in_progress', conclusion: null },
            ] },
            { id: 4, name: 'deploy', status: 'queued', conclusion: null },
          ],
        },
        failedLogs: [{ runId: 812, workflowName: 'CI', jobName: 'test', conclusion: 'failure', tail, available: true }],
      },
    }
    const w = ciWatch(call('github', 'run_watch', details, 'running'))!
    expect(w).toMatchObject({ title: 'CI · run #812 on dev', url: 'https://github.com/acme/app/actions/runs/812', live: true })
    expect(w.runs).toHaveLength(1)
    expect(w.runs[0]!.name).toBe('CI')
    expect(w.runs[0]!.jobs.map(j => [j.name, j.state, j.step])).toEqual([
      ['lint', 'passed', undefined],
      ['test', 'failed', 'bun test'],
      ['build', 'running', 'cargo build'],
      ['deploy', 'queued', undefined],
    ])
    expect(w.runs[0]!.jobs[0]!.durationMs).toBe(41000)
    const kept = w.runs[0]!.jobs[1]!.tail!.split('\n')
    expect(kept).toHaveLength(12)
    expect(kept.at(-1)).toBe('line 20')
  })

  test('a finished GitLab pipeline: stages as workflows, the result\'s link', () => {
    const details = {
      repo: 'acme/app',
      pipelineId: 4471,
      sourceUrl: 'https://gitlab.com/acme/app/-/pipelines/4471',
      watch: {
        repo: 'acme/app',
        pipelineId: 4471,
        status: 'failed',
        ref: 'main',
        headSha: '9a8b7c6d',
        url: 'https://gitlab.com/acme/app/-/pipelines/4471',
        state: 'completed',
        pollCount: 9,
        jobs: [
          { id: 10, name: 'lint', stage: 'test', status: 'success', durationSeconds: 12 },
          { id: 11, name: 'unit', stage: 'test', status: 'failed', allowFailure: false, durationSeconds: 80 },
          { id: 12, name: 'docker', stage: 'build', status: 'skipped' },
          { id: 13, name: 'review', stage: 'deploy', status: 'canceled' },
        ],
        failedLogs: [{ pipelineId: 4471, jobId: 11, jobName: 'unit', stage: 'test', status: 'failed', tail: 'FAIL src/a.test.ts\nexpected 4 to be 5', available: true }],
      },
    }
    const w = ciWatch(call('gitlab', 'pipeline_watch', details))!
    expect(w).toMatchObject({ title: 'Pipeline #4471 on main', url: 'https://gitlab.com/acme/app/-/pipelines/4471', live: false })
    expect(w.runs.map(r => [r.name, r.jobs.map(j => j.state)])).toEqual([
      ['test', ['passed', 'failed']],
      ['build', ['skipped']],
      ['deploy', ['cancelled']],
    ])
    expect(w.runs[0]!.jobs[1]!.tail).toBe('FAIL src/a.test.ts\nexpected 4 to be 5')
    expect(w.runs[0]!.jobs[0]!.tail).toBeUndefined()
  })

  test('a commit watch with no runs yet, and calls that aren\'t watches', () => {
    expect(ciWatch(call('github', 'run_watch', { watch: { mode: 'commit', state: 'watching', repo: 'acme/app', branch: 'dev', headSha: '4f1c2d9e0b', runs: [], failedLogs: [] } }, 'running')))
      .toEqual({ title: 'CI · 4f1c2d9 on dev', url: undefined, live: true, runs: [] })
    expect(ciWatch(call('github', 'pr_view', { repo: 'acme/app' }))).toBeUndefined()
    expect(ciWatch({ id: 't', name: 'github', args: { op: 'run_watch' }, status: 'running' })).toBeUndefined()
  })
})
