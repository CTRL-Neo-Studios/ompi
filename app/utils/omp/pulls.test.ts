import { describe, expect, test } from 'bun:test'
import { gitKey, githubRef, locateGit, pullPage, pullRunner, remoteRepo, repoTarget, sameRepo, toolPull } from './pulls'
import { RepoInfo, ghTrouble } from './repo'
import type { Runner } from './repo'
import { MAX_OPEN, openArtifact } from '../side-tabs'

const first = { host: 'github.com', slug: 'Alpha/One', root: '/one' }
const second = { host: 'github.com', slug: 'Beta/Two', root: '/two' }
const unexpected = async () => {
  throw new Error('unexpected lookup')
}
const run = { git: unexpected, gh: unexpected }

describe('GitHub navigation', () => {
  test('same number, different repositories; the same link from a card or another folder focuses the original tab', async () => {
    const key = async (arg: string, known = first) => gitKey('pull', await locateGit(run, known.root, 'pull', arg, known))
    const original = await key('#42')
    expect(await key('42', second)).not.toBe(original)
    expect(await key('pr://alpha/ONE/42', second)).toBe(original)
    expect(await key('https://github.com/Alpha/One/pull/42/files?diff=split#L24', second)).toBe(original)
    expect(await key(toolPull(42, { repo: 'Alpha/One' }, ''), second)).toBe(original)
    expect(await key(toolPull(42, {}, 'Opened https://github.com/Alpha/One/pull/42'), second)).toBe(original)
    expect(await key('new', second)).not.toBe(await key('new'))
    expect(githubRef('https://github.com/a/b/issues/42')).toBeUndefined()
    expect(githubRef('https://github.com/a/b/issues/42', 'issue')?.repo?.slug).toBe('a/b')
  })

  test('a folder switch mid-read cannot move a lookup, API write, or checkout', async () => {
    let cwd = first.root
    const calls: [string[], string | undefined][] = []
    const record: Runner = {
      git: async (args, root) => {
        calls.push([args, root])
        return root!
      },
      gh: async (args, root) => {
        calls.push([args, root])
        const slug = root === '/one' ? first.slug : second.slug
        return JSON.stringify({ nameWithOwner: slug, url: `https://github.com/${slug}` })
      },
    }
    const opening = locateGit(record, cwd, 'pull', '42')
    cwd = second.root
    const location = await opening
    const repo = pullRunner(record, location.target!)
    const text = 'repos/{owner}/{repo}/ untouched --repo other/project'
    await repo.gh(['pr', 'edit', '42', '--body', text])
    await repo.gh(['api', 'repos/{owner}/{repo}/pulls/42', '-f', `body=${text}`])
    await repo.git(['switch', 'review'])
    expect(calls.every(([, where]) => where === '/one')).toBe(true)
    expect(calls[2]![0]).toEqual(['pr', 'edit', '--repo', 'github.com/Alpha/One', '42', '--body', text])
    expect(calls[3]![0]).toEqual(['api', 'repos/Alpha/One/pulls/42', '--hostname', 'github.com', '-f', `body=${text}`])
    expect(location.target?.root).not.toBe(cwd)
  })

  test('no fallback to a local number or authenticated call on an arbitrary host', async () => {
    const calls: string[][] = []
    const hosts = { ...run, gh: async (args: string[]) => {
      calls.push(args)
      return 'github.com\ngit.example\n'
    } }
    for (const invalid of ['#0', '1.1', 'https://github.com@evil.example/a/b/pull/42', 'https://github.com/a/../pull/42', 'pr://a/b/1/42', 'https://evil.example/a/b/pull/42']) {
      await expect(locateGit(hosts, '/one', 'pull', invalid, first)).rejects.toThrow()
    }
    expect(calls).toHaveLength(1)
    expect(calls[0]).not.toContain('evil.example')
    const other = await locateGit(hosts, '/one', 'pull', 'https://git.example/a/b/pull/42', first)
    expect(other.target?.host).toBe('git.example')
    expect(ghTrouble('no git remotes found')).toContain('GitHub remote')
    expect(ghTrouble('not logged in')).toContain('gh auth login')
  })

  test('fork and fetch/push identity come from the reported destination, not the first remote', () => {
    for (const url of ['git@github.com:alpha/one.git', 'ssh://git@github.com/Alpha/One.git', 'https://github.com/Alpha/One/']) expect(sameRepo(remoteRepo(url)!, first)).toBe(true)
    expect(sameRepo(remoteRepo('https://notgithub.com/Alpha/One')!, first)).toBe(false)
    expect(remoteRepo('https://github.com@bad.test/Alpha/One')).toBeUndefined()
    expect(remoteRepo('file:///tmp/example')).toBeUndefined()
    const info = RepoInfo.parse({ url: 'https://github.com/Alpha/One', nameWithOwner: 'Alpha/One', parent: { owner: { login: 'org' }, name: 'original' }, mergeCommitAllowed: false, squashMergeAllowed: true, rebaseMergeAllowed: false })
    expect(info.parent?.nameWithOwner).toBe('org/original')
    expect(() => repoTarget('/one', { ...info, nameWithOwner: second.slug })).toThrow('different repository')
  })

  test('the ninth tab evicts a clean tab, never a local review or unpublished request', () => {
    const keys = [gitKey('pull', { ...first, target: first, arg: '42' }), gitKey('pull', { ...second, target: second, arg: 'new' })]
    const list = Array.from({ length: MAX_OPEN }, (_, i) => ({ name: keys[i] ?? `doc${i}`, path: '', shownAt: i }))
    const next = openArtifact(list, { name: 'next', path: '' }, 99, undefined, new Set(keys))
    expect(next.slice(0, 2).map(t => t.name)).toEqual(keys)
    expect(next.some(t => t.name === 'doc2')).toBe(false)
    expect(openArtifact(list, { name: 'next', path: '' }, 99, undefined, new Set(list.map(t => t.name)))).toBe(list)
  })

  test('search combines review and branch filters; pages keep their cursor and reject cross-repository results', async () => {
    const node = { repository: { nameWithOwner: first.slug }, number: 42, title: 'Fix', state: 'OPEN', isDraft: false, headRefName: 'feature/x', baseRefName: 'main', updatedAt: '', commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE' } } }] } }
    const api = { ...run, gh: async (args: string[]) => {
      expect(args).toContain('q=repo:Alpha/One is:pr is:open review-requested:@me head:"feature/x"')
      expect(args).toContain('cursor=p2')
      return JSON.stringify({ nodes: [node], pageInfo: { hasNextPage: true, endCursor: 'p3' } })
    } }
    const next = () => pullPage(api, first, 'review', 'head', 'feature/x', 'p2')
    expect(await next()).toMatchObject({ cursor: 'p3', rows: [{ number: 42, statusCheckRollup: [{ state: 'FAILURE' }] }] })
    node.repository.nameWithOwner = second.slug
    await expect(next()).rejects.toThrow('another repository')
  })
})
