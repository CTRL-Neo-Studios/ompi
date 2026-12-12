// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import { checkoutOf, refOf } from './refs'
import type { ToolView } from './transcript'

const read = (path: string, text?: string, status: ToolView['status'] = 'done'): ToolView =>
  ({ id: 't1', name: 'read', args: { path }, status, result: text === undefined ? undefined : { content: [{ type: 'text', text }] } })

// As omp 19.5 renders `gh pr view` (tools/gh-format.ts `pushLine`), numbered by `read`.
const PR = [
  '# Pull Request #77: Add gizmo',
  '',
  'State: OPEN',
  'Draft: false',
  'Author: @octocat',
  'Base: main',
  'Head: feature/gizmo',
  'Merge state: CLEAN',
  'Created: 2026-12-10T09:00:00Z',
  'URL: https://github.com/acme/app/pull/77',
  '',
  '## Body',
  '',
  'State: not a field',
].map((l, i) => `${i + 1}|${l}`).join('\n')

const ISSUE = [
  '# Issue #42: Crash on start',
  '',
  'State: CLOSED',
  'State reason: COMPLETED',
  'Author: @someone',
  'URL: https://github.com/acme/app/issues/42',
  '',
  '## Body',
  '',
  'It crashes.',
].join('\n')

describe('pull request and issue cards', () => {
  test('a pr:// read: title, state, author, link, branch; the body is not read for fields', () => {
    expect(refOf(read('pr://77', PR))).toEqual({ kind: 'pr', number: 77, title: 'Add gizmo', state: 'open', author: '@octocat', url: 'https://github.com/acme/app/pull/77', branch: 'feature/gizmo' })
    expect(refOf(read('pr://acme/app/77?comments=0', PR.replace('Draft: false', 'Draft: true')))?.state).toBe('draft')
  })

  test('an issue:// read, a GitLab mr:// read', () => {
    expect(refOf(read('issue://acme/app/42', ISSUE))).toEqual({ kind: 'issue', number: 42, title: 'Crash on start', state: 'closed', author: '@someone', url: 'https://github.com/acme/app/issues/42', branch: undefined })
    const mr = '# Merge Request !9: Fix login\n\nState: opened [draft]\nBranch: fix-login → main\nAuthor: @dev\nURL: https://gitlab.com/acme/app/-/merge_requests/9'
    expect(refOf(read('mr://gitlab.com/acme/app/9', mr))).toMatchObject({ kind: 'mr', number: 9, state: 'opened', branch: 'fix-login' })
  })

  test('a read still running is the number alone; lists, diffs and files are no card', () => {
    expect(refOf(read('pr://77', undefined, 'running'))).toEqual({ kind: 'pr', number: 77, state: undefined, author: undefined, url: undefined, branch: undefined })
    expect(refOf(read('pr://acme/app'))).toBeUndefined()
    expect(refOf(read('pr://77/diff'))).toBeUndefined()
    expect(refOf(read('src/pr.ts'))).toBeUndefined()
  })

  test('a pr_checkout: its worktree and branch', () => {
    const details = { repo: 'acme/app', branch: 'pr-77', worktreePath: '/Users/me/.omp/wt/77-ab12', remote: 'origin', checkouts: [{ prNumber: 77, branch: 'pr-77', worktreePath: '/Users/me/.omp/wt/77-ab12', reused: false }] }
    const co: ToolView = { id: 't2', name: 'github', args: { op: 'pr_checkout', pr: '77' }, status: 'done', result: { content: [{ type: 'text', text: '# Checked Out Pull Request #77' }], details } }
    expect(checkoutOf(co)).toEqual({ number: 77, worktreePath: '/Users/me/.omp/wt/77-ab12', branch: 'pr-77' })
    expect(checkoutOf({ ...co, status: 'running', result: undefined })).toBeUndefined()
    expect(checkoutOf({ ...co, args: { op: 'pr_view' } })).toBeUndefined()
  })
})
