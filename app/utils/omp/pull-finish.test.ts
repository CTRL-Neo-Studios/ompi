import { describe, expect, test } from 'bun:test'
import { checkoutPlan, checkoutPull, deleteLocalHead, deleteRemoteHead, finishPull, localHeads, mergeBaseLocally, pullRemotes, pushResolution, readFinish, reviewResolution } from './pull-finish'
import type { Runner } from './repo'

const target = { host: 'github.com', slug: 'project/app', root: '/work/app' }
const head = 'a'.repeat(40), base = 'b'.repeat(40), merged = 'c'.repeat(40)
const revision = { id: 'PR_42', number: 42, state: 'OPEN', headRefName: 'topic/new', baseRefName: 'main', headRefOid: head, baseRefOid: base }
const pageInfo = { hasNextPage: false, endCursor: null }
const rules = { nodes: [], pageInfo }
const source = { id: 'FORK', nameWithOwner: 'person/app', defaultBranchRef: { name: 'main' }, viewerPermission: 'WRITE', isArchived: false }
const headRef = { target: { oid: head }, rules, refUpdateRule: null }
function page(pull: Record<string, unknown> = {}, repo: Record<string, unknown> = {}) {
  return { data: { viewer: { login: 'person' }, repository: {
    nameWithOwner: target.slug, isArchived: false, viewerPermission: 'WRITE', mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: true, autoMergeAllowed: true, deleteBranchOnMerge: false,
    pullRequest: {
      ...revision, isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: null,
      canBeRebased: true, viewerCanUpdateBranch: false, viewerCanDeleteHeadRef: false, maintainerCanModify: false,
      headRepository: source, headRef, baseRef: { refUpdateRule: null, rules },
      isMergeQueueEnabled: false, isInMergeQueue: false, mergeQueue: null, mergeQueueEntry: null,
      viewerCanEnableAutoMerge: false, viewerCanDisableAutoMerge: false, autoMergeRequest: null,
      commits: { nodes: [{ commit: { oid: head, statusCheckRollup: null } }] }, reviewThreads: { nodes: [], pageInfo }, ...pull,
    }, ...repo,
  } } }
}
function checks(nodes: object[], cursor?: string) {
  return { nodes: [{ commit: { oid: head, statusCheckRollup: { state: 'FAILURE', contexts: { nodes, pageInfo: cursor ? { hasNextPage: true, endCursor: cursor } : pageInfo } } } }] }
}
const github = (responses: object[], git?: Runner['git']) => {
  const calls: string[][] = []
  const run: Runner = {
    gh: async (args) => {
      calls.push(args)
      if (!responses.length) throw new Error('Unexpected GitHub action')
      const response = responses.shift()
      if (response instanceof Error) throw response
      return JSON.stringify(response)
    },
    git: git ?? (async () => { throw new Error('Unexpected local action') }),
  }
  return { calls, run }
}
const resulting = (status: object) => ({ data: { result: { pullRequest: { state: 'OPEN', isInMergeQueue: false, autoMergeRequest: null, ...status } } } })

describe('pull finish', () => {
  test('pending, failed and missing required checks, unsafe details and unresolved conversations across pages', async () => {
    const protection = { refUpdateRule: null, rules: { pageInfo, nodes: [
      { type: 'PULL_REQUEST', parameters: { requiredApprovingReviewCount: 2, requiredReviewThreadResolution: true, allowedMergeMethods: ['SQUASH'] } },
      { type: 'REQUIRED_STATUS_CHECKS', parameters: { requiredStatusChecks: [{ context: 'lint' }] } },
    ] } }
    const { run, calls } = github([
      page({ baseRef: protection, commits: checks([{ name: 'build', status: 'IN_PROGRESS', conclusion: null, isRequired: true, detailsUrl: 'file:///untrusted' }], 'second'), reviewThreads: { nodes: [{ isResolved: true }], pageInfo: { hasNextPage: true, endCursor: 'threads' } } }),
      page({ baseRef: protection, commits: checks([{ context: 'test', state: 'FAILURE', isRequired: true, targetUrl: 'https://ci.example/run' }]), reviewThreads: { nodes: [{ isResolved: false }], pageInfo } }),
    ])
    const f = await readFinish(run, target, revision)
    expect(calls[1]).toEqual(expect.arrayContaining(['c=second', 't=threads', 'owner=project', 'repo=app']))
    expect(f).toMatchObject({ approvals: 2, resolve: true, pending: 2, failed: 1, unresolved: 1, methods: ['SQUASH'] })
    expect(f.checks).toEqual([
      { name: 'build', state: 'pending', url: undefined, required: true },
      { name: 'test', state: 'fail', url: 'https://ci.example/run', required: true },
      { name: 'lint', state: 'pending', required: true },
    ])
    expect(f.primary).toBeUndefined()
  })

  test('unknown merge status, conflicts, drafts, read-only access and missing approvals never mean ready', async () => {
    for (const response of [page({ mergeable: 'UNKNOWN' }), page({ mergeStateStatus: 'UNKNOWN' }), page({ mergeable: 'CONFLICTING' }), page({ isDraft: true }), page({}, { viewerPermission: null }), page({ reviewDecision: 'CHANGES_REQUESTED' }), page({ reviewDecision: 'REVIEW_REQUIRED' })]) {
      const f = await readFinish(github([response]).run, target, revision)
      expect(f.primary).toBeUndefined()
      expect(f.reason).not.toBe('')
    }
  })

  test('rechecks the reviewed head, target repository and permitted method before mutation', async () => {
    for (const changed of [page({ headRefOid: merged }), page({ baseRefName: 'other' }), page({}, { nameWithOwner: 'wrong/app' }), page({}, { mergeCommitAllowed: false }), page({ isMergeQueueEnabled: true })]) {
      const { run, calls } = github([page(), changed])
      const f = await readFinish(run, target, revision)
      await expect(finishPull(run, target, f, 'merge', 'MERGE', 'Title', 'Body')).rejects.toThrow('changed')
      expect(calls).toHaveLength(2)
    }
  })

  test('merge sends the exact SHA and user text as raw values, never deletes a branch', async () => {
    const { run, calls } = github([page(), page(), resulting({ state: 'MERGED' })])
    const f = await readFinish(run, target, revision)
    const body = '@not-a-file\n{owner} $input'
    expect(await finishPull(run, target, f, 'merge', 'SQUASH', 'Subject', body)).toBe('Merged on GitHub.')
    expect(calls[2]).toEqual(expect.arrayContaining([`oid=${head}`, 'id=PR_42', 'title=Subject', `body=${body}`]))
    expect(calls[2]?.join(' ')).toContain('expectedHeadOid:$oid,mergeMethod:SQUASH')
    expect(calls[2]?.join(' ')).not.toMatch(/admin|delete/i)
  })

  test('update requires the viewer capability and an explicit rebase choice', async () => {
    const behind = page({ viewerCanUpdateBranch: true, mergeStateStatus: 'BEHIND' })
    const { run, calls } = github([behind, behind, resulting({})])
    const f = await readFinish(run, target, revision)
    expect(f.updates).toEqual(['MERGE', 'REBASE'])
    await finishPull(run, target, f, 'update', 'REBASE', '', '')
    expect(calls[2]?.join(' ')).toContain('expectedHeadOid:$oid')
    expect(calls[2]?.join(' ')).toContain('updateMethod:REBASE')
    const protectedHead = { ...headRef, rules: { pageInfo, nodes: [{ type: 'NON_FAST_FORWARD' }] } }
    expect((await readFinish(github([page({ headRef: protectedHead, viewerCanUpdateBranch: true })]).run, target, revision)).updates).toEqual(['MERGE'])
  })

  test('auto-merge and queue have separate cancellation paths, and queuing is not merging', async () => {
    const auto = page({ viewerCanEnableAutoMerge: true, mergeStateStatus: 'BLOCKED' })
    const enabled = page({ viewerCanDisableAutoMerge: true, autoMergeRequest: { mergeMethod: 'MERGE', enabledAt: 'today' } })
    const queue = page({ isMergeQueueEnabled: true })
    const queued = page({ isMergeQueueEnabled: true, isInMergeQueue: true, mergeQueueEntry: { id: 'ENTRY', state: 'QUEUED', position: 2 } })
    const entry = (isInMergeQueue: boolean) => ({ data: { result: { mergeQueueEntry: { pullRequest: { state: 'OPEN', isInMergeQueue } } } } })
    const { run, calls } = github([auto, auto, resulting({ autoMergeRequest: { enabledAt: 'today' } }), enabled, enabled, resulting({}), queue, queue, entry(true), queued, queued, entry(false)])
    const action = async (name: 'auto' | 'cancel' | 'queue' | 'leave') => {
      const f = await readFinish(run, target, revision)
      expect(f.primary).toBe(name)
      expect(f.canDelete).toBe(false)
      return finishPull(run, target, f, name, 'MERGE', 'Title', '')
    }
    expect(await action('auto')).toContain('Auto-merge enabled')
    expect(await action('cancel')).toContain('Not queued')
    expect(await action('queue')).toContain('Not merged yet')
    expect(await action('leave')).toContain('Not queued')
    expect(calls[2]?.join(' ')).toContain('enablePullRequestAutoMerge')
    expect(calls[5]?.join(' ')).toContain('disablePullRequestAutoMerge')
    expect(calls[8]?.join(' ')).toContain('enqueuePullRequest(input:{pullRequestId:$id,expectedHeadOid:$oid}')
    expect(calls[11]?.join(' ')).toContain('dequeuePullRequest(input:{id:$id}')
  })
})

const remotes = 'origin\tgit@github.com:person/app.git (fetch)\norigin\tgit@github.com:person/app.git (push)\nupstream\thttps://github.com/project/app.git (fetch)\nupstream\thttps://github.com/project/app.git (push)\n'
const gitOutput = (args: string[]) => {
  if (args[0] === 'remote') return remotes
  if (args[1] === '--show-prefix') return '\n'
  throw new Error(`Unexpected ${args.join(' ')}`)
}

describe('checkout and cleanup', () => {
  test('fetches the bound repository PR, never a fork’s same number, and refuses a changed revision', async () => {
    const commands: string[][] = []
    const { run } = github([page(), page()], async (args) => {
      commands.push(args)
      if (args[0] === 'fetch') return ''
      if (args[1] === '--verify') return merged
      return gitOutput(args)
    })
    const f = await readFinish(run, target, revision)
    const plan = checkoutPlan(target, f, true, ['pr-42-aaaaaaaa'])
    expect(plan.cwd).toBe('/work/app-pr-42-aaaaaaaa-2')
    await expect(checkoutPull(run, target, f, 'upstream', plan, false)).rejects.toThrow('changed')
    expect(commands.find(c => c[0] === 'fetch')?.slice(-2)).toEqual(['upstream', 'refs/pull/42/head'])
    expect(commands.some(c => c[0] === 'worktree' || c[0] === 'switch')).toBe(false)
  })

  test('worktree conflict stops before push, and a merge is published only to the verified fork', async () => {
    const conflict = page({ mergeable: 'CONFLICTING' })
    let tip = head
    const pushes: string[][] = []
    const { run } = github([conflict, conflict], async (args, cwd) => {
      if (args[0] === 'status') return `# branch.oid ${tip}\n# branch.head pr-42-aaaaaaaa\n`
      if (args[0] === 'merge') {
        expect(cwd).toBe('/work/app-pr-42-aaaaaaaa')
        throw new Error('Git stopped')
      }
      if (args[0] === 'ls-files') return `100644 ${head} 2\tf.txt\0`
      if (args[0] === 'show') return `${head} ${base}`
      if (args[0] === 'diff') return 'f.txt | 1 +'
      if (args[1] === 'get-url') return 'git@github.com:person/app.git'
      if (args.includes('push')) {
        pushes.push(args)
        return ''
      }
      return gitOutput(args)
    })
    const f = await readFinish(run, target, revision)
    const plan = checkoutPlan(target, f, true, [])
    expect(await mergeBaseLocally(run, plan)).toBe('conflict')
    await expect(reviewResolution(run, plan)).rejects.toThrow('Finish the merge')
    expect(pushes).toHaveLength(0)
    tip = merged
    const result = await reviewResolution(run, plan)
    await pushResolution(run, target, f, plan, result.sha, 'origin')
    expect(pushes[0]?.slice(-2)).toEqual(['origin', `${merged}:refs/heads/topic/new`])
    expect(pushes[0]?.join(' ')).not.toContain('--force')
  })

  test('refuses to use a parent repository if the bound checkout disappeared', async () => {
    const { run } = github([page()], async args => args[1] === '--show-prefix' ? 'app/\n' : gitOutput(args))
    const f = await readFinish(run, target, revision)
    await expect(pullRemotes(run, target, f)).rejects.toThrow('checkout changed')
  })

  test('multiple push URLs or a different host never identify a safe destination', async () => {
    const { run } = github([page()], async args => args[0] === 'remote' ? `${remotes}origin\tgit@elsewhere.org:person/app.git (push)\n` : gitOutput(args))
    const f = await readFinish(run, target, revision)
    expect(await pullRemotes(run, target, f)).toEqual({ base: ['upstream'], head: ['origin'], push: [] })
  })

  test('cleanup is separate, scoped to an unchanged fork branch, and preserves merge success on deletion failure', async () => {
    const closed = { ...revision, state: 'MERGED' }
    const response = page({ ...closed, viewerCanDeleteHeadRef: true })
    const { run, calls } = github([response, response, response, new Error('Branch deletion denied')], async (args) => {
      if (args[0] === 'for-each-ref') return ['topic/new', 'old', 'held', 'other'].map((name, i) => [`refs/heads/${name}`, i === 1 ? merged : head, i === 2 ? '/active' : '', i === 3 ? 'upstream' : 'origin', 'refs/heads/topic/new', ''].join('\0')).join('\n')
      if (args[0] === 'branch') throw new Error('not fully merged')
      return gitOutput(args)
    })
    const f = await readFinish(run, target, closed)
    expect(await localHeads(run, target, f)).toEqual(['topic/new'])
    await expect(deleteLocalHead(run, target, f, 'topic/new')).rejects.toThrow('not fully merged')
    expect(f.reason).toBe('Merged')
    await expect(deleteRemoteHead(run, target, f)).rejects.toThrow('Branch deletion denied')
    expect(calls[3]).toEqual(expect.arrayContaining(['repo=FORK', 'ref=refs/heads/topic/new', `oid=${head}`]))
    expect(calls[3]?.join(' ')).toContain('beforeOid:$oid')
    const moved = github([page({ ...closed, viewerCanDeleteHeadRef: true, headRef: { ...headRef, target: { oid: merged } } })])
    await expect(deleteRemoteHead(moved.run, target, f)).rejects.toThrow('changed')
    expect(moved.calls).toHaveLength(1)
  })
})
