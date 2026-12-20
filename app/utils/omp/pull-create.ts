// W70.2. GitHub identifies both repositories and both tips; git only compares immutable
// commits. Creation never delegates a push or fork to gh.
import { z } from 'zod'
import { draftPull, GitError, parseNumstat } from './repo'
import type { CommitFile, Runner } from './repo'
import { remoteRepo, sameRepo } from './pulls'
import type { PullTarget } from './pulls'
import type { GitDiff } from './git'
import { pullAuthor } from './pull-author'
import type { Detail } from './pull-author'

const writable = (permission: string) => ['WRITE', 'MAINTAIN', 'ADMIN'].includes(permission)
const oid = z.string().regex(/^[a-f0-9]{40}$/)
const split = (slug: string) => slug.split('/') as [string, string]

export interface PushRemote { name: string, slug: string }
/** A remote can have a different push URL, or even several. Never publish to a list. */
export async function pushRemotes(run: Runner, host: string): Promise<PushRemote[]> {
  const names = (await run.git(['remote'])).split('\n').filter(Boolean)
  const remotes = await Promise.all(names.map(async (name) => {
    const urls = (await run.git(['remote', 'get-url', '--push', '--all', '--', name])).split('\n').filter(Boolean)
    const remote = urls.length === 1 && remoteRepo(urls[0]!)
    if (remote && remote.host === host) return { name, slug: remote.slug }
  }))
  return remotes.filter(r => r !== undefined)
}

const BranchPage = z.object({ data: z.object({ repository: z.object({
  defaultBranchRef: z.object({ name: z.string() }).nullable(),
  refs: z.object({ nodes: z.array(z.object({ name: z.string() })), pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }) }),
}) }) })
export async function publishedBranches(run: Runner, slug: string, cursor?: string) {
  const [owner, name] = split(slug)
  const out = await run.gh(['api', 'graphql', '-f', `query=query($owner:String!,$name:String!,$cursor:String){
    repository(owner:$owner,name:$name){defaultBranchRef{name} refs(refPrefix:"refs/heads/",first:100,after:$cursor){
      nodes{name} pageInfo{hasNextPage endCursor}}}}`, '-f', `owner=${owner}`, '-f', `name=${name}`, ...(cursor ? ['-f', `cursor=${cursor}`] : [])])
  const { defaultBranchRef, refs } = BranchPage.parse(JSON.parse(out)).data.repository
  return { names: refs.nodes.map(n => n.name), base: defaultBranchRef?.name, next: refs.pageInfo.hasNextPage ? refs.pageInfo.endCursor : undefined }
}

const Templates = z.array(z.object({ filename: z.string().nullish(), body: z.string() }))
export type PullTemplate = z.infer<typeof Templates>[number]
export async function pullTemplates(run: Runner, slug: string) {
  const [owner, name] = split(slug)
  return Templates.parse(JSON.parse(await run.gh(['api', 'graphql', '-f', `query=query($owner:String!,$name:String!){
    repository(owner:$owner,name:$name){pullRequestTemplates{filename body}}}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '--jq', '.data.repository.pullRequestTemplates'])))
}

export interface PullSource {
  target: PullTarget
  base: string
  from: string
  head: string
  /** No remote means use the published branch as-is; never look up a local namesake. */
  remote?: string
}
const Repository = z.object({
  id: z.string(), nameWithOwner: z.string(), isArchived: z.boolean(), viewerPermission: z.string(),
  parent: z.object({ id: z.string() }).nullable(), ref: z.object({ target: z.object({ oid }) }).nullable(),
})
const Match = z.object({
  number: z.number().int().positive(), headRepository: z.object({ id: z.string() }).nullable(),
  headRefOid: oid, title: z.string(), body: z.string(), isDraft: z.boolean(), viewerDidAuthor: z.boolean(),
})
const Snapshot = z.object({ data: z.object({
  viewer: z.object({ login: z.string().min(1) }),
  from: Repository.extend({ owner: z.object({ __typename: z.string() }) }),
  into: Repository.extend({
    hasPullRequestsEnabled: z.boolean(), pullRequestCreationPolicy: z.enum(['ALL', 'COLLABORATORS_ONLY']).nullable(),
    pullRequests: z.object({ nodes: z.array(Match), pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }) }),
  }),
}) })
const query = `query($owner:String!,$name:String!,$from:String!,$repo:String!,$base:String!,$head:String!,$baseRef:String!,$headRef:String!,$cursor:String){
  viewer{login}
  from:repository(owner:$from,name:$repo){...details owner{__typename} ref(qualifiedName:$headRef){target{oid}}}
  into:repository(owner:$owner,name:$name){...details hasPullRequestsEnabled pullRequestCreationPolicy ref(qualifiedName:$baseRef){target{oid}}
    pullRequests(states:OPEN,headRefName:$head,baseRefName:$base,first:100,after:$cursor){pageInfo{hasNextPage endCursor}
      nodes{number headRepository{id} headRefOid viewerDidAuthor title body isDraft}}}
} fragment details on Repository{id nameWithOwner isArchived viewerPermission parent{id}}`

async function snapshot(run: Runner, s: PullSource) {
  const [owner, name] = split(s.target.slug)
  const [fromOwner, repo] = split(s.from)
  const args = ['api', 'graphql', '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-f', `from=${fromOwner}`, '-f', `repo=${repo}`,
    '-f', `head=${s.head}`, '-f', `base=${s.base}`, '-f', `headRef=refs/heads/${s.head}`, '-f', `baseRef=refs/heads/${s.base}`]
  let cursor: string | undefined
  for (;;) {
    const page = cursor ? [...args, '-f', `cursor=${cursor}`] : args
    const { viewer, from, into } = Snapshot.parse(JSON.parse(await run.gh(page))).data
    if (from.nameWithOwner.toLowerCase() !== s.from.toLowerCase() || into.nameWithOwner.toLowerCase() !== s.target.slug.toLowerCase()) throw new Error('Repository moved. Select its current name.')
    const existing = into.pullRequests.nodes.find(p => p.headRepository?.id === from.id)
    const { hasNextPage, endCursor } = into.pullRequests.pageInfo
    if (existing || !hasNextPage) return { viewer: viewer.login, from, into, existing }
    if (!endCursor || endCursor === cursor) throw new Error('Could not finish checking for duplicate requests.')
    cursor = endCursor
  }
}

interface State {
  viewer: string
  from: z.infer<typeof Snapshot>['data']['from']
  into: z.infer<typeof Snapshot>['data']['into']
}
export interface Revision {
  source: PullSource
  viewer: string
  fromId: string
  intoId: string
  head: string
  base: string
  published?: string
  push: boolean
  allowEdits: boolean
  canManage: boolean
  canReview: boolean
}

async function revision(run: Runner, s: PullSource, { viewer, from, into }: State): Promise<Revision> {
  if (into.isArchived || !into.hasPullRequestsEnabled) throw new Error('Choose a destination that accepts pull requests.')
  if (!into.ref) throw new Error('Base branch missing. Choose another destination branch.')
  if (from.id === into.id && s.head === s.base) throw new Error('Choose a different branch, or create a new branch for this change.')
  if ((from.parent?.id ?? from.id) !== (into.parent?.id ?? into.id)) {
    // A fork's immediate parent may itself be a fork. REST exposes the original source.
    const roots = await Promise.all([s.from, s.target.slug].map(slug => run.gh(['api', `repos/${slug}`, '--jq', '.source.node_id // .node_id'])))
    if (!roots[0]?.trim() || roots[0] !== roots[1]) throw new Error('Choose repositories in the same fork network.')
  }
  if (into.pullRequestCreationPolicy === 'COLLABORATORS_ONLY' && into.viewerPermission === 'READ') {
    await run.gh(['api', `repos/{owner}/{repo}/collaborators/${viewer}`]).catch((cause) => {
      throw new Error('Only collaborators can create requests here. Check your access.', { cause })
    })
  }
  const published = from.ref?.target.oid
  let head = published
  if (s.remote) {
    const local = await run.git(['rev-parse', '--verify', '--end-of-options', `refs/heads/${s.head}^{commit}`])
    head = oid.parse(local.trim())
    if (head !== published) {
      if (!writable(from.viewerPermission) || from.isArchived) throw new Error(`@${viewer} cannot publish to ${s.from}. Select a writable fork or a published branch.`)
      const remotes = await pushRemotes(run, s.target.host)
      if (!remotes.some(r => r.name === s.remote && sameRepo({ host: s.target.host, slug: r.slug }, { host: s.target.host, slug: s.from }))) throw new Error('Push destination changed. Refresh the remotes and select it again.')
    }
  }
  if (!head) throw new Error('Published branch missing. Choose another branch or publish a local one.')
  return { source: s, viewer, fromId: from.id, intoId: into.id, base: into.ref.target.oid, head, published, push: head !== published,
    allowEdits: from.id !== into.id && from.owner.__typename === 'User', canManage: writable(into.viewerPermission) || into.viewerPermission === 'TRIAGE', canReview: writable(into.viewerPermission) }
}

export interface Comparison {
  revision: Revision
  commits: { sha: string, subject: string, body: string }[]
  files: CommitFile[]
  additions: number
  deletions: number
  suggestion: { title: string, body: string }
}

export interface FetchTip { slug: string, sha: string }
// A fetch is always explicit: just the missing objects, no checkout, tracking ref or FETCH_HEAD.
export async function fetchTips(run: Runner, host: string, tips: FetchTip[]): Promise<void> {
  const fetchUrls = (await run.git(['remote', '-v'])).split('\n').flatMap((line) => {
    const url = /\t(\S+) \(fetch\)$/.exec(line)?.[1]
    const repo = url && remoteRepo(url)
    return url && repo ? [{ url, repo }] : []
  })
  for (const { slug, sha } of tips) {
    const matches = fetchUrls.filter(f => sameRepo(f.repo, { host, slug }))
    const url = matches.length === 1 ? matches[0]!.url : `https://${host}/${slug}.git`
    const resolved = remoteRepo(await run.git(['ls-remote', '--get-url', '--', url]).then(out => out.trim()))
    if (!resolved || !sameRepo(resolved, { host, slug })) throw new Error(`Git rewrites the address of ${slug}. Check the fetch URL.`)
    await run.git(['fetch', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--refmap=', '--', url, sha])
  }
}
const CUT = 900_000
const diffArgs = (r: Revision) => ['diff', '--no-ext-diff', '--no-textconv', '-M', `${r.base}...${r.head}`]
export async function comparisonDiff(run: Runner, r: Revision, f: CommitFile): Promise<GitDiff> {
  const out = await run.git(['--literal-pathspecs', ...diffArgs(r), '--', f.path, ...(f.origPath ? [f.origPath] : [])])
  if (out.length >= CUT) return { kind: 'tooLarge', bytes: out.length }
  return f.additions === undefined ? { kind: 'binary' } : { kind: 'text', diff: out }
}

export async function comparePull(run: Runner, s: PullSource): Promise<{ existing?: number, missing?: FetchTip[], comparison?: Comparison }> {
  const state = await snapshot(run, s)
  if (state.existing) return { existing: state.existing.number }
  const r = await revision(run, s, state)
  const tips: FetchTip[] = [{ slug: s.target.slug, sha: r.base }]
  if (r.published && r.published !== r.base) tips.push({ slug: s.from, sha: r.published })
  const missing: FetchTip[] = []
  await Promise.all(tips.map(async (t) => {
    try {
      await run.git(['cat-file', '-e', `${t.sha}^{commit}`])
    }
    catch (e) {
      if (!(e instanceof GitError)) throw e
      missing.push(t)
    }
  }))
  if (missing.length) return { missing }
  if (r.push && r.published) {
    try {
      await run.git(['merge-base', '--is-ancestor', r.published, r.head])
    }
    catch (e) {
      if (!(e instanceof GitError) || e.result.code !== 1) throw e
      throw new Error(`The published ${s.head} is ahead or has diverged. Pull its commits first, or choose a new branch.`, { cause: e })
    }
  }
  const [log, stats] = await Promise.all([
    run.git(['log', '--reverse', '--no-show-signature', '-z', '--format=%H%x00%s%x00%b', `${r.base}..${r.head}`, '--']),
    run.git([...diffArgs(r), '--numstat', '-z', '--']),
  ])
  if (log.length >= CUT || stats.length >= CUT) throw new Error('Comparison exceeds the bridge limit. Split the change before publishing.')
  const files = parseNumstat(stats)
  if (!log || !files.length) throw new Error('No changes to publish. Commit changes first, or choose another comparison.')
  const fields = log.split('\0')
  const commits: Comparison['commits'] = []
  for (let i = 0; i + 2 < fields.length; i += 3) commits.push({ sha: oid.parse(fields[i]), subject: fields[i + 1]!, body: fields[i + 2]!.trim() })
  let additions = 0, deletions = 0
  for (const f of files) {
    additions += f.additions ?? 0
    deletions += f.deletions ?? 0
  }
  return { comparison: { revision: r, commits, files, additions, deletions, suggestion: draftPull(s.head, commits) } }
}

export interface PullMetadata { labels: string[], reviewers: string[], assignees: string[], milestone?: number | null }
export function metadataArgs(n: number, m: PullMetadata): string[][] {
  const api = 'repos/{owner}/{repo}'
  const issue = `${api}/issues/${n}`
  const args: string[][] = []
  for (const key of ['labels', 'assignees'] as const) {
    for (const item of m[key]) args.push(['api', `${issue}/${key}`, '-X', 'POST', '-f', `${key}[]=${item}`])
  }
  for (const reviewer of m.reviewers) {
    const team = reviewer.split('/')[1]
    args.push(['api', `${api}/pulls/${n}/requested_reviewers`, '-X', 'POST', '-f', team ? `team_reviewers[]=${team}` : `reviewers[]=${reviewer}`])
  }
  if (m.milestone) args.push(['api', issue, '-X', 'PATCH', '-F', `milestone=${m.milestone}`])
  return args
}

function metadataField(n: number, args: string[]): Detail {
  const [api, path, method, verb, flag, value] = args
  const issue = `repos/{owner}/{repo}/issues/${n}`
  if (args.length === 6 && api === 'api' && method === '-X' && value) {
    if (verb === 'PATCH' && path === issue && flag === '-F' && /^milestone=[1-9]\d*$/.test(value)) return 'milestone'
    if (verb === 'POST' && flag === '-f') {
      if (path === `${issue}/labels` && value.startsWith('labels[]=')) return 'labels'
      if (path === `${issue}/assignees` && value.startsWith('assignees[]=')) return 'assignees'
      if (path === `repos/{owner}/{repo}/pulls/${n}/requested_reviewers` && /^(team_)?reviewers\[\]=/.test(value)) return 'reviewers'
    }
  }
  throw new Error(`Unexpected details for pull request #${n}. Reload before retrying.`)
}

/** The numbered tab reuses this after a partial success. Never replay a completed change,
 * overwrite another milestone, or apply a draft as a different signed-in user. */
export async function applyPullMetadata(run: Runner, target: PullTarget, n: number, args: string[][], checkOnly = false): Promise<string[][]> {
  if (!args.length) return []
  const current = await pullAuthor(run, target, n)
  const present = new Set(metadataArgs(n, { ...current.values, milestone: current.milestoneNumber }).map(a => a[5]))
  const missing = args.filter(a => !present.has(a[5]))
  if (checkOnly || !missing.length || !current.viewerDidAuthor) return missing
  let attempted = false
  for (const a of missing) {
    const field = metadataField(n, a)
    if (!current.can[field] || (field === 'milestone' && current.milestoneNumber)) continue
    attempted = true
    // A dropped response can still mean success. Read the actual request afterwards.
    try {
      await run.gh(a)
    }
    catch { continue }
  }
  return attempted ? applyPullMetadata(run, target, n, missing, true) : missing
}

export interface PullDraft extends PullMetadata { title: string, body: string, draft: boolean, edits: boolean }
export interface CreateAttempt {
  revision: Revision
  draft: PullDraft
  pushed?: boolean
  sent?: boolean
  running?: boolean
  number?: number
}

async function recheck(run: Runner, r: Revision, afterPush = false): Promise<void> {
  const state = await snapshot(run, r.source)
  if (state.existing) throw new Error(`Pull request #${state.existing.number} already exists. Refresh to open it.`)
  const now = await revision(run, r.source, state)
  if (now.viewer !== r.viewer || now.base !== r.base || now.head !== r.head || now.fromId !== r.fromId || now.intoId !== r.intoId
    || now.canManage !== r.canManage || now.canReview !== r.canReview || now.allowEdits !== r.allowEdits || now.published !== (afterPush ? r.head : r.published)) {
    throw new Error('Account, permissions or branch tips changed. Refresh and review the comparison again.')
  }
}

const Created = z.object({ data: z.object({ createPullRequest: z.object({ pullRequest: z.object({ number: z.number().int().positive() }) }) }) })
function createArgs(r: Revision, d: PullDraft) {
  const { head, base, from } = r.source
  const fork = r.fromId !== r.intoId
  const mutation = `mutation($into:ID!,$from:ID!,$base:String!,$head:String!,$title:String!,$body:String!,$draft:Boolean!,$edits:Boolean){
    createPullRequest(input:{repositoryId:$into,headRepositoryId:$from,baseRefName:$base,headRefName:$head,title:$title,body:$body,draft:$draft,maintainerCanModify:$edits}){pullRequest{number}}}`
  return ['api', 'graphql', '-f', `query=${mutation}`, '-f', `into=${r.intoId}`, '-f', `from=${r.fromId}`, '-f', `base=${base}`,
    '-f', `head=${fork ? `${split(from)[0]}:${head}` : head}`, '-f', `title=${d.title}`, '-f', `body=${d.body}`, '-F', `draft=${d.draft}`,
    ...(r.allowEdits ? ['-F', `edits=${d.edits}`] : [])]
}

/** A second call with an uncertain receipt is read-only until creation has been reconciled. */
export async function submitPull(run: Runner, a: CreateAttempt): Promise<{ number: number, missing: string[][] }> {
  if (a.running) throw new Error('Creation already in progress.')
  a.running = true
  try {
    return await publish(run, a)
  }
  finally { a.running = false }
}

async function publish(run: Runner, a: CreateAttempt) {
  const checkOnly = !!a.number
  const { revision: r, draft: d } = a
  const s = r.source
  let failure = ''
  if (!a.sent && !a.number) {
    await recheck(run, r)
    if (r.push) {
      await run.git(['-c', `remote.${s.remote}.mirror=false`, 'push', '--no-follow-tags', '--recurse-submodules=no', '--', s.remote!, `${r.head}:refs/heads/${s.head}`])
      a.pushed = true
      await recheck(run, r, true)
    }
    a.sent = true
    try {
      a.number = Created.parse(JSON.parse(await run.gh(createArgs(r, d)))).data.createPullRequest.pullRequest.number
    }
    catch (e) { failure = e instanceof Error ? e.message : String(e) }
  }
  if (!a.number) {
    const { viewer, from, into, existing } = await snapshot(run, s)
    if (viewer !== r.viewer || from.id !== r.fromId || into.id !== r.intoId) throw new Error('Restore the original account and repositories to check creation.')
    if (!existing || !existing.viewerDidAuthor || existing.headRefOid !== r.head || existing.title !== d.title || existing.body !== d.body || existing.isDraft !== d.draft) {
      a.sent = false
      throw new Error(existing ? `Pull request #${existing.number} exists. Refresh to open it; no metadata was applied.` : failure || 'No matching pull request found. Review the comparison before trying again.')
    }
    a.number = existing.number
  }
  const args = metadataArgs(a.number, d)
  const missing = await applyPullMetadata(run, s.target, a.number, args, checkOnly)
  return { number: a.number, missing }
}
