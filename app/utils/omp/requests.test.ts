// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import { parseFrame } from './frames'
import { approvalsByCall } from './live'
import type { ApprovalDialog } from './requests'
import { approvalChoices, approvalDetail, approvalTool, approvalView, approveOnce, askAnswer, askReady, cancel, dialogView, isApproval, togglePick } from './requests'

const approval = (options: string[], title = 'Allow tool: bash\nrm -rf build'): ApprovalDialog => ({ id: 'd1', method: 'select', title, options })

describe('approvals', () => {
  function request(fields: Record<string, unknown>): ApprovalDialog {
    const frame = parseFrame({ type: 'extension_ui_request', ...approval(['Approve', 'Deny']), ...fields })
    if (frame.type !== 'dialog' || !isApproval(frame)) throw new Error('Expected an approval dialog')
    return frame
  }

  test('RPC call ids take precedence over title matching, even for identical concurrent commands', () => {
    const older = request({ id: 'older', approval: true })
    const exact = request({ id: 'exact', approval: true, toolCallId: 'second' })
    const calls = ['first', 'second'].map(id => ({ id, name: 'bash', args: {}, status: 'running' as const }))
    const out = approvalsByCall([older, exact], calls)
    expect(out.get('first')?.id).toBe('older')
    expect(out.get('second')?.id).toBe('exact')
    expect(approvalsByCall([request({ approval: true, toolCallId: 'missing' })], calls).size).toBe(0)
    const custom = request({ title: 'Authorize deployment?', approval: true, toolCallId: 'first' })
    expect(approvalsByCall([custom], calls).get('first')).toBe(custom)
  })

  test('nested approvals mark the enclosing eval or bash row but ask about the inner tool', () => {
    for (const name of ['eval', 'bash']) {
      const first = request({
        title: 'Allow tool: write\nPath: notes.md',
        approval: { approvalId: 'a1', toolCallId: 'nested', toolName: 'write' },
        toolCallId: 'nested',
        parentToolCallId: 'outer',
      })
      const second = request({ id: 'd2', approval: true, toolCallId: 'another', parentToolCallId: 'outer' })
      const out = approvalsByCall([first, second], [
        { id: 'outer', name, args: {}, status: 'running' },
        { id: 'unrelated', name: 'write', args: {}, status: 'running' },
      ])
      expect([...out.keys()]).toEqual(['outer'])
      expect(out.get('outer')).toBe(first)
      expect(approvalView(first)).toMatchObject({ what: 'Write this file?', detail: 'Path: notes.md' })
    }
  })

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

describe('approval cards', () => {
  test('a computer call says what it will do in which app; omp asking for the controls says so (W36)', () => {
    const title = `Allow tool: computer\nArguments:\n${JSON.stringify({ chain: [{ method: 'window', args: ['24209'] }, { method: 'click', args: [640, 401] }], action: 'call' }, null, 2)}`
    const v = approvalView(approval(['Approve', 'Deny'], title), undefined, new Map([['24209', 'Tern']]))
    expect(v.what).toBe('Click in Tern at 640, 401?')
    expect(v.detail).toStartWith('Arguments:')
    expect(dialogView({ id: 'c', method: 'confirm', title: 'Allow foreground computer control?', message: 'drag the slider\n\nFor this task only. Use the host interrupt to stop and revoke control.' }))
      .toEqual({ kind: 'confirm', title: 'omp wants to take the keyboard and mouse', message: 'drag the slider\n\nFor this task only. Esc on your keyboard, or Stop, takes them back.' })
  })
  test('omp approvals read as a question with Allow once first and Deny last', () => {
    const v = approvalView(approval(['Approve', 'Approve bash for this session', 'Deny']))
    expect([v.what, v.detail]).toEqual(['Run this command?', 'rm -rf build'])
    expect(v.actions.map(a => [a.label, a.answer, !!a.primary, !!a.dismiss])).toEqual([
      ['Allow once', 'Approve', true, false],
      ['Allow for this session', 'Approve bash for this session', false, false],
      ['Always allow here', undefined, false, false],
      ['Deny', 'Deny', false, true],
    ])
    // No detail in the title: the call's own subject stands in.
    expect(approvalView(approval(['Approve', 'Deny'], 'Allow tool: edit'), 'notes.md').detail).toBe('notes.md')
  })

  test('the browser can be allowed for the session, which omp\'s card leaves out for it', () => {
    const labels = (d: ApprovalDialog) => approvalView(d).actions.map(a => a.label)
    expect(labels(approval(['Approve', 'Deny'], 'Allow tool: browser\nopen'))).toEqual(['Allow once', 'Allow for this session', 'Always allow here', 'Deny'])
    // A command omp insists on asking about every time stays so.
    expect(labels(approval(['Approve', 'Deny']))).toEqual(['Allow once', 'Always allow here', 'Deny'])
    expect(labels(approval(['Approve', 'Approve browser for this session', 'Deny'], 'Allow tool: browser\nopen')).filter(l => l === 'Allow for this session')).toHaveLength(1)
  })

  test('Ask and remember: Allow once, then each grant named in the Remember menu, then Deny (W7\'s choices)', () => {
    const folder = '/private/var/folders/w/notes'
    const v = approvalView(approval([`Approve Directory: ${folder}`, 'Approve File', `Always Approve Directory: ${folder}`, 'Always Approve File', 'Approve Once', 'Deny'], `Allow tool: write\nReason: target not yet approved\nPath: notes/hello.txt\nFolder: ${folder}`))
    expect(v.actions.map(a => [a.label, a.answer])).toEqual([['Allow once', 'Approve Once'], ['Deny', 'Deny']])
    expect(v.remember.map(a => [a.label, a.answer ?? 'ompi rule', a.description])).toEqual([
      ['This folder, for this session', `Approve Directory: ${folder}`, '…/w/notes'],
      ['This file, for this session', 'Approve File', undefined],
      ['This folder, always', `Always Approve Directory: ${folder}`, '…/w/notes'],
      ['This file, always', 'Always Approve File', undefined],
      ['Always allow write here', 'ompi rule', undefined],
    ])
  })

  test('beside grants, a bare "Approve" remembers a target that isn\'t a file; it never answers "once"', () => {
    const d = approval(['Approve', 'Always Approve', 'Approve Once', 'Deny'], 'Allow tool: browser\nURL: https://example.com')
    expect(approveOnce(d)).toEqual({ value: 'Approve Once' })
    expect(approvalView(d).remember.slice(0, 2).map(a => [a.label, a.answer])).toEqual([['This one, for this session', 'Approve'], ['This one, always', 'Always Approve']])
  })

  test('a media call asks about just the inner action, never a grant for the whole tool', () => {
    const detail = 'Arguments:\n{\n  "op": "speech.speak",\n  "args": ["Hello"]\n}'
    const d = approval(['Approve', 'Deny'], `Allow tool: media\n${detail}`)
    expect(approvalView(d)).toMatchObject({
      what: 'Allow media.speech.speak?',
      detail,
      actions: [{ primary: true, answer: 'Approve' }, { dismiss: true, answer: 'Deny' }],
      remember: [],
    })
    const grants = approval(['Approve', 'Always Approve', 'Approve Once', 'Deny'], d.title)
    expect(approvalView(grants).actions.map(a => a.answer)).toEqual(['Approve Once', 'Deny'])
    expect(approvalView(grants).remember).toEqual([])
  })

  test('the file guard keeps its own options and says what allowing does', () => {
    const d = approval(['Allow this folder', 'Switch to full access', 'Deny'], 'Allow tool: read\nOutside the workspace: /x/a.ts, /x/b.ts\nAllowing adds /x to this session\'s workspace.')
    const v = approvalView(d)
    expect([v.what, v.why, v.detail]).toEqual(['Reach outside this workspace?', 'Allowing adds /x to this session\'s workspace.', '/x/a.ts, /x/b.ts'])
    expect(v.actions.map(a => a.label)).toEqual(['Allow this folder', 'Switch to full access', 'Deny'])
    expect([v.actions[0]!.primary, v.actions[2]!.dismiss]).toEqual([true, true])
    expect(isApproval(d)).toBe(true)
    expect(isApproval({ id: 'x', method: 'select', title: 'Pick a branch', options: ['a'] })).toBe(false)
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
      .toEqual({ kind: 'choice', title: 'Pick', options: [{ value: 'a', label: 'a', description: 'first' }] })
    expect(cancel()).toEqual({ cancelled: true })
    expect(cancel(true)).toEqual({ cancelled: true, timedOut: true })
  })

  test('omp\'s /review questions read well; omp is answered with its own words', () => {
    const mode = dialogView({ id: 'm', method: 'select', title: 'Review Mode', options: ['1. Review against a base branch (PR Style)', '2. Review uncommitted changes', '3. Review a specific commit'] })
    expect(mode).toMatchObject({ title: 'What should omp review?', options: [{ value: '1. Review against a base branch (PR Style)', label: 'Review against a base branch (PR Style)' }, { label: 'Review uncommitted changes' }, { label: 'Review a specific commit' }] })
    // Numbers kept unless the whole list counts 1, 2, 3…
    expect(dialogView({ id: 'v', method: 'select', title: 'Pick', options: ['2. two', 'other'] })).toMatchObject({ options: [{ label: '2. two' }, { label: 'other' }] })
    // The branch checked out goes last: omp refuses to compare it with itself.
    const base = dialogView({ id: 'b', method: 'select', title: 'Select base branch to compare against', options: ['feature', 'main'] }, 'feature')
    expect(base).toEqual({ kind: 'choice', title: 'Compare with which branch?', options: [{ value: 'main', label: 'main' }, { value: 'feature', label: 'feature', description: 'Checked out: nothing to compare' }] })
  })
})
