import { describe, expect, test } from 'bun:test'
import { applyPullMetadata, comparePull, comparisonDiff, metadataArgs, pushRemotes, submitPull } from './pull-create'
import type { CreateAttempt, PullSource } from './pull-create'
import { GitError } from './repo'
import type { Runner } from './repo'

const target = { host: 'github.com', slug: 'project/repo', root: '/work' }
const base = '1'.repeat(40)
const tip = '2'.repeat(40)
const other = '3'.repeat(40)
const source: PullSource = { target, from: 'team/fork', head: 'fix/a', remote: 'mine', base: 'release' }
const draft = { title: 'fix', body: '@private\n{owner}/{repo}', draft: true, edits: false, labels: [], reviewers: [], assignees: [] }
const noMore = { hasNextPage: false, endCursor: null }
const page = { nodes: [], pageInfo: noMore }
const match = { number: 42, headRepository: { id: 'F' }, headRefOid: tip, title: draft.title, body: draft.body, isDraft: true, viewerDidAuthor: true }

/** Every command crosses this in-memory boundary, including all writes. */
function fixture() {
  const into = { id: 'R', nameWithOwner: target.slug, viewerPermission: 'WRITE', isArchived: false, parent: null, ref: { target: { oid: base } },
    hasPullRequestsEnabled: true, pullRequestCreationPolicy: 'ALL', pullRequests: { nodes: [] as (typeof match)[], pageInfo: noMore } }
  const from = { id: 'F', nameWithOwner: source.from, viewerPermission: 'WRITE', isArchived: false, owner: { __typename: 'Organization' }, parent: { id: 'R' }, ref: null as { target: { oid: string } } | null }
  const pr = { id: 'P', number: 42, title: draft.title, body: draft.body, isDraft: true, headRefOid: tip, baseRefName: 'release', locked: false, state: 'OPEN', viewerDidAuthor: true,
    viewerCanAssign: true, viewerCanLabel: true, viewerCanUpdate: true, viewerCanClose: true, viewerCanReopen: false, commits: { totalCount: 1 }, milestone: null as { number: number, title: string } | null,
    labels: { ...page, nodes: [] as { name: string }[] }, assignees: page, reviewRequests: page, closingIssuesReferences: page }
  const calls: string[][] = []
  const env = { local: tip, pushURL: 'git@github.com:team/fork.git', stats: '2\t1\t:(glob)*\0', diverged: false, reject: false, lost: false, created: true, offline: false, moved: false, signedIn: 'me' }
  const run: Runner = {
    async git(a) {
      calls.push(a)
      if (a[0] === 'remote') return a.length === 1 ? 'mine\n' : env.pushURL
      if (a[0] === 'rev-parse') return env.local
      if (a[0] === 'cat-file') return ''
      if (a[0] === 'merge-base') {
        if (env.diverged) throw new GitError('diverged', { code: 1, out: '', err: '', cut: false })
        return ''
      }
      if (a[0] === 'log') return `${tip}\0subject\0body\n\0`
      if (a[0] === 'diff') return env.stats
      if (a[0] === '--literal-pathspecs') return 'patch'
      if (a.includes('push')) {
        if (env.reject) throw new Error('push rejected')
        from.ref = { target: { oid: env.moved ? other : tip } }
        return ''
      }
      throw new Error(`Unexpected git: ${a}`)
    },
    async gh(a) {
      calls.push(a)
      const viewer = { login: env.signedIn }
      if (a[1] === 'graphql') {
        if (a[3]?.includes('createPullRequest(')) {
          if (env.created) into.pullRequests.nodes.push(match)
          if (env.lost) throw new Error('response lost')
          return JSON.stringify({ data: { createPullRequest: { pullRequest: { number: 42 } } } })
        }
        if (a[3]?.includes('from:repository')) {
          if (env.offline && into.pullRequests.nodes.length) throw new Error('offline')
          return JSON.stringify({ data: { viewer, from, into } })
        }
        return JSON.stringify({ data: { viewer, repository: { ...into, pullRequest: pr } } })
      }
      if (a[5] === 'labels[]=ok, really') pr.labels.nodes.push({ name: 'ok, really' })
      throw new Error('could not confirm')
    },
  }
  const writes = () => calls.filter(a => a.includes('push') || a.some(x => x.includes('createPullRequest(')) || a.includes('-X'))
  async function attempt(s = source): Promise<CreateAttempt> {
    const { comparison } = await comparePull(run, s)
    return { revision: comparison!.revision, draft }
  }
  return { env, calls, into, from, pr, run, writes, attempt }
}

describe('new pull request', () => {
  test('remote head and nondefault base use pinned revisions, excluding the working tree and a local namesake', async () => {
    const { run, calls, from, writes, env } = fixture()
    from.ref = { target: { oid: tip } }
    env.local = other
    const { comparison: c } = await comparePull(run, { ...source, remote: undefined })
    expect(c).toMatchObject({ additions: 2, deletions: 1, suggestion: { title: 'subject', body: 'body' }, revision: { push: false, head: tip, base } })
    expect(calls.some(a => a.includes(`baseRef=refs/heads/release`))).toBe(true)
    expect(calls.find(a => a[0] === 'log')).toContain(`${base}..${tip}`)
    expect(calls.find(a => a[0] === 'diff')).toContain(`${base}...${tip}`)
    expect(calls.some(a => a.includes('rev-parse'))).toBe(false)
    await comparisonDiff(run, c!.revision, c!.files[0]!)
    expect(calls.at(-1)).toContain('--literal-pathspecs')
    expect(calls.at(-1)?.slice(-2)).toEqual(['--', ':(glob)*'])
    await submitPull(run, { revision: c!.revision, draft })
    expect(writes()).toHaveLength(1)
    expect(writes()[0]).toContain('head=team:fix/a')
    expect(writes()[0]).toContain('from=F')
    expect(writes()[0]).toContain(`body=${draft.body}`)
    expect(writes()[0]?.[writes()[0]!.indexOf(`body=${draft.body}`) - 1]).toBe('-f')
  })

  test('a same-repository head needs no fork prefix, and read-only access cannot publish new commits', async () => {
    const { env, from, run, writes, attempt } = fixture()
    const s = { ...source, from: target.slug }
    Object.assign(from, { id: 'R', nameWithOwner: target.slug, parent: null, viewerPermission: 'READ' })
    env.pushURL = `git@github.com:${target.slug}.git`
    await expect(comparePull(run, s)).rejects.toThrow('cannot publish')
    expect(writes()).toEqual([])
    from.viewerPermission = 'WRITE'
    await submitPull(run, await attempt(s))
    expect(writes()[1]).toContain('head=fix/a')
    expect(writes()[1]).toContain('base=release')
  })

  test('the same head name on another fork is not the same PR; an exact match short-circuits even a stale local tip', async () => {
    const { run, into, writes } = fixture()
    into.pullRequests.nodes.push({ ...match, headRepository: { id: 'Z' } })
    expect((await comparePull(run, source)).comparison?.revision.push).toBe(true)
    into.pullRequests.nodes.push(match)
    expect(await comparePull(run, source)).toEqual({ existing: 42 })
    expect(writes()).toEqual([])
  })

  test('divergent history, empty comparison and multiple push destinations are not publishable', async () => {
    const { env, from, run, writes } = fixture()
    env.stats = ''
    await expect(comparePull(run, source)).rejects.toThrow('No changes')
    from.ref = { target: { oid: other } }
    env.diverged = true
    await expect(comparePull(run, source)).rejects.toThrow('diverged')
    env.pushURL += '\nhttps://github.com/elsewhere/repo.git'
    expect(await pushRemotes(run, target.host)).toEqual([])
    await expect(comparePull(run, source)).rejects.toThrow('destination changed')
    expect(writes()).toEqual([])
  })

  test('rechecks the selected account, local head, base, push URL and duplicate before writing', async () => {
    const { env, into, run, writes, attempt } = fixture()
    const a = await attempt()
    env.signedIn = 'other'
    await expect(submitPull(run, a)).rejects.toThrow('changed')
    env.signedIn = 'me'
    env.local = other
    await expect(submitPull(run, a)).rejects.toThrow('changed')
    env.local = tip
    into.ref.target.oid = other
    await expect(submitPull(run, a)).rejects.toThrow('changed')
    into.ref.target.oid = base
    env.pushURL = 'git@other.github.com:team/fork.git'
    await expect(submitPull(run, a)).rejects.toThrow('destination changed')
    into.pullRequests.nodes.push(match)
    await expect(submitPull(run, a)).rejects.toThrow('#42')
    expect(writes()).toEqual([])
  })

  test('a rejection or remote move after push never triggers creation', async () => {
    const { run, env, writes, attempt } = fixture()
    const a = await attempt()
    env.reject = true
    await expect(submitPull(run, a)).rejects.toThrow('push rejected')
    expect(a.pushed).toBeUndefined()
    env.reject = false
    env.moved = true
    await expect(submitPull(run, a)).rejects.toThrow('changed')
    expect(a.pushed).toBe(true)
    expect(writes()).toHaveLength(2)
    for (const args of writes()) {
      expect(args.slice(-3)).toEqual(['--', 'mine', `${tip}:refs/heads/fix/a`])
      expect(args.some(a => a.includes('force'))).toBe(false)
    }
  })

  test('if creation fails after push, the next comparison uses the now-published head', async () => {
    const { run, env, attempt } = fixture()
    const a = await attempt()
    env.lost = true
    env.created = false
    await expect(submitPull(run, a)).rejects.toThrow('response lost')
    expect(a).toMatchObject({ pushed: true, sent: false })
    expect((await attempt()).revision.push).toBe(false)
  })

  test('double clicks and a lost creation response reconcile without a second create or push', async () => {
    const { run, env, attempt, writes } = fixture()
    const a = await attempt()
    env.lost = env.offline = true
    const first = submitPull(run, a)
    await expect(submitPull(run, a)).rejects.toThrow('in progress')
    await expect(first).rejects.toThrow('offline')
    expect(a.sent).toBe(true)
    env.offline = false
    expect(await submitPull(run, a)).toEqual({ number: 42, missing: [] })
    expect(writes()).toHaveLength(2)
  })

  test('metadata for another request cannot be replayed against this tab', async () => {
    const { run, writes } = fixture()
    await expect(applyPullMetadata(run, target, 42, metadataArgs(43, { ...draft, labels: ['wrong'] }))).rejects.toThrow('#42')
    expect(writes()).toEqual([])
  })

  test('reconciles partial results, preserves comma-bearing labels, and retries only outstanding choices', async () => {
    const { run, pr, writes, attempt } = fixture()
    const a = await attempt()
    a.draft = { ...draft, labels: ['ok, really'], reviewers: ['project/core'], milestone: 8 }
    const result = await submitPull(run, a)
    expect(result.missing.map(a => a[5])).toEqual(['team_reviewers[]=core', 'milestone=8'])
    pr.milestone = { number: 9, title: 'concurrent edit' }
    const before = writes().length
    await applyPullMetadata(run, target, 42, metadataArgs(42, a.draft))
    expect(writes().slice(before).map(a => a[5])).toEqual(['team_reviewers[]=core'])
    pr.viewerDidAuthor = false
    await applyPullMetadata(run, target, 42, result.missing)
    expect(writes()).toHaveLength(before + 1)
  })
})
