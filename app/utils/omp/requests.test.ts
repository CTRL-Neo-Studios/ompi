// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import type { ApprovalDialog } from './requests'
import { approvalChoices, approvalDetail, approvalTool, approveOnce, askAnswer, askReady, cancel, dialogView, togglePick } from './requests'

const approval = (options: string[], title = 'Allow tool: bash\nrm -rf build'): ApprovalDialog => ({ id: 'd1', method: 'select', title, options })

describe('approvals', () => {
  test('"Always allow here" approves the call with the option omp 19 actually offers', () => {
    expect(approveOnce(approval(['Approve', 'Approve bash for this session', 'Deny']))).toEqual({ value: 'Approve' })
    // With a grant in place omp 19 renames the one-call option; sending "Approve" would be a deny.
    expect(approveOnce(approval(['Approve Once', 'Approve bash for this session', 'Deny']))).toEqual({ value: 'Approve Once' })
    expect(() => approveOnce(approval(['Deny']))).toThrow('no single-call option')
  })

  test('options are classified for styling, and the title is split into tool and detail', () => {
    expect(approvalChoices(approval(['Approve Once', 'Approve bash for this session', 'Deny', 'Explain'])).map(c => c.kind))
      .toEqual(['approve', 'approve-session', 'deny', 'other'])
    expect(approvalTool(approval([]))).toBe('bash')
    expect(approvalDetail(approval([]))).toBe('rm -rf build')
    expect(approvalTool(approval([], 'Pick a branch'))).toBeUndefined()
  })
})

describe('questions', () => {
  const questions = [
    { id: 'db', question: 'Which database?', options: [{ label: 'Postgres' }, { label: 'SQLite' }] },
    { id: 'extras', question: 'Extras?', options: [{ label: 'Auth' }, { label: 'Cache' }], multi: true },
  ]

  test('ready only when every question has a pick or typed text', () => {
    expect(askReady(questions, { db: ['Postgres'] }, {})).toBe(false)
    expect(askReady(questions, { db: ['Postgres'] }, { extras: '  none  ' })).toBe(true)
    expect(askReady(questions, { db: ['Postgres'] }, { extras: '   ' })).toBe(false)
  })

  test('typed text replaces the picks for its question, since omp rejects both at once', () => {
    expect(askAnswer(questions, { db: ['Postgres'], extras: ['Auth'] }, { extras: ' rate limiting ' })).toEqual({
      answers: [
        { id: 'db', selectedOptions: ['Postgres'] },
        { id: 'extras', selectedOptions: [], customInput: 'rate limiting' },
      ],
    })
  })

  test('single-choice keeps one pick, multi-choice toggles', () => {
    let p = togglePick({}, 'db', 'Postgres', false)
    p = togglePick(p, 'db', 'SQLite', false)
    expect(p.db).toEqual(['SQLite'])
    p = togglePick(p, 'extras', 'Auth', true)
    p = togglePick(p, 'extras', 'Cache', true)
    p = togglePick(p, 'extras', 'Auth', true)
    expect(p.extras).toEqual(['Cache'])
  })
})

describe('dialog views', () => {
  test('each method maps to a view, and cancel carries timedOut only when it timed out', () => {
    expect(dialogView({ id: 'a', method: 'editor', title: 'Edit', prefill: 'x' })).toEqual({ kind: 'text', title: 'Edit', multiline: true, prefill: 'x' })
    expect(dialogView({ id: 'b', method: 'input', title: 'Name' })).toMatchObject({ kind: 'text', multiline: false, prefill: '' })
    expect(dialogView({ id: 'c', method: 'confirm', title: 'Sure?', message: 'Really' })).toEqual({ kind: 'confirm', title: 'Sure?', message: 'Really' })
    expect(dialogView({ id: 'd', method: 'select', title: 'Pick', options: ['a'], optionDetails: [{ description: 'first' }] }))
      .toEqual({ kind: 'choice', title: 'Pick', options: [{ value: 'a', description: 'first' }] })
    expect(cancel()).toEqual({ cancelled: true })
    expect(cancel(true)).toEqual({ cancelled: true, timedOut: true })
  })
})
