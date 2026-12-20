import { z } from 'zod'
import type { PullTarget } from './pulls'
import type { Label, Runner } from './repo'

const API = 'repos/{owner}/{repo}'
const oid = z.string().regex(/^[\da-f]{40}$/i)
const account = z.object({ login: z.string() })
const label = z.object({ name: z.string(), color: z.string().optional(), description: z.string().nullish() })
const milestone = z.object({ number: z.number().int().positive(), title: z.string() })
const issue = z.object({ number: z.number().int().positive(), repository: z.object({ nameWithOwner: z.string() }) })

export interface PullChoices {
  people: string[]
  teams: string[]
  labels: Label[]
  milestones: z.infer<typeof milestone>[]
  errors: string[]
}

/** Each picker can fail independently (in particular, teams need extra access). */
export async function pullChoices(run: Runner, slug?: string): Promise<PullChoices> {
  const errors: string[] = []
  async function list<T>(path: string, item: z.ZodType<T>): Promise<T[]> {
    try {
      const raw = await run.gh(['api', `${API}/${path}?per_page=100`, '--paginate', '--slurp'])
      return z.array(z.array(item)).parse(JSON.parse(raw)).flat()
    }
    catch (e) {
      errors.push(`${path}: ${e instanceof Error ? e.message : String(e)}`)
      return []
    }
  }
  const [people, teams, labels, milestones] = await Promise.all([
    list('assignees', account), slug ? list('teams', z.object({ slug: z.string() })) : [], list('labels', label), list('milestones', milestone),
  ])
  return { people: people.map(a => a.login), teams: teams.map(t => `${slug?.split('/')[0]}/${t.slug}`), labels, milestones, errors }
}

const pageInfo = z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() })
const page = <T>(item: z.ZodType<T>) => z.object({ pageInfo, nodes: z.array(item) })
const reviewer = z.object({ login: z.string().optional(), slug: z.string().optional(), organization: account.optional() }).nullable()
const reviewerFields = 'requestedReviewer { ... on User { login } ... on Team { slug organization { login } } }'
function name(r: z.infer<typeof reviewer>) {
  return r?.login ?? (r?.organization && r.slug ? `${r.organization.login}/${r.slug}` : undefined)
}
const connection = 'pageInfo { hasNextPage endCursor } nodes'
const details = {
  labels: 'name color', assignees: 'login', reviewRequests: reviewerFields, closingIssuesReferences: 'number repository { nameWithOwner }',
}
const request = z.object({ requestedReviewer: reviewer })
const record = z.object({
  id: z.string().min(1), number: z.number(), title: z.string(), body: z.string(), state: z.string(), isDraft: z.boolean(),
  headRefOid: oid, baseRefName: z.string(), locked: z.boolean(), viewerDidAuthor: z.boolean(),
  viewerCanUpdate: z.boolean(), viewerCanClose: z.boolean(), viewerCanReopen: z.boolean(), viewerCanAssign: z.boolean(), viewerCanLabel: z.boolean(),
  milestone: milestone.nullable(), labels: page(label), assignees: page(account), reviewRequests: page(request), closingIssuesReferences: page(issue),
  commits: z.object({ totalCount: z.number() }),
})
const query = `query($owner:String!, $repo:String!, $n:Int!) {
  viewer { login }
  repository(owner:$owner, name:$repo) {
    isArchived viewerPermission
    pullRequest(number:$n) {
      id number title body state isDraft headRefOid baseRefName locked viewerDidAuthor
      viewerCanUpdate viewerCanClose viewerCanReopen viewerCanAssign viewerCanLabel
      milestone { number title } commits { totalCount }
      ${Object.entries(details).map(([field, fields]) => `${field}(first:100) { ${connection} { ${fields} } }`).join('\n')}
    }
  }
}`

/** Use only raw fields for strings. A typed field starting with @ would read a local file. */
async function graphql(run: Runner, query: string, vars: Record<string, string | number>) {
  const args = ['api', 'graphql', '-f', `query=${query}`]
  for (const [key, value] of Object.entries(vars)) args.push(typeof value === 'number' ? '-F' : '-f', `${key}=${value}`)
  const result = JSON.parse(await run.gh(args))
  if (result.errors?.length) throw new Error(result.errors[0].message)
  return result.data
}

async function pages<T>(run: Runner, id: string, field: string, fields: string, item: z.ZodType<T>, first?: { nodes: T[], pageInfo: z.infer<typeof pageInfo> }) {
  const nodes = first?.nodes ?? []
  let info = first?.pageInfo
  while (!info || info.hasNextPage) {
    const query = `query($id:ID!, $cursor:String) { node(id:$id) { ... on PullRequest { items:${field} first:50, after:$cursor) { ${connection} { ${fields} } } } } }`
    const cursor = info?.endCursor
    const result = await graphql(run, query, cursor ? { id, cursor } : { id })
    const next = page(item).parse(result.node.items)
    nodes.push(...next.nodes)
    info = next.pageInfo
    if (info.hasNextPage && (!info.endCursor || cursor === info.endCursor)) throw new Error('GitHub did not return the next page.')
  }
  return nodes
}

export type Detail = 'labels' | 'assignees' | 'reviewers' | 'milestone'
export interface Author {
  id: string
  viewer: string
  viewerDidAuthor: boolean
  milestoneNumber?: number
  can: Record<Detail | 'edit' | 'base' | 'ready' | 'close' | 'reopen' | 'comment', boolean>
  values: Record<Detail, string[]>
  labels: Label[]
  issues: z.infer<typeof issue>[]
  isArchived: boolean
  locked: boolean
  state: string
  isDraft: boolean
  title: string
  body: string
  base: string
  head: string
  count: number
}

export async function pullAuthor(run: Runner, target: PullTarget, number: number): Promise<Author> {
  const [owner, repo] = target.slug.split('/')
  const data = await graphql(run, query, { owner: owner!, repo: repo!, n: number })
  const viewer = account.parse(data.viewer).login
  const { pullRequest: raw, isArchived, viewerPermission } = data.repository
  const pr = record.parse(raw)
  if (pr.number !== number) throw new Error('GitHub returned another pull request.')
  const [labels, assignees, requests, issues] = await Promise.all([
    pages(run, pr.id, 'labels(', details.labels, label, pr.labels),
    pages(run, pr.id, 'assignees(', details.assignees, account, pr.assignees),
    pages(run, pr.id, 'reviewRequests(', details.reviewRequests, request, pr.reviewRequests),
    pages(run, pr.id, 'closingIssuesReferences(', details.closingIssuesReferences, issue, pr.closingIssuesReferences),
  ])
  const writable = isArchived === false && !!viewer
  const open = writable && pr.state === 'OPEN'
  const write = ['ADMIN', 'MAINTAIN', 'WRITE'].includes(viewerPermission)
  const can = {
    edit: open && pr.viewerCanUpdate,
    base: open && pr.viewerCanUpdate && write,
    ready: open && pr.viewerCanUpdate && (pr.viewerDidAuthor || write),
    close: open && pr.viewerCanClose,
    reopen: writable && pr.state === 'CLOSED' && pr.viewerCanReopen,
    comment: writable && (!pr.locked || write),
    reviewers: open && write,
    assignees: open && pr.viewerCanAssign,
    labels: open && pr.viewerCanLabel,
    milestone: open && (write || viewerPermission === 'TRIAGE'),
  }
  const values = {
    labels: labels.map(l => l.name), assignees: assignees.map(a => a.login),
    reviewers: requests.flatMap(r => name(r.requestedReviewer) ?? []), milestone: pr.milestone ? [pr.milestone.title] : [],
  }
  return {
    id: pr.id, viewer, viewerDidAuthor: pr.viewerDidAuthor, can, values, labels, issues, isArchived, locked: pr.locked,
    state: pr.state, isDraft: pr.isDraft, title: pr.title, body: pr.body, base: pr.baseRefName, head: pr.headRefOid,
    count: pr.commits.totalCount, milestoneNumber: pr.milestone?.number,
  }
}

/** The desired value may already have landed despite a lost response. */
export function editState(before: string, current: string, draft: string) {
  return current === draft ? 'saved' : current === before ? 'save' : 'conflict'
}
export function sameValues(a: string[], b: string[]) {
  return a.length === b.length && a.every(x => b.includes(x))
}

/** Only change the selected field. Reviewer requests use additive/removal endpoints, not
 * replacement: preserve hidden reviewers and never re-request an unrelated person's review. */
export function detailEdits(number: number, field: Detail, before: string[], after: string[], milestones: { number: number, title: string }[]) {
  if (sameValues(before, after)) return []
  const path = `${API}/issues/${number}`
  if (field === 'milestone') {
    const n = milestones.find(m => m.title === after[0])?.number
    if (after.length && !n) throw new Error('Reload milestones and select one again.')
    return [['api', path, '-X', 'PATCH', '-F', `milestone=${n ?? 'null'}`]]
  }
  if (field !== 'reviewers') {
    const values = after.length ? after.flatMap(x => ['-f', `${field}[]=${x}`]) : ['-F', `${field}[]`]
    return [['api', path, '-X', 'PATCH', ...values]]
  }
  const args: string[][] = []
  const change = (method: string, names: string[]) => {
    if (!names.length) return
    args.push(['api', `${API}/pulls/${number}/requested_reviewers`, '-X', method, ...names.flatMap(x => ['-f', x.includes('/') ? `team_reviewers[]=${x.split('/')[1]}` : `reviewers[]=${x}`])])
  }
  change('POST', after.filter(x => !before.includes(x)))
  change('DELETE', before.filter(x => !after.includes(x)))
  return args
}

const commentFields = 'id author { login } body createdAt viewerCanDelete viewerCanUpdate viewerDidAuthor'
const comment = z.object({
  id: z.string().min(1), author: account.nullable(), body: z.string(), createdAt: z.string(),
  viewerCanDelete: z.boolean(), viewerCanUpdate: z.boolean(), viewerDidAuthor: z.boolean(),
})
export type PullComment = z.infer<typeof comment>
export async function readComment(run: Runner, pull: string, id: string) {
  const data = await graphql(run, `query($id:ID!) { node(id:$id) { ... on IssueComment { ${commentFields} pullRequest { id } } } }`, { id })
  if (data.node?.pullRequest?.id !== pull || data.node.id !== id) throw new Error('This comment is no longer on this request. Your text is still here.')
  return comment.parse(data.node)
}

const items = 'timelineItems(itemTypes:[ISSUE_COMMENT PULL_REQUEST_COMMIT PULL_REQUEST_REVIEW CROSS_REFERENCED_EVENT CLOSED_EVENT REOPENED_EVENT MERGED_EVENT READY_FOR_REVIEW_EVENT CONVERT_TO_DRAFT_EVENT REVIEW_REQUESTED_EVENT REVIEW_REQUEST_REMOVED_EVENT],'
const events = {
  ClosedEvent: 'closed', ReopenedEvent: 'reopened', MergedEvent: 'merged', ReadyForReviewEvent: 'marked ready', ConvertToDraftEvent: 'converted to draft',
  ReviewRequestedEvent: 'requested review', ReviewRequestRemovedEvent: 'removed review request',
}
const timelineFields = `__typename
  ... on IssueComment { ${commentFields} }
  ... on PullRequestReview { id author { login } state body submittedAt fullDatabaseId }
  ... on PullRequestCommit { id commit { oid messageHeadline committedDate author { name user { login } } } }
  ... on CrossReferencedEvent { id createdAt actor { login } source { __typename ... on Issue { number repository { nameWithOwner } } ... on PullRequest { number repository { nameWithOwner } } } }
  ${Object.keys(events).map(type => `... on ${type} { id createdAt actor { login } ${type.startsWith('ReviewRequest') ? reviewerFields : ''} }`).join('\n')}`
const commit = z.object({ oid, messageHeadline: z.string(), committedDate: z.string(), author: z.object({ name: z.string().nullable(), user: account.nullable() }).nullable() })
const node = z.union([
  comment.extend({ __typename: z.literal('IssueComment') }),
  z.object({ __typename: z.literal('PullRequestReview'), id: z.string(), author: account.nullable(), state: z.string(), body: z.string(), submittedAt: z.string().nullable(), fullDatabaseId: z.union([z.string(), z.number()]).nullish() }),
  z.object({ __typename: z.literal('PullRequestCommit'), id: z.string(), commit }),
  z.object({ __typename: z.literal('CrossReferencedEvent'), id: z.string(), createdAt: z.string(), actor: account.nullable(), source: issue.extend({ __typename: z.string() }).nullable() }),
  z.object({ __typename: z.enum(Object.keys(events) as (keyof typeof events)[]), id: z.string(), createdAt: z.string(), actor: account.nullable(), requestedReviewer: reviewer.optional() }),
])
export interface Activity {
  id: string
  who: string
  when: string
  action: string
  body?: string
  comment?: PullComment
  review?: string
  commit?: z.infer<typeof commit>
  source?: { slug: string, number: number, pull: boolean }
}
export async function pullTimeline(run: Runner, id: string) {
  const result: Activity[] = []
  for (const e of await pages(run, id, items, timelineFields, node)) {
    const who = ('author' in e ? e.author : 'actor' in e ? e.actor : null)?.login ?? 'Someone'
    const entry = { id: e.id, who }
    if (e.__typename === 'IssueComment') result.push({ ...entry, when: e.createdAt, action: 'commented', body: e.body, comment: e })
    else if (e.__typename === 'PullRequestReview') {
      if (!e.submittedAt || e.state === 'PENDING') continue
      const review = String(e.fullDatabaseId ?? '')
      result.push({ ...entry, when: e.submittedAt, action: e.state.toLowerCase().replaceAll('_', ' '), body: e.body, review: /^\d+$/.test(review) ? review : undefined })
    }
    else if (e.__typename === 'PullRequestCommit') {
      const c = e.commit
      result.push({ ...entry, who: c.author?.user?.login ?? c.author?.name ?? who, when: c.committedDate, action: 'committed', commit: c })
    }
    else if (e.__typename === 'CrossReferencedEvent') {
      if (e.source) result.push({ ...entry, when: e.createdAt, action: 'referenced this from', source: { slug: e.source.repository.nameWithOwner, number: e.source.number, pull: e.source.__typename === 'PullRequest' } })
    }
    else {
      const person = name(e.requestedReviewer ?? null)
      result.push({ ...entry, when: e.createdAt, action: events[e.__typename] + (person ? ` · ${person}` : '') })
    }
  }
  return result.sort((a, b) => Date.parse(a.when) - Date.parse(b.when))
}

export async function branchTip(run: Runner, branch: string) {
  const out = await run.gh(['api', `${API}/branches/${encodeURIComponent(branch)}`, '--jq', '.commit.sha'])
  return oid.parse(out.trim())
}
export async function baseComparison(run: Runner, branch: string, head: string) {
  const base = await branchTip(run, branch)
  const out = await run.gh(['api', `${API}/compare/${base}...${oid.parse(head)}`, '--jq', '{ahead_by, behind_by, files:[.files[] | {filename,additions,deletions}]}'])
  const compared = z.object({ ahead_by: z.number(), behind_by: z.number(), files: z.array(z.object({ filename: z.string(), additions: z.number(), deletions: z.number() })) }).parse(JSON.parse(out))
  if (!compared.ahead_by) throw new Error('No commits to merge into this branch. Choose another base.')
  return { base, ...compared }
}
