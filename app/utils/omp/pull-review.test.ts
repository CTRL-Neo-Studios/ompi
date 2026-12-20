// bun test app/utils/omp/pull-review.test.ts
import { describe, expect, test } from 'bun:test'
import { immediateCommentArgs, place, privateFindings, pullReview, ReviewConflict, reviewPatch, reviewProblem, reviewPrompt, samePending, selectLines, suggestion } from './pull-review'
import type { PendingReview, ReviewComment, ReviewNote, ReviewState, ReviewThread, Submission } from './pull-review'
import type { Item } from './transcript'

const target = { host: 'github.com', slug: 'team/tool', root: '/repo' }
const rev = { headRefOid: 'a'.repeat(40), baseRefOid: 'b'.repeat(40) }
const pull = { ...rev, id: 'PR', number: 42, state: 'OPEN', viewerDidAuthor: false, locked: false, repository: { nameWithOwner: target.slug, isArchived: false, viewerPermission: 'READ' } }
const note: ReviewNote = { ...rev, path: '@file', side: 'LEFT', line: 15, startLine: 14, code: 'a\nb', body: '@secret\n{owner}' }
const end = { hasNextPage: false, endCursor: null }
const comment: ReviewComment = {
  id: 'C1', path: note.path, body: note.body, line: 15, startLine: 14, originalLine: 15, originalStartLine: 14,
  author: { login: 'me' }, state: 'PENDING', viewerDidAuthor: true, viewerCanDelete: true, viewerCanUpdate: true, outdated: false, replyTo: null,
}
const thread: ReviewThread = {
  id: 'T1', path: note.path, diffSide: 'LEFT', line: null, startLine: null, originalLine: 15, originalStartLine: 14,
  isResolved: false, isOutdated: true, viewerCanResolve: true, viewerCanUnresolve: false, viewerCanReply: true, comments: { totalCount: 1 },
}
const pending = (...nodes: ReviewComment[]): PendingReview => ({
  id: 'R1', body: '', viewerCanDelete: true, viewerDidAuthor: true, state: 'PENDING', commit: { oid: rev.headRefOid }, comments: { totalCount: nodes.length, nodes, pageInfo: end },
})
const read = (node: object = pull, login = 'me') => ({ data: { viewer: { login }, node } })
const reviews = (...nodes: PendingReview[]) => read({ ...pull, reviews: { nodes } })
const lookup = (node: object) => read({ ...node, pullRequest: { id: pull.id } })
const mutation = (result: object) => ({ data: { result } })
const receipt = mutation({ thread: { diffSide: note.side, comments: { nodes: [{ ...comment, pullRequestReview: { id: 'R1' } }] } } })
const self = { self: false }

/** Ordered responses, including transport failures. No git or GitHub calls. */
function fixture(...responses: unknown[]) {
  const calls: string[][] = []
  const gh = async (args: string[]) => {
    calls.push(args)
    const result = responses.shift()
    if (result instanceof Error) throw result
    if (result === undefined) throw new Error('Unexpected write')
    return JSON.stringify(result)
  }
  const api = pullReview({ gh, git: async () => {
    throw new Error('Unexpected git call')
  } }, target, pull, 'me')
  return { api, calls }
}

describe('PR file review', () => {
  test('a relocated single line does not form a range with its old position', () => {
    expect(place({ ...comment, line: 21, startLine: null })).toBe('@file:21')
    expect(place({ ...thread, originalStartLine: 15 })).toBe('@file:15')
    expect(place(thread)).toBe('@file:14–15')
  })

  test('pages after 100, keeps a rename, and checks the selected page before showing its patch', async () => {
    const row = { filename: 'new', previous_filename: 'old', sha: 'abc', status: 'renamed', additions: 1, deletions: 0 }
    const { api, calls } = fixture([row], read(), { ...row, patch: '@@ -0,0 +1 @@\n+x' }, read(), { ...row, filename: 'other', patch: '+wrong' })
    const files = await api.files(2)
    expect(files[0]).toMatchObject({ status: 'renamed', filename: 'new', previous_filename: 'old' })
    const result = await api.patch(files[0]!, 100)
    expect(result.hunks[0]?.lines[0]).toMatchObject({ kind: 'add', new: 1, text: 'x' })
    expect(calls[0]?.[1]).toContain('per_page=100&page=2')
    expect(calls[2]?.[1]).toBe(calls[0]?.[1])
    expect(calls[2]?.at(-1)).toContain('.[0]')
    await expect(api.patch(row, 100)).rejects.toThrow('comparison changed')
  })

  test('identifies binary blobs without treating missing text as a successful diff', async () => {
    const row = { filename: 'a.png', sha: 'abc', status: 'removed', additions: 0, deletions: 0, patch: null }
    const { api } = fixture(row, read(), { data: { repository: { object: { isBinary: true } } } })
    expect((await api.patch(row, 0)).warning).toContain('Binary')
    expect(reviewPatch('@@ -3,2 +3,2 @@\n-a\n+b', { additions: 1, deletions: 1 }).warning).toContain('truncated')
  })

  test('real line numbers on both sides, reverse range, no crossing hunk gaps or newline markers', () => {
    const { hunks, warning } = reviewPatch('@@ -14,3 +20,3 @@\n-a\n-b\n+A\n+B\n c\n@@ -99 +105 @@\n-x\n+y\n\\ No newline at end of file', { additions: 3, deletions: 3 })
    expect(warning).toBeUndefined()
    const h = hunks[0]!
    expect(selectLines(rev, 'new', h, h.lines[1]!, h.lines[0]!)).toEqual({ ...rev, path: 'new', side: 'LEFT', line: 15, startLine: 14, code: 'a\nb' })
    expect(selectLines(rev, 'new', h, h.lines[2]!, h.lines[4]!)).toMatchObject({ side: 'RIGHT', line: 22, startLine: 20, code: 'A\nB\nc' })
    expect(selectLines(rev, 'new', h, h.lines[4]!)).toMatchObject({ side: 'RIGHT', line: 22 })
    expect(selectLines(rev, 'new', h, h.lines[1]!, h.lines[2]!)).toBeUndefined()
    expect(selectLines(rev, 'new', h, h.lines[2]!, hunks[1]!.lines[1]!)).toBeUndefined()
    expect(selectLines(rev, 'new', hunks[1]!, hunks[1]!.lines[2]!)).toBeUndefined()
    expect(suggestion('```example')).toBe('````suggestion\n```example\n````')
  })

  test('immediate comments keep path and body raw, pin the SHA and omit range fields for a single line', () => {
    const args = immediateCommentArgs(42, note)
    expect(args).toEqual(['api', 'repos/{owner}/{repo}/pulls/42/comments', '-f', `commit_id=${rev.headRefOid}`, '-f', 'path=@file', '-f', `body=${note.body}`, '-F', 'line=15', '-f', 'side=LEFT', '-F', 'start_line=14', '-f', 'start_side=LEFT', '--jq', '.node_id'])
    expect(immediateCommentArgs(42, { ...note, startLine: undefined }).some(a => a.startsWith('start_'))).toBe(false)
  })
})

describe('pending reviews and revisions', () => {
  test('self-review and text rules, including a comment with notes and no summary', () => {
    const author = { self: true }
    expect(reviewProblem(author, rev, [], 'APPROVE', 'ok')).toContain('own')
    expect(reviewProblem(author, rev, [note], 'REQUEST_CHANGES', 'please')).toContain('own')
    expect(reviewProblem(author, rev, [note], 'COMMENT', '')).toBeUndefined()
    expect(reviewProblem(self, rev, [], 'COMMENT', ' ')).toContain('summary')
    expect(reviewProblem(self, rev, [note], 'REQUEST_CHANGES', '')).toContain('summary')
    expect(reviewProblem(self, rev, [], 'APPROVE', '')).toBeUndefined()
    expect(reviewProblem(self, rev, [{ ...note, baseRefOid: 'old' }], 'COMMENT', '')).toContain('again')
    expect(reviewProblem({ self: false, pending: pending({ ...comment, outdated: true }) }, rev, [], 'COMMENT', '')).toContain('outdated')
    expect(reviewProblem({ self: false, pending: pending(comment) }, rev, [note], 'COMMENT', '')).toContain('duplicate')
  })

  test('blocks an outdated head, another user or a repository change before an immediate write', async () => {
    for (const response of [read({ ...pull, headRefOid: 'new' }), read(pull, 'other'), read({ ...pull, repository: { ...pull.repository, nameWithOwner: 'other/tool' } }), read({ ...pull, locked: true })]) {
      const { api, calls } = fixture(response)
      await expect(api.comment(note)).rejects.toThrow()
      expect(calls).toHaveLength(1)
    }
  })

  test('resumes all pending pages and refuses an edit or deletion since preview', async () => {
    const first = pending(comment)
    first.comments.pageInfo = { hasNextPage: true, endCursor: 'cursor' }
    first.comments.totalCount = 2
    const second = { ...comment, id: 'C2', body: 'also' }
    const latest = pending(comment, { ...second, body: 'changed' })
    const { api, calls } = fixture(reviews(first), lookup({ comments: { nodes: [second], totalCount: 2, pageInfo: end } }), reviews(latest))
    const state = await api.load()
    expect(state.pending?.comments.nodes.map(c => c.id)).toEqual(['C1', 'C2'])
    expect(calls[1]).toContain('after=cursor')
    expect(samePending(state.pending, latest)).toBe(false)
    await expect(api.discard(state.pending!)).rejects.toThrow('changed')
    expect(calls).toHaveLength(3)
  })

  test('local notes transfer to one pinned pending ID before publishing the exact verdict', async () => {
    const { api, calls } = fixture(reviews(), mutation({ pullRequestReview: pending() }), receipt, reviews(pending(comment)), mutation({ pullRequestReview: { id: 'R1', state: 'CHANGES_REQUESTED' } }))
    const staged: number[] = []
    const sending: Submission[] = []
    await api.submit(self, [note], 'REQUEST_CHANGES', 'fix please', (_, n) => staged.push(n), s => sending.push(s))
    expect(staged).toEqual([0, 1])
    expect(sending).toEqual([{ id: 'R1', event: 'REQUEST_CHANGES', body: 'fix please' }])
    expect(calls[1]).toContain(`input[commitOID]=${rev.headRefOid}`)
    expect(calls[2]).toContain('input[pullRequestReviewId]=R1')
    expect(calls[2]).toContain('input[startSide]=LEFT')
    expect(calls[2]).toContain('input[startLine]=14')
    expect(calls[2]).toContain(`input[body]=${note.body}`)
    expect(calls[4]).toContain('input[event]=REQUEST_CHANGES')
    expect(calls[4]).toContain('input[body]=fix please')
  })

  test('a push while staging leaves the comment unpublished on GitHub and never sends the verdict', async () => {
    const { api, calls } = fixture(reviews(pending()), receipt, read({ ...pull, headRefOid: 'new', reviews: { nodes: [pending(comment)] } }))
    const saved: ReviewState[] = []
    const sent: Submission[] = []
    await expect(api.submit({ ...self, pending: pending() }, [note], 'APPROVE', '', s => saved.push(s), s => sent.push(s))).rejects.toThrow('comparison changed')
    expect(saved[0]?.pending?.comments.nodes[0]?.body).toBe(note.body)
    expect(sent).toEqual([])
    expect(calls).toHaveLength(3)
  })

  test('a lost reply is reconciled by review ID, not by starting another review', async () => {
    const p = pending(comment)
    const { api, calls } = fixture(reviews(p), new Error('lost reply'), lookup({ state: 'COMMENTED', viewerDidAuthor: true, body: 'done' }))
    const sent: Submission[] = []
    await expect(api.submit({ ...self, pending: p }, [], 'COMMENT', 'done', () => {
      throw new Error('already staged')
    }, s => sent.push(s))).rejects.toThrow('lost reply')
    expect(await api.submitted(sent[0]!)).toBe(true)
    expect(calls[2]).toContain('id=R1')
    expect(p.comments.nodes[0]?.body).toBe(note.body)
  })
})

describe('review discussions', () => {
  test('an outdated thread can still be replied to, resolved and reopened by ID', async () => {
    const resolved = { ...thread, isResolved: true, viewerCanUnresolve: true }
    const { api, calls } = fixture(
      read(), lookup({ ...thread, first: { nodes: [{ fullDatabaseId: '321', state: 'SUBMITTED' }] } }), 'reply',
      read(), lookup(thread), mutation({ thread: { isResolved: true } }),
      read(), lookup(resolved), mutation({ thread: { isResolved: false } }),
    )
    await api.reply(thread, '321', '@not-a-file')
    await api.resolve(thread)
    await api.resolve(resolved)
    expect(calls[2]).toContain('repos/{owner}/{repo}/pulls/42/comments/321/replies')
    expect(calls[2]).toContain('body=@not-a-file')
    expect(calls[5]?.[3]).toContain('resolveReviewThread(')
    expect(calls[8]?.[3]).toContain('unresolveReviewThread(')
    expect(calls[8]).toContain('input[threadId]=T1')
  })

  test('concurrent edits preserve both versions, and author permissions are read again before deleting', async () => {
    const { api, calls } = fixture(read(), lookup({ ...comment, body: 'elsewhere' }), read(), lookup({ ...comment, viewerDidAuthor: false }))
    await expect(api.changeComment(comment, 'here')).rejects.toBeInstanceOf(ReviewConflict)
    await expect(api.changeComment(comment)).rejects.toThrow('cannot change')
    expect(calls).toHaveLength(4)
  })

  test('only the requested omp turn contributes private finding candidates', () => {
    const prompt = reviewPrompt(target, 42, rev.headRefOid, 'private-token')
    expect(prompt).toContain('https://github.com/team/tool/pull/42')
    expect(() => reviewPrompt({ ...target, host: 'other' }, 42, rev.headRefOid, 'x')).toThrow('GitHub.com')
    const base = { siblings: { index: 0, count: 1, ids: [] }, time: '' }
    const user = (text: string): Item => ({ ...base, kind: 'user', entryId: text, text, images: [], files: [] })
    const output = (title: string): Item => ({
      ...base, kind: 'assistant', entryId: title, model: 'reviewer', aborted: false,
      parts: [{ kind: 'tool', call: { id: title, name: 'task', status: 'done', args: {}, review: { reviewers: [], findings: [{ title, body: 'fix', priority: 2, file: 'a.ts', lineStart: 3 }] } } }],
    })
    const findings = privateFindings([user('old'), output('earlier'), user(prompt), output('selected'), user('new'), output('later')], 'private-token')
    expect(findings).toEqual(['[P2] selected (a.ts:3)\nfix'])
  })
})
