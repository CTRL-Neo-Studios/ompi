// bun test app/utils/omp/live-line.test.ts
import { describe, expect, test } from 'bun:test'
import { liveParts } from './live-line'

const todo = (done: number, total: number) => ({ done, total, open: done < total, current: 'x' })

describe('live line', () => {
  test('nothing live, nothing shown: finished to-dos, no changes, context far from compacting', () => {
    expect(liveParts({ todo: todo(8, 8), changed: 0, jobs: 0, context: { percent: 12, compactAt: 70 } })).toEqual([])
  })

  test('everything true shows, in a fixed order, agents no longer hiding the to-do', () => {
    const parts = liveParts({ context: { percent: 61, compactAt: 70 }, changed: 1, jobs: 2, todo: todo(5, 8), agents: { running: 1, total: 3 }, git: 'Pushing dev' })
    expect(parts.map(p => p.text)).toEqual(['Pushing dev', '1 of 3 agents running', '5 of 8 done', '2 jobs running', '1 file changed', 'Context 61%, compacts at 70%'])
  })

  test('compaction takes the context slot once, ahead of jobs, even without a usage reading', () => {
    const active = { changed: 0, jobs: 1, compacting: true }
    const lines = ['Compacting context…', '1 job running']
    expect(liveParts(active).map(p => p.text)).toEqual(lines)
    expect(liveParts({ ...active, context: { percent: 96 } }).map(p => p.text)).toEqual(lines)
  })

  test('waiting to make room takes the context slot', () => {
    expect(liveParts({ changed: 1, room: true, context: { percent: 96 } }).map(p => p.kind)).toEqual(['changes', 'room'])
  })

  test('context counts from ten points before the compaction point, or from 85% without one', () => {
    expect(liveParts({ changed: 0, context: { percent: 59, compactAt: 70 } })).toEqual([])
    expect(liveParts({ changed: 0, context: { percent: 60, compactAt: 70 } })).toHaveLength(1)
    expect(liveParts({ changed: 0, context: { percent: 84 } })).toEqual([])
    expect(liveParts({ changed: 0, context: { percent: 85 } })).toEqual([{ kind: 'context', text: 'Context 85%' }])
  })

  test('a terminal command the user can\'t see: waiting for input comes first, running after the jobs', () => {
    expect(liveParts({ changed: 1, jobs: 1, terminal: { name: 'bun', waiting: false } }).map(p => p.text)).toEqual(['1 job running', 'Terminal · bun', '1 file changed'])
    expect(liveParts({ changed: 0, git: 'Pushing dev', terminal: { name: 'npm', waiting: true } }).map(p => p.text)).toEqual(['Terminal waits for input', 'Pushing dev'])
  })

  test('messages waiting to be sent later say how many and when the next goes', () => {
    expect(liveParts({ changed: 0, scheduled: { count: 1, next: '14:05' } }).map(p => p.text)).toEqual(['1 message at 14:05'])
    expect(liveParts({ changed: 0, scheduled: { count: 3, next: '9:00' } }).map(p => p.text)).toEqual(['3 messages, the next at 9:00'])
    expect(liveParts({ changed: 0, scheduled: { count: 0, next: '' } })).toEqual([])
  })

  test('a goal and a loop come before the work they are made of', () => {
    expect(liveParts({ changed: 1, jobs: 1, git: 'Pushing dev', goal: 'Goal · 1k tokens · 1m', loop: 'Loop · round 2 of 5' }).map(p => p.kind)).toEqual(['goal', 'loop', 'git', 'jobs', 'changes'])
  })

  test('running services say how many, after the jobs', () => {
    expect(liveParts({ changed: 0, jobs: 1, services: 2 }).map(p => p.text)).toEqual(['1 job running', '2 services running'])
  })
})
