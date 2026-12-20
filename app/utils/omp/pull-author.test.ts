// bun test app/utils/omp/pull-author.test.ts
import { describe, expect, test } from 'bun:test'
import { baseComparison, detailEdits, editState, pullAuthor, pullChoices, pullTimeline, readComment } from './pull-author'
import type { Runner } from './repo'

const target = { host: 'github.com', slug: 'org/repo', root: '/work' }
const run = (gh: (args: string[]) => unknown): Runner => ({
  git: async () => { throw new Error('unexpected git call') },
  gh: async args => JSON.stringify(gh(args)),
})
const page = (nodes: unknown[], endCursor: string | null = null) => ({ nodes, pageInfo: { endCursor, hasNextPage: !!endCursor } })
const head = 'a'.repeat(40)
const base = 'b'.repeat(40)
const pr = {
  number: 42, id: 'p', title: 'First', body: 'Original', state: 'OPEN', isDraft: true, headRefOid: head, baseRefName: 'main', locked: true,
  viewerCanUpdate: true, viewerCanAssign: false, viewerCanLabel: true, viewerCanClose: true, viewerCanReopen: false, viewerDidAuthor: true,
  assignees: page([]), labels: page([]), milestone: { number: 3, title: 'Ship' }, closingIssuesReferences: page([]), commits: { totalCount: 2 },
  reviewRequests: page([{ requestedReviewer: { organization: { login: 'org' }, slug: 'my-team' } }, { requestedReviewer: null }]),
}
const response = (pullRequest: typeof pr, viewerPermission: string | null = 'READ', isArchived = false) => ({
  data: { viewer: { login: 'me' }, repository: { pullRequest, viewerPermission, isArchived } },
})
const comment = {
  __typename: 'IssueComment', id: 'c', body: 'Discuss', createdAt: '2026-01-03T12:00:00Z', author: null,
  viewerDidAuthor: false, viewerCanDelete: true, viewerCanUpdate: false,
}

describe('pull author', () => {
  test('author access is per action, not inferred from login or open state alone', async () => {
    const a = await pullAuthor(run(() => response(pr)), target, 42)
    expect(a.can).toMatchObject({ ready: true, edit: true, base: false, close: true, reopen: false, comment: false, labels: true, assignees: false, reviewers: false })
    expect(a.values.reviewers).toEqual(['org/my-team'])
    const closed = { ...pr, state: 'CLOSED', viewerCanReopen: true }
    const b = await pullAuthor(run(() => response(closed, 'WRITE')), target, 42)
    expect(b.can).toMatchObject({ ready: false, edit: false, close: false, reopen: true, comment: true })
    const archived = await pullAuthor(run(() => response(pr, 'ADMIN', true)), target, 42)
    expect(Object.values(archived.can).some(Boolean)).toBe(false)
    await expect(pullAuthor(run(() => response(pr)), target, 7)).rejects.toThrow('another pull request')
  })

  test('reads extra metadata pages before deciding what changed', async () => {
    const author = await pullAuthor(run(args => args.includes('cursor=more')
      ? { data: { node: { items: page([{ name: 'second' }]) } } }
      : response({ ...pr, labels: page([{ name: 'first' }], 'more') })), target, 42)
    expect(author.values.labels).toEqual(['first', 'second'])
  })

  test('reviewers are deltas, team slugs are not people and unrelated requests are preserved', () => {
    const edits = detailEdits(42, 'reviewers', ['stay', 'org/past'], ['stay', 'new', 'org/next'], [])
    expect(edits).toEqual([
      ['api', 'repos/{owner}/{repo}/pulls/42/requested_reviewers', '-X', 'POST', '-f', 'reviewers[]=new', '-f', 'team_reviewers[]=next'],
      ['api', 'repos/{owner}/{repo}/pulls/42/requested_reviewers', '-X', 'DELETE', '-f', 'team_reviewers[]=past'],
    ])
    expect(detailEdits(42, 'reviewers', ['a', 'b'], ['b', 'a'], [])).toEqual([])
  })

  test('preserves comma labels and literal @ values; clearing a field never clears another', () => {
    expect(detailEdits(42, 'labels', [], ['@local,file'], [])[0]?.slice(4)).toEqual(['-f', 'labels[]=@local,file'])
    expect(detailEdits(42, 'assignees', ['old'], [], [])[0]?.slice(4)).toEqual(['-F', 'assignees[]'])
    expect(detailEdits(42, 'milestone', ['old'], [], [])[0]?.at(-1)).toBe('milestone=null')
    expect(() => detailEdits(42, 'milestone', [], ['missing'], [])).toThrow('Reload milestones')
  })

  test('failed team lookup is not mistaken for an empty picker or an empty label list', async () => {
    const choices = await pullChoices(run((args) => {
      if (args[1]?.includes('/teams?')) throw new Error('Forbidden')
      return args[1]?.includes('/labels?') ? [[{ name: 'one' }], [{ name: 'two' }]] : [[]]
    }), target.slug)
    expect(choices.errors).toEqual(['teams: Forbidden'])
    expect(choices.labels.map(l => l.name)).toEqual(['one', 'two'])
  })

  test('lost responses and concurrent text changes do not authorize another overwrite', () => {
    expect(editState('before', 'another version', 'my text')).toBe('conflict')
    expect(editState('before', 'my text', 'my text')).toBe('saved')
    expect(editState('before', 'before', '')).toBe('save')
  })

  test('rechecks the exact comment and parent, even for a deleted author', async () => {
    const gh = run(() => ({ data: { node: { ...comment, pullRequest: { id: 'p' } } } }))
    expect(await readComment(gh, 'p', 'c')).toMatchObject({ viewerCanUpdate: false, viewerCanDelete: true, body: 'Discuss' })
    await expect(readComment(gh, 'another', 'c')).rejects.toThrow('no longer')
    await expect(readComment(gh, 'p', 'last')).rejects.toThrow('no longer')
  })

  test('timeline sorts all pages, keeps qualified references and excludes unpublished reviews', async () => {
    const review = { __typename: 'PullRequestReview', id: 'review', state: 'PENDING', body: 'private', author: null, submittedAt: null }
    const rows = await pullTimeline(run(args => ({ data: { node: { items: args.includes('cursor=next')
      ? page([
          { ...review, id: 'sent', state: 'APPROVED', submittedAt: '2026-01-01T00:00:00Z', fullDatabaseId: '237' },
          { __typename: 'CrossReferencedEvent', id: 'source', actor: null, createdAt: '2026-01-02T00:00:00Z', source: { __typename: 'Issue', number: 42, repository: { nameWithOwner: 'other/repo' } } },
        ])
      : page([comment, review], 'next') } } })), 'p')
    expect(rows.map(r => r.id)).toEqual(['sent', 'source', 'c'])
    expect(rows[0]?.review).toBe('237')
    expect(rows[1]?.source).toEqual({ slug: 'other/repo', number: 42, pull: false })
    expect(rows[2]?.who).toBe('Someone')
  })

  test('comparison uses the selected branch tip, not a moving name or the local remote', async () => {
    const compare = (ahead: number): Runner => ({
      ...run(() => null),
      gh: async (args) => {
        if (args[1] === 'repos/{owner}/{repo}/branches/release%2F1') return base
        if (args[1] === `repos/{owner}/{repo}/compare/${base}...${head}`) return JSON.stringify({ ahead_by: ahead, behind_by: 1, files: [] })
        throw new Error('wrong comparison')
      },
    })
    expect((await baseComparison(compare(2), 'release/1', head)).base).toBe(base)
    await expect(baseComparison(compare(0), 'release/1', head)).rejects.toThrow('No commits')
  })
})
