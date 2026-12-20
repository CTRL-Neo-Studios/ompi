// W70.5. GitHub's merge policy, checks and conversations for one exact revision.
import { z } from 'zod'
import { webUrl } from '../links'
import { sameFolder } from '../paths'
import { checksOf, stopped, worktreeFolder } from './repo'
import type { CheckState, Pull, Runner } from './repo'
import { remoteRepo, sameRepo } from './pulls'
import type { PullTarget } from './pulls'

const QUERY = `query($owner:String!, $repo:String!, $number:Int!, $id:ID!, $checks:Boolean!, $threads:Boolean!, $c:String, $t:String) {
  viewer { login }
  repository(owner:$owner, name:$repo) {
    nameWithOwner isArchived viewerPermission mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed autoMergeAllowed deleteBranchOnMerge
    pullRequest(number:$number) {
      id number state isDraft baseRefName baseRefOid headRefName headRefOid mergeable mergeStateStatus reviewDecision
      canBeRebased viewerCanUpdateBranch viewerCanDeleteHeadRef maintainerCanModify
      headRepository { id nameWithOwner isArchived viewerPermission defaultBranchRef { name } }
      headRef { target { oid } refUpdateRule { allowsDeletions allowsForcePushes requiresLinearHistory viewerCanPush }
        rules(first:100) { nodes { type } pageInfo { hasNextPage } } }
      baseRef {
        refUpdateRule { requiredApprovingReviewCount requiresCodeOwnerReviews requiresConversationResolution requiresLinearHistory requiredStatusCheckContexts }
        rules(first:100) { nodes { type parameters {
          ... on PullRequestParameters { allowedMergeMethods requireCodeOwnerReview requiredApprovingReviewCount requiredReviewThreadResolution }
          ... on RequiredStatusChecksParameters { requiredStatusChecks { context } }
        }} pageInfo { hasNextPage } }
      }
      isMergeQueueEnabled isInMergeQueue mergeQueue { configuration { mergeMethod } } mergeQueueEntry { id state position }
      viewerCanEnableAutoMerge viewerCanDisableAutoMerge autoMergeRequest { mergeMethod enabledAt }
      commits(last:1) @include(if:$checks) { nodes { commit { oid statusCheckRollup { state contexts(first:100,after:$c) {
        nodes {
          ... on CheckRun { name status conclusion detailsUrl isRequired(pullRequestId:$id) }
          ... on StatusContext { context state targetUrl isRequired(pullRequestId:$id) }
        } pageInfo { hasNextPage endCursor }
      } } } } }
      reviewThreads(first:100,after:$t) @include(if:$threads) { nodes { isResolved } pageInfo { hasNextPage endCursor } }
    }
  }
}`

const str = z.string()
const bool = z.boolean()
const oid = str.regex(/^[0-9a-f]{40}$/)
const pageInfo = z.object({ hasNextPage: bool, endCursor: str.nullable() })
const rules = z.object({
  nodes: z.array(z.object({
    type: str,
    parameters: z.object({
      allowedMergeMethods: z.array(str).nullish(), requireCodeOwnerReview: bool.optional(), requiredApprovingReviewCount: z.number().optional(),
      requiredReviewThreadResolution: bool.optional(), requiredStatusChecks: z.array(z.object({ context: str })).optional(),
    }).nullish(),
  })),
  pageInfo: z.object({ hasNextPage: bool }),
}).nullable()
const contexts = z.object({
  nodes: z.array(z.union([
    z.object({ name: str, status: str, conclusion: str.nullable(), detailsUrl: str.nullable(), isRequired: bool }),
    z.object({ context: str, state: str, targetUrl: str.nullable(), isRequired: bool }),
  ])),
  pageInfo,
})
const revision = z.object({ id: str.min(1), number: z.number().int().positive(), state: z.enum(['OPEN', 'CLOSED', 'MERGED']), baseRefName: str, baseRefOid: oid, headRefName: str, headRefOid: oid })
const policy = z.object({
  viewer: z.object({ login: str.min(1) }),
  repository: z.object({
    nameWithOwner: str, isArchived: bool, viewerPermission: str.nullable(), mergeCommitAllowed: bool, squashMergeAllowed: bool, rebaseMergeAllowed: bool, autoMergeAllowed: bool, deleteBranchOnMerge: bool,
    pullRequest: revision.extend({
      isDraft: bool, mergeable: str, mergeStateStatus: str, reviewDecision: str.nullable(),
      canBeRebased: bool, viewerCanUpdateBranch: bool, viewerCanDeleteHeadRef: bool, maintainerCanModify: bool,
      headRepository: z.object({ id: str, nameWithOwner: str, isArchived: bool, viewerPermission: str.nullable(), defaultBranchRef: z.object({ name: str }).nullable() }).nullable(),
      headRef: z.object({ target: z.object({ oid }), refUpdateRule: z.object({ allowsDeletions: bool, allowsForcePushes: bool, requiresLinearHistory: bool, viewerCanPush: bool }).nullable(), rules }).nullable(),
      baseRef: z.object({ refUpdateRule: z.object({ requiredApprovingReviewCount: z.number().nullable(), requiresCodeOwnerReviews: bool, requiresConversationResolution: bool, requiresLinearHistory: bool, requiredStatusCheckContexts: z.array(str).nullable() }).nullable(), rules }).nullable(),
      isMergeQueueEnabled: bool, isInMergeQueue: bool, mergeQueue: z.object({ configuration: z.object({ mergeMethod: str.nullable() }).nullable() }).nullable(),
      mergeQueueEntry: z.object({ id: str, state: str, position: z.number().nullable() }).nullable(),
      viewerCanEnableAutoMerge: bool, viewerCanDisableAutoMerge: bool, autoMergeRequest: z.object({ mergeMethod: str, enabledAt: str.nullable() }).nullable(),
      commits: z.object({ nodes: z.array(z.object({ commit: z.object({ oid, statusCheckRollup: z.object({ state: str, contexts }).nullable() }) })) }).optional(),
      reviewThreads: z.object({ nodes: z.array(z.object({ isResolved: bool })), pageInfo }).optional(),
    }),
  }),
})

type Revision = Pick<Pull, keyof typeof revision.shape>
type Policy = z.infer<typeof policy>
type Check = CheckState & { required: boolean }
export type MergeMethod = 'MERGE' | 'SQUASH' | 'REBASE'
export type FinishAction = 'merge' | 'auto' | 'queue' | 'cancel' | 'leave' | 'update'
export interface Finish {
  p: Policy['repository']['pullRequest']
  viewer: string
  slug: string
  deleteOnMerge: boolean
  checks: Check[]
  pending: number
  failed: number
  status?: string
  unresolved: number
  approvals: number
  owners: boolean
  resolve: boolean
  protected: boolean
  ruleNames: string[]
  incomplete: boolean
  methods: MergeMethod[]
  updates: MergeMethod[]
  queue: boolean
  queued: boolean
  conflict: boolean
  closed: boolean
  exactHead: boolean
  canPush: boolean
  canDelete: boolean
  primary?: FinishAction
  reason: string
}
const canWrite = (permission: string | null) => permission === 'WRITE' || permission === 'MAINTAIN' || permission === 'ADMIN'
const changed = () => new Error('The request, account or branch changed. Refresh and review the new revision first.')
const sameRevision = (a: Revision, b: Revision) => a.id === b.id && a.number === b.number && a.state === b.state && a.headRefName === b.headRefName && a.baseRefName === b.baseRefName && a.headRefOid === b.headRefOid && a.baseRefOid === b.baseRefOid

function next(page: z.infer<typeof pageInfo>, previous?: string) {
  if (!page.hasNextPage) return undefined
  if (!page.endCursor || page.endCursor === previous) throw new Error('GitHub did not return the next page. Checks and conversations are incomplete.')
  return page.endCursor
}

export async function readFinish(run: Runner, target: PullTarget, expected: Revision): Promise<Finish> {
  const [owner, name] = target.slug.split('/')
  const checks: Check[] = []
  let unresolved = 0
  let status: string | undefined
  let data: Policy | undefined
  let c: string | undefined, t: string | undefined
  do {
    const readChecks = !data || !!c
    const readThreads = !data || !!t
    const raw = await run.gh(['api', 'graphql', '-f', `query=${QUERY}`, '-f', `owner=${owner}`, '-f', `repo=${name}`, '-F', `number=${expected.number}`, '-f', `id=${expected.id}`,
      '-F', `checks=${readChecks}`, '-F', `threads=${readThreads}`, ...(c ? ['-f', `c=${c}`] : []), ...(t ? ['-f', `t=${t}`] : [])])
    const page = policy.parse(JSON.parse(raw).data)
    const p = page.repository.pullRequest
    if (page.repository.nameWithOwner.toLowerCase() !== target.slug.toLowerCase() || !sameRevision(p, expected) || (data && page.viewer.login !== data.viewer.login)) throw changed()
    if (readChecks) {
      const commit = p.commits?.nodes[0]?.commit
      if (commit?.oid !== expected.headRefOid) throw changed()
      const rollup = commit.statusCheckRollup
      if (c && rollup?.state !== status) throw changed()
      status = rollup?.state
      if (rollup) {
        const nodes = rollup.contexts.nodes
        checksOf(nodes).forEach((check, i) => {
          const node = nodes[i]!
          if ('conclusion' in node && node.conclusion === 'STALE') check.state = 'pending'
          checks.push({ ...check, url: webUrl(check.url), required: node.isRequired })
        })
        c = next(rollup.contexts.pageInfo, c)
      }
    }
    if (readThreads) {
      if (!p.reviewThreads) throw new Error('GitHub did not return the review threads.')
      for (const thread of p.reviewThreads.nodes) if (!thread.isResolved) unresolved++
      t = next(p.reviewThreads.pageInfo, t)
    }
    data = page
  } while (c || t)
  return finishState(data, checks, unresolved, status)
}

function finishState({ repository: repo, viewer }: Policy, checks: Check[], unresolved: number, status?: string): Finish {
  const p = repo.pullRequest
  const base = p.baseRef?.refUpdateRule
  const rules = p.baseRef?.rules?.nodes ?? []
  const head = p.headRef?.refUpdateRule
  const headRules = p.headRef?.rules?.nodes.map(r => r.type) ?? []
  const required = new Set(base?.requiredStatusCheckContexts)
  let approvals = base?.requiredApprovingReviewCount ?? 0
  let resolve = !!base?.requiresConversationResolution
  let owners = !!base?.requiresCodeOwnerReviews
  let methods: MergeMethod[] = []
  if (repo.mergeCommitAllowed && !base?.requiresLinearHistory) methods.push('MERGE')
  if (repo.squashMergeAllowed) methods.push('SQUASH')
  if (repo.rebaseMergeAllowed && p.canBeRebased) methods.push('REBASE')
  for (const { type, parameters: r } of rules) {
    if (type === 'REQUIRED_LINEAR_HISTORY') methods = methods.filter(m => m !== 'MERGE')
    const allowed = r?.allowedMergeMethods
    if (allowed) methods = methods.filter(m => allowed.includes(m))
    for (const check of r?.requiredStatusChecks ?? []) required.add(check.context)
    approvals = Math.max(approvals, r?.requiredApprovingReviewCount ?? 0)
    resolve ||= type === 'REQUIRED_REVIEW_THREAD_RESOLUTION' || !!r?.requiredReviewThreadResolution
    owners ||= !!r?.requireCodeOwnerReview
  }
  for (const check of checks) if (check.required) required.delete(check.name)
  for (const name of required) checks.push({ name, required: true, state: 'pending' })
  const pending = checks.filter(c => c.state === 'pending').length
  const failed = checks.filter(c => c.state === 'fail').length
  const queue = p.isMergeQueueEnabled || !!p.mergeQueue || rules.some(r => r.type === 'MERGE_QUEUE')
  const queued = p.isInMergeQueue || !!p.mergeQueueEntry
  const conflict = p.mergeable === 'CONFLICTING' || p.mergeStateStatus === 'DIRTY'
  const writable = !repo.isArchived && canWrite(repo.viewerPermission)
  const source = p.headRepository
  const exactHead = !!source && !source.isArchived && p.headRef?.target.oid === p.headRefOid
  const headKnown = exactHead && !!p.headRef?.rules && !p.headRef.rules.pageInfo.hasNextPage
  const updates: MergeMethod[] = []
  const canUpdate = p.state === 'OPEN' && !repo.isArchived && headKnown && !queued && !p.autoMergeRequest && !headRules.includes('LOCK_BRANCH')
  const linear = head?.requiresLinearHistory || headRules.includes('REQUIRED_LINEAR_HISTORY')
  if (canUpdate && !conflict && p.viewerCanUpdateBranch && p.mergeable === 'MERGEABLE') {
    if (!linear) updates.push('MERGE')
    if (p.canBeRebased && (!head || head.allowsForcePushes) && !headRules.includes('NON_FAST_FORWARD')) updates.push('REBASE')
  }
  const canPush = canUpdate && !linear && (!head || head.viewerCanPush) && (canWrite(source!.viewerPermission) || (writable && p.maintainerCanModify))
  const closed = p.state === 'MERGED' || p.state === 'CLOSED'
  const canDelete = closed && !queued && !p.autoMergeRequest && !repo.isArchived && headKnown && p.viewerCanDeleteHeadRef && canWrite(source!.viewerPermission)
    && !!source!.defaultBranchRef && source!.defaultBranchRef.name !== p.headRefName && (!head || head.allowsDeletions) && !headRules.includes('DELETION')
  const unknown = p.mergeable !== 'MERGEABLE' || !['CLEAN', 'HAS_HOOKS', 'UNSTABLE', 'BEHIND', 'BLOCKED'].includes(p.mergeStateStatus)
    || (status !== undefined && !['SUCCESS', 'FAILURE', 'ERROR', 'PENDING', 'EXPECTED'].includes(status))
    || ((status === 'FAILURE' || status === 'ERROR') && !failed)
    || (p.reviewDecision !== null && !['APPROVED', 'CHANGES_REQUESTED', 'REVIEW_REQUIRED'].includes(p.reviewDecision))
    || (!!p.headRef && p.headRef.target.oid !== p.headRefOid)
  const review = p.reviewDecision === 'CHANGES_REQUESTED' ? 'Changes requested' : p.reviewDecision === 'REVIEW_REQUIRED' || ((approvals || owners) && p.reviewDecision !== 'APPROVED') ? 'Approval required' : ''
  const incomplete = !p.baseRef?.rules || p.baseRef.rules.pageInfo.hasNextPage || rules.some(r => r.type === 'UNKNOWN')
  const waiting = review || (resolve && unresolved ? 'Resolve conversations first' : '')
    || (checks.some(c => c.required && c.state === 'fail') ? 'Required checks failed' : '')
    || (pending || status === 'PENDING' || status === 'EXPECTED' ? 'Waiting for checks' : '')
    || (p.mergeStateStatus === 'BEHIND' ? 'Branch out of date' : '')
    || (p.mergeStateStatus === 'BLOCKED' && (!queue || p.viewerCanEnableAutoMerge) ? 'Blocked by GitHub' : '')
  let reason = ''
  let primary: FinishAction | undefined
  if (queued) {
    reason = `Queued${p.mergeQueueEntry ? ` · ${p.mergeQueueEntry.state.toLowerCase()} · position ${p.mergeQueueEntry.position ?? 'unknown'}` : ''}`
    if (writable && !closed) primary = 'leave'
  }
  else if (p.autoMergeRequest) {
    reason = queue ? 'Automatic queue entry enabled' : `Auto-merge enabled · ${p.autoMergeRequest.mergeMethod.toLowerCase()}`
    if (!repo.isArchived && !closed && p.viewerCanDisableAutoMerge) primary = 'cancel'
  }
  else if (closed) reason = p.state === 'MERGED' ? 'Merged' : 'Closed'
  else if (repo.isArchived) reason = 'Archived repository'
  else if (conflict) reason = 'Conflicts with the base branch'
  else if (p.isDraft) reason = 'Mark ready before merging'
  else if (!writable) reason = `@${viewer.login} needs write access to merge`
  else if (unknown) reason = 'Merge status unknown · refresh to recheck'
  else if (incomplete) reason = 'Branch rules unavailable or over the 100-rule limit'
  else if (!queue && !methods.length) reason = 'No permitted merge method'
  else if (waiting) {
    reason = waiting
    if (repo.autoMergeAllowed && p.viewerCanEnableAutoMerge) primary = 'auto'
  }
  else if (queue) primary = 'queue'
  else if (p.mergeStateStatus === 'UNSTABLE' && !failed) reason = 'Non-passing status · refresh to recheck'
  else primary = 'merge'
  return { p, viewer: viewer.login, slug: repo.nameWithOwner, deleteOnMerge: repo.deleteBranchOnMerge, checks, pending, failed, status, unresolved, approvals, owners, resolve, protected: !!base || !!rules.length, ruleNames: rules.map(r => r.type), incomplete, methods, updates, queue, queued, conflict, closed, exactHead, canPush, canDelete, primary, reason }
}

export function sameFinish(a: Finish, b: Finish) {
  return sameRevision(a.p, b.p) && a.viewer === b.viewer && a.slug === b.slug && a.p.headRepository?.id === b.p.headRepository?.id
    && a.p.headRepository?.nameWithOwner === b.p.headRepository?.nameWithOwner && a.p.mergeQueue?.configuration?.mergeMethod === b.p.mergeQueue?.configuration?.mergeMethod
    && a.queue === b.queue && a.queued === b.queued && a.p.mergeQueueEntry?.id === b.p.mergeQueueEntry?.id && a.p.autoMergeRequest?.enabledAt === b.p.autoMergeRequest?.enabledAt && a.deleteOnMerge === b.deleteOnMerge
}

async function recheck(run: Runner, target: PullTarget, expected: Finish) {
  const current = await readFinish(run, target, expected.p)
  if (!sameFinish(current, expected)) throw changed()
  return current
}

const mutation = { merge: 'mergePullRequest', queue: 'enqueuePullRequest', leave: 'dequeuePullRequest', auto: 'enablePullRequestAutoMerge', cancel: 'disablePullRequestAutoMerge', update: 'updatePullRequestBranch' }
export async function finishPull(run: Runner, target: PullTarget, expected: Finish, action: FinishAction, method: MergeMethod | undefined, title: string, body: string) {
  const f = await recheck(run, target, expected)
  const vars = ['$id:ID!']
  const input = [action === 'leave' ? 'id:$id' : 'pullRequestId:$id']
  const args = ['-f', `id=${f.p.id}`]
  if (action === 'update') {
    if (!method || !f.updates.includes(method)) throw changed()
    input.push(`updateMethod:${method}`)
  }
  else if (action !== f.primary) throw changed()
  if (action !== 'cancel' && action !== 'leave') {
    vars.push('$oid:GitObjectID!')
    input.push('expectedHeadOid:$oid')
    args.push('-f', `oid=${f.p.headRefOid}`)
  }
  if (action === 'merge' || (action === 'auto' && !f.queue)) {
    if (!method || !f.methods.includes(method)) throw changed()
    input.push(`mergeMethod:${method}`)
    if (method !== 'REBASE') {
      if (!title.trim()) throw new Error('Enter a commit title.')
      vars.push('$title:String!', '$body:String!')
      input.push('commitHeadline:$title', 'commitBody:$body')
      args.push('-f', `title=${title.trim()}`, '-f', `body=${body}`)
    }
  }
  const queued = action === 'queue' || action === 'leave'
  const result = 'pullRequest { state isInMergeQueue autoMergeRequest { enabledAt } }'
  const query = `mutation(${vars.join(',')}) { result:${mutation[action]}(input:{${input.join(',')}}) { ${queued ? `mergeQueueEntry { ${result} }` : result} } }`
  const response = JSON.parse(await run.gh(['api', 'graphql', '-f', `query=${query}`, ...args])).data?.result
  const p = (queued ? response?.mergeQueueEntry : response)?.pullRequest
  if (p?.state === 'MERGED') return 'Merged on GitHub.'
  if (p?.isInMergeQueue) return 'In the merge queue. Not merged yet.'
  if (p?.autoMergeRequest) return 'Auto-merge enabled. Not merged yet.'
  if (p?.state !== 'OPEN') throw new Error('GitHub did not confirm the outcome. Refresh before trying again.')
  if (action === 'update') return 'Branch update requested. Recheck the head and checks on GitHub.'
  return 'Open on GitHub. Not queued or set to auto-merge.'
}

/** Compare-and-delete on the actual head repository, never the base by assumption. */
export async function deleteRemoteHead(run: Runner, target: PullTarget, expected: Finish) {
  const f = await recheck(run, target, expected)
  if (!f.canDelete || !f.p.headRepository) throw changed()
  const query = `mutation($repo:ID!, $ref:GitRefname!, $oid:GitObjectID!) { updateRefs(input:{repositoryId:$repo,refUpdates:[{name:$ref,beforeOid:$oid,afterOid:"0000000000000000000000000000000000000000"}]}) { clientMutationId } }`
  const raw = await run.gh(['api', 'graphql', '-f', `query=${query}`, '-f', `repo=${f.p.headRepository.id}`, '-f', `ref=refs/heads/${f.p.headRefName}`, '-f', `oid=${f.p.headRefOid}`])
  if (!JSON.parse(raw).data?.updateRefs) throw new Error('GitHub did not confirm branch deletion.')
}

// Local operations use only remotes verified in the bound checkout. Never fall back to origin.
async function verifyRoot(run: Runner, target: PullTarget) {
  const root = (await run.git(['rev-parse', '--show-toplevel'])).trimEnd()
  if (sameFolder(root) !== sameFolder(target.root)) throw new Error('The local checkout changed. Reopen this request from the right folder.')
}

export async function pullRemotes(run: Runner, target: PullTarget, f: Finish) {
  await verifyRoot(run, target)
  const base: string[] = [], head: string[] = [], push: string[] = []
  const source = f.p.headRepository?.nameWithOwner
  const pushes = new Map<string, string[]>()
  for (const line of (await run.git(['remote', '-v'])).split('\n')) {
    const match = /^([^\s-]\S*)\t(.*) \((fetch|push)\)$/.exec(line)
    if (!match) continue
    const name = match[1]!, url = match[2]!
    if (match[3] === 'push') {
      const all = pushes.get(name) ?? []
      all.push(url)
      pushes.set(name, all)
      continue
    }
    const dest = remoteRepo(url)
    if (dest && sameRepo(dest, target)) base.push(name)
    if (dest && source && sameRepo(dest, { host: target.host, slug: source })) head.push(name)
  }
  for (const [name, urls] of pushes) {
    const dest = urls.length === 1 && remoteRepo(urls[0]!)
    if (dest && source && sameRepo(dest, { host: target.host, slug: source })) push.push(name)
  }
  return { base, head, push }
}

export interface PullCheckout { cwd: string, branch: string, head: string, base: string }
export function checkoutPlan(target: PullTarget, f: Finish, worktree: boolean, existing: string[]): PullCheckout {
  const stem = `pr-${f.p.number}-${f.p.headRefOid.slice(0, 8)}`
  let branch = stem
  for (let i = 2; existing.includes(branch); i++) branch = `${stem}-${i}`
  return { branch, cwd: worktree ? worktreeFolder(target.root, branch) : target.root, head: f.p.headRefOid, base: f.p.baseRefOid }
}

async function fetchRevision(run: Runner, remote: string, ref: string, sha: string) {
  await run.git(['fetch', '--no-tags', '--no-recurse-submodules', '--refmap=', '--', remote, ref])
  if ((await run.git(['rev-parse', '--verify', 'FETCH_HEAD^{commit}'])).trim() !== sha) throw changed()
}

export async function checkoutPull(run: Runner, target: PullTarget, expected: Finish, remote: string, plan: PullCheckout, resolve: boolean) {
  const f = await recheck(run, target, expected)
  const remotes = await pullRemotes(run, target, f)
  const base = remotes.base.includes(remote)
  if (plan.head !== f.p.headRefOid || plan.base !== f.p.baseRefOid || (!base && (!remotes.head.includes(remote) || !f.exactHead))) throw changed()
  if (resolve) {
    if (!base || !f.conflict || f.closed || plan.cwd === target.root) throw changed()
    await fetchRevision(run, remote, `refs/heads/${f.p.baseRefName}`, plan.base)
  }
  await fetchRevision(run, remote, base ? `refs/pull/${f.p.number}/head` : `refs/heads/${f.p.headRefName}`, plan.head)
  if (plan.cwd === target.root) await run.git(['switch', '--no-track', '-c', plan.branch, plan.head])
  else await run.git(['worktree', 'add', '--no-track', '-b', plan.branch, plan.cwd, plan.head])
}

async function localTip(run: Runner, plan: PullCheckout) {
  const status = await run.git(['status', '--porcelain=v2', '--branch'], plan.cwd)
  const sha = /^# branch\.oid ([0-9a-f]{40})$/m.exec(status)?.[1]
  if (!sha || !status.split('\n').includes(`# branch.head ${plan.branch}`)) throw new Error(`Switch back to ${plan.branch} in ${plan.cwd} first.`)
  if (/^[^#\n]/m.test(status)) throw new Error('Resolve and commit all changes in the worktree first.')
  return sha
}

export async function mergeBaseLocally(run: Runner, plan: PullCheckout) {
  if (await localTip(run, plan) !== plan.head) throw changed()
  try {
    await run.git(['merge', '--no-ff', '--no-edit', plan.base], plan.cwd)
    return 'merged'
  }
  catch (e) {
    if (stopped(e) || (await run.git(['diff', '--name-only', '--diff-filter=U'], plan.cwd)).trim()) return 'conflict'
    throw e
  }
}

export async function reviewResolution(run: Runner, plan: PullCheckout) {
  const sha = await localTip(run, plan)
  if (sha === plan.head) throw new Error('Finish the merge in Changes before pushing.')
  const parents = (await run.git(['show', '-s', '--format=%P', sha], plan.cwd)).trim()
  if (parents !== `${plan.head} ${plan.base}`) throw new Error('This is not the expected merge of the reviewed head and base. Check its history before publishing.')
  return { sha, stat: await run.git(['diff', '--no-ext-diff', '--stat', plan.head, sha, '--'], plan.cwd) }
}

export async function pushResolution(run: Runner, target: PullTarget, expected: Finish, plan: PullCheckout, sha: string, remote: string) {
  const f = await recheck(run, target, expected)
  if (!f.canPush || plan.head !== f.p.headRefOid || plan.base !== f.p.baseRefOid || !(await pullRemotes(run, target, f)).push.includes(remote)) throw changed()
  if ((await reviewResolution(run, plan)).sha !== sha) throw changed()
  // Push from the same root whose remote URLs were inspected, not the new worktree's config.
  const urls = (await run.git(['remote', 'get-url', '--push', '--all', remote])).trimEnd().split('\n')
  const dest = urls.length === 1 && remoteRepo(urls[0]!)
  if (!dest || !sameRepo(dest, { host: target.host, slug: f.p.headRepository!.nameWithOwner })) throw changed()
  await run.git(['-c', `remote.${remote}.mirror=false`, 'push', '--no-follow-tags', '--recurse-submodules=no', '--', remote, `${sha}:refs/heads/${f.p.headRefName}`])
}

/** Only an exact tracking branch or this request's private checkout, never a namesake on a fork. */
export async function localHeads(run: Runner, target: PullTarget, f: Finish) {
  if (!f.closed || f.queued || f.p.autoMergeRequest) return []
  const { base, head } = await pullRemotes(run, target, f)
  if (!base.length && !head.length) return []
  const stem = checkoutPlan(target, f, false, []).branch
  const checkout = new RegExp(`^${stem}(-\\d+)?$`)
  const out = await run.git(['for-each-ref', '--format=%(refname)%00%(objectname)%00%(worktreepath)%00%(upstream:remotename)%00%(upstream:remoteref)%00%(symref)', 'refs/heads'])
  const result: string[] = []
  for (const line of out.split('\n')) {
    const [ref, sha, path, remote, upstream, symref] = line.split('\0')
    if (!ref || sha !== f.p.headRefOid || path || symref || !ref.startsWith('refs/heads/')) continue
    const name = ref.slice(11)
    if (name === f.p.baseRefName || name === f.p.headRepository?.defaultBranchRef?.name) continue
    if (remote && head.includes(remote) && upstream === `refs/heads/${f.p.headRefName}`) result.push(name)
    else if (!remote && checkout.test(name)) result.push(name)
  }
  return result
}

export async function deleteLocalHead(run: Runner, target: PullTarget, expected: Finish, name: string) {
  const f = await recheck(run, target, expected)
  if (!(await localHeads(run, target, f)).includes(name)) throw new Error('That local branch changed or is checked out. Refresh before cleaning up.')
  await run.git(['branch', '-d', '--', name])
}
