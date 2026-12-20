import { z } from 'zod'
import { PullRow } from './repo'
import type { PullFilter, RepoInfo, Runner } from './repo'

export interface PullTarget { host: string, slug: string, root: string }
type Address = Pick<PullTarget, 'host' | 'slug'>
export interface GitLocation { root: string, target?: PullTarget, arg: string, missing?: string[][] }

const HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/i
const SLUG = /^[a-z0-9][a-z0-9-]*\/(?!\.{1,2}$)[\w.-]+$/i
function address(host: string, slug: string): Address | undefined {
  if (HOST.test(host) && SLUG.test(slug)) return { host: host.toLowerCase(), slug }
}

/** Parse only the transport forms whose destination we can show exactly. Never display credentials. */
export function remoteRepo(url: string): Address | undefined {
  const m = /^(?:(?:https:\/\/|ssh:\/\/(?:git@)?)([^/:@]+)\/|git@([^/:@]+):)([^/]+\/[^/]+?)(?:\.git)?\/?$/i.exec(url.trim())
  if (m) return address(m[1] ?? m[2]!, m[3]!)
}
export const sameRepo = (a: Address, b: Address) => a.host.toLowerCase() === b.host.toLowerCase() && a.slug.toLowerCase() === b.slug.toLowerCase()

export function repoTarget(root: string, info: Pick<RepoInfo, 'url' | 'nameWithOwner'>): PullTarget {
  const m = /^https:\/\/([^/]+)\/([^/]+\/[^/]+)\/?$/i.exec(info.url)
  const a = m && address(m[1]!, m[2]!)
  if (!a || a.slug.toLowerCase() !== info.nameWithOwner.toLowerCase()) throw new Error('GitHub returned a different repository. Refresh Git before continuing.')
  return { ...a, root }
}

/** A malformed qualified link is never a number in the current repository. */
export function githubRef(raw: string, kind: 'pull' | 'issue' = 'pull'): { number: number, repo?: Address } | undefined {
  const s = raw.trim()
  const web = /^https:\/\/([^/]+)\/([^/]+\/[^/]+)\/(pull|issues)\/(\d+)(?:\/[^\s?#]*)?(?:[?#]\S*)?$/i.exec(s)
  const uri = /^(pr|issue):\/\/(?:([^/]+\/[^/]+)\/)?(\d+)(?:\/diff)?(?:[?:].*)?$/.exec(s)
  if (web && web[3] !== (kind === 'pull' ? 'pull' : 'issues')) return
  if (uri && uri[1] !== (kind === 'pull' ? 'pr' : 'issue')) return
  const number = Number(web?.[4] ?? uri?.[3] ?? /^#?(\d+)$/.exec(s)?.[1])
  if (!Number.isSafeInteger(number) || number <= 0) return
  const slug = web?.[2] ?? uri?.[2]
  if (!slug) return { number }
  const repo = address(web?.[1] ?? 'github.com', slug)
  if (repo) return { number, repo }
}

export function toolPull(n: number, args: Record<string, unknown>, output: string): string {
  const pr = Array.isArray(args.pr) ? args.pr[0] : args.pr
  if (typeof pr === 'string' && pr.includes('/')) return pr
  const url = output.match(/https?:\/\/[^\s/]+\/[^\s/]+\/[^\s/]+\/pull\/\d+/)?.[0]
  if (url && url.endsWith(`/${n}`)) return url
  if (typeof args.repo !== 'string' || !args.repo) return String(n)
  const repo = args.repo.replace(/^https:\/\//, '').replace(/\/$/, '')
  return `https://${repo.split('/').length === 2 ? 'github.com/' : ''}${repo}/pull/${n}`
}

export function gitKey(kind: string, { target, root, arg }: GitLocation): string {
  const id = target ? `${target.host}/${target.slug}`.toLowerCase() : encodeURIComponent(root)
  return `/${kind}/${id}/${arg}`
}

/** Capture the checkout before any await. Only gh's own signed-in hosts may receive API requests. */
export async function locateGit(run: Runner, cwd: string, kind: 'pull' | 'issue' | 'commit' | 'diff', raw: string, known?: PullTarget): Promise<GitLocation> {
  const ref = (kind === 'pull' || kind === 'issue') && raw !== 'new' ? githubRef(raw, kind) : undefined
  if (!ref && (kind === 'issue' || (kind === 'pull' && raw !== 'new'))) throw new Error('Enter a pull request number or a GitHub URL.')
  const arg = ref ? String(ref.number) : raw
  const remote = ref?.repo
  if (remote && remote.host !== 'github.com' && remote.host !== known?.host) {
    const hosts = await run.gh(['auth', 'status', '--active', '--json', 'hosts', '--jq', '.hosts | keys[]'], cwd)
    if (!hosts.toLowerCase().split(/\s+/).includes(remote.host)) throw new Error(`Sign in to ${remote.host} with GitHub CLI first.`)
  }
  let root = known?.root
  if (!root) {
    try {
      root = (await run.git(['rev-parse', '--show-toplevel'], cwd)).trimEnd()
    }
    catch (e) {
      if (!remote) throw e
      root = cwd
    }
  }
  if (remote) return { root, arg, target: { ...remote, root } }
  if (known || kind === 'commit' || kind === 'diff') return { root, arg, target: known }
  const info = JSON.parse(await run.gh(['repo', 'view', '--json', 'url,nameWithOwner'], root))
  return { root, arg, target: repoTarget(root, info) }
}

/** Scope only the command and endpoint. Text supplied by a user is never interpolated or rewritten. */
export function pullRunner(run: Runner, target: PullTarget): Runner {
  const { host, slug, root } = target
  if (!address(host, slug)) throw new Error('Invalid GitHub repository.')
  const repo = `${host}/${slug}`
  return {
    git: (args, cwd = root) => run.git(args, cwd),
    gh(args, cwd = root) {
      const [cmd, sub, ...rest] = args
      if (cmd === 'api') {
        const endpoint = sub!.replace(/^repos\/\{owner\}\/\{repo\}(?=\/|$)/, `repos/${slug}`)
        return run.gh(['api', endpoint, '--hostname', host, ...rest], cwd)
      }
      if (cmd === 'repo' && sub === 'view' && (!rest.length || rest[0]!.startsWith('-'))) return run.gh([cmd, sub, repo, ...rest], cwd)
      if (cmd === 'pr' || cmd === 'issue' || cmd === 'label') return run.gh([cmd, sub!, '--repo', repo, ...rest], cwd)
      return run.gh(args, cwd)
    },
  }
}

export type PullSearch = 'title' | 'author' | 'head'
const fields = `number title state isDraft author { login } headRefName baseRefName updatedAt reviewDecision
  repository { nameWithOwner } commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }`
const page = z.object({
  pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
  nodes: z.array(PullRow.extend({
    repository: z.object({ nameWithOwner: z.string() }),
    commits: z.object({ nodes: z.array(z.object({ commit: z.object({ statusCheckRollup: z.object({ state: z.string() }).nullish() }) })) }),
  })),
})
export async function pullPage(run: Runner, target: PullTarget, filter: PullFilter, by: PullSearch, term: string, cursor?: string) {
  const search = !!term || filter === 'mine' || filter === 'review'
  const params = ['api', 'graphql']
  if (cursor) params.push('-f', `cursor=${cursor}`)
  const paging = 'first:30, after:$cursor'
  const body = `pageInfo { hasNextPage endCursor } nodes { ... on PullRequest { ${fields} } }`
  if (search) {
    const words = [`repo:${target.slug}`, 'is:pr']
    if (filter !== 'all') words.push('is:open')
    if (filter === 'mine') words.push('author:@me')
    if (filter === 'review') words.push('review-requested:@me')
    if (term) words.push(by === 'title' ? `${JSON.stringify(term)} in:title` : `${by}:${JSON.stringify(by === 'author' ? term.replace(/^@/, '') : term)}`)
    params.push('-f', `query=query($cursor:String,$q:String!){ search(type:ISSUE, query:$q, ${paging}) { ${body} } }`, '-f', `q=${words.join(' ')}`, '--jq', '.data.search')
  }
  else {
    const [owner, name] = target.slug.split('/')
    params.push('-f', `query=query($cursor:String,$owner:String!,$name:String!){ repository(owner:$owner,name:$name) { pullRequests(${paging},${filter === 'open' ? 'states:OPEN,' : ''}orderBy:{field:CREATED_AT,direction:DESC}) { ${body} } } }`, '-f', `owner=${owner}`, '-f', `name=${name}`, '--jq', '.data.repository.pullRequests')
  }
  const result = page.parse(JSON.parse(await pullRunner(run, target).gh(params)))
  const rows = result.nodes.map(({ repository, commits, ...row }) => {
    if (repository.nameWithOwner.toLowerCase() !== target.slug.toLowerCase()) throw new Error('GitHub returned results from another repository.')
    const state = commits.nodes[0]?.commit.statusCheckRollup?.state
    return { ...row, statusCheckRollup: state ? [{ state }] : [] }
  })
  return { rows, cursor: result.pageInfo.hasNextPage ? result.pageInfo.endCursor ?? undefined : undefined }
}
