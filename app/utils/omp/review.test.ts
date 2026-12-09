// bun test app/utils/omp/review.test.ts
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEntries } from './schema'
import { buildItems, buildTree } from './transcript'
import { findingPlace, fixPrompt, reviewHead, reviewOf, taskOutputs } from './review'

const yields = (...items: [unknown, unknown][]) => ({ yield: items.map(([type, data]) => ({ type, status: 'success', data })) })
const row = (id: string, status: string, extracted?: unknown, agent = 'reviewer') => ({ id, agent, status, extractedToolData: extracted })
const finding = (title: string, priority: unknown, line: number) => ({ title, body: `${title}.`, priority, confidence: 0.9, file_path: 'a.js', line_start: line, line_end: line })

describe('review', () => {
  test('a recorded /review: its task call carries the verdict and both planted bugs', () => {
    // omp 19.4.9 with task.structured on (plans/W17-review.md §6), its message entries and the
    // job_result, linked one after another (the other entries were left out of the recording).
    const raw = JSON.parse(readFileSync(join(import.meta.dir, '../../../test/recordings/omp-19.4.9-review.json'), 'utf8')) as Record<string, unknown>[]
    const linked = raw.map((e, i) => ({ ...e, id: `e${i}`, parentId: i ? `e${i - 1}` : null }))
    const items = buildItems(buildTree(parseEntries(linked)), `e${linked.length - 1}`)
    const task = items.flatMap(i => (i.kind === 'assistant' ? i.parts : [])).flatMap(p => (p.kind === 'tool' && p.call.name === 'task' ? [p.call] : []))[0]
    const r = task?.review
    expect(r?.verdict).toBe('incorrect')
    expect(r && reviewHead(r)).toEqual({ verdict: 'Found problems', rest: '2 findings · 100% sure' })
    expect(r?.findings.map(f => [f.priority, f.title, findingPlace(f)])).toEqual([
      [1, 'Divide the average by the actual element count', 'stats.js:4'],
      [1, 'Include the first element when computing the maximum', 'stats.js:9'],
    ])
    expect(r?.reviewers[0]?.explanation).toStartWith('Both exported statistics helpers are broken')
  })

  test('sections alone make a review; the most serious first; "P2" reads as 2', () => {
    const r = reviewOf([row('r1', 'completed', yields([['findings'], finding('Minor', 'P2', 3)], [['findings'], finding('Blocker', 0, 9)], [['overall_correctness'], 'incorrect'], [['confidence'], 0.7]))])
    expect(r?.findings.map(f => [f.priority, f.title])).toEqual([[0, 'Blocker'], [2, 'Minor']])
    expect(r && reviewHead(r)).toEqual({ verdict: 'Found problems', rest: '2 findings · 70% sure' })
  })

  test('several reviewers make one review: problems if any found some, the least sure one\'s confidence', () => {
    const r = reviewOf([
      row('r1', 'completed', yields([null, { overall_correctness: 'correct', explanation: 'Fine.', confidence: 0.9 }])),
      row('r2', 'completed', yields([null, { overall_correctness: 'incorrect', explanation: 'Off by one.', confidence: 0.6, findings: [finding('Off by one', 1, 4)] }])),
      row('scout', 'completed', undefined, 'scout'),
    ])
    expect(r?.reviewers.map(x => x.id)).toEqual(['r1', 'r2'])
    expect(r && reviewHead(r)).toEqual({ verdict: 'Found problems', rest: '1 finding · 60% sure' })
    expect(reviewOf([row('r1', 'completed', yields([null, { overall_correctness: 'correct', confidence: 0.82 }]))])).toMatchObject({ verdict: 'correct', findings: [] })
  })

  test('a reviewer that reported no data keeps its answer; a stopped one keeps what it found', () => {
    const outputs = taskOutputs('## Completed (1)\n<task-result id="r1" agent="reviewer" status="completed">\n<output>\nFinding: the divisor is wrong.\n</output>\n</task-result>')
    const r = reviewOf([row('r1', 'completed'), row('r2', 'aborted', yields([['findings'], finding('Half seen', 1, 2)]))], outputs)
    expect(r?.reviewers).toMatchObject([{ id: 'r1', text: 'Finding: the divisor is wrong.', findings: [] }, { id: 'r2', status: 'aborted', text: undefined }])
    expect(r?.verdict).toBeUndefined()
    expect(r && reviewHead(r)).toEqual({ verdict: 'No verdict', rest: '1 finding' })
  })

  test('a reviewer that gave up says why', () => {
    const r = reviewOf([row('r1', 'aborted', { yield: [{ status: 'aborted', error: 'The diff hunks were not provided.' }] })])
    expect(r?.reviewers[0]).toMatchObject({ status: 'aborted', error: 'The diff hunks were not provided.', findings: [], text: undefined })
  })

  test('a task without a reviewer is no review', () => {
    expect(reviewOf([row('a', 'completed', undefined, 'task')])).toBeUndefined()
  })

  test('Fix this and Fix these… send the findings as the reviewer wrote them, with their places', () => {
    const a = { title: 'Wrong divisor', body: 'Divides by n - 1.', priority: 1, file: 'stats.js', lineStart: 4, lineEnd: 4 }
    const b = { title: 'Skips the first', body: 'Starts at 1.\nSo [5] gives -Infinity.', priority: 0, file: 'stats.js', lineStart: 8, lineEnd: 9 }
    expect(fixPrompt([a])).toBe('Fix this finding from the review:\n\n[P1] Wrong divisor (stats.js:4)\nDivides by n - 1.')
    expect(fixPrompt([b, a])).toBe('Fix these findings from the review:\n\n1. [P0] Skips the first (stats.js:8-9)\n   Starts at 1.\n   So [5] gives -Infinity.\n\n2. [P1] Wrong divisor (stats.js:4)\n   Divides by n - 1.')
  })
})
