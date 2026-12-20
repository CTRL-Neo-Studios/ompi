// bun test app/utils/omp/repo.test.ts
import { describe, expect, test } from 'bun:test'
import { Issue, Pull, branchRows, checksLine, checksOf, conversation, defaultFavourites, deleteBranchQuestion, diverged, draftPull, ghTrouble, githubSlug, gitWords, inTheWay, issueState, lanes, listEdit, logArgs, nextOp, parseLog, parseNumstat, parseRefs, parseStashes, pullState, recentBranches, takeSide, tracking, updateArgs, waitsOn, worktreeFolder } from './repo'
import type { Branch, Commit } from './repo'

const R = (code: number, err: string, out = '') => ({ code, out, err, cut: false })

describe('repo', () => {
  test('a failure reads as git said it, without its hints', () => {
    expect(gitWords(R(1, 'error: failed to push some refs to \'x\'\nhint: Updates were rejected\nhint: use git pull\n'))).toBe('error: failed to push some refs to \'x\'')
    expect(gitWords(R(1, '', 'CONFLICT (content): Merge conflict in f.txt\n'))).toBe('CONFLICT (content): Merge conflict in f.txt')
    expect(inTheWay(new Error('error: Your local changes to the following files would be overwritten by checkout:\n\tf.txt\nPlease commit your changes or stash them before you switch branches.'))).toBe(true)
    expect(inTheWay(new Error('error: cannot pull with rebase: You have unstaged changes.'))).toBe(true)
    expect(inTheWay(new Error('fatal: Authentication failed'))).toBe(false)
  })

  test('refs: branches with what they follow, the remote\'s default, tags', () => {
    const line = (...f: string[]) => f.join('\0')
    const { branches, defaultBranch } = parseRefs([
      line('refs/heads/dev', 'a1', 'origin/dev', 'ahead 2, behind 1', '*', '/r', '1700000000', '', 'Fix it'),
      line('refs/heads/old', 'b2', 'origin/old', 'gone', ' ', '', '1700000001', '', 'Old'),
      line('refs/heads/side', 'c3', '', '', ' ', '/r-side', '1700000002', '', 'Side'),
      line('refs/remotes/origin/HEAD', 'a1', '', '', ' ', '', '1700000000', 'refs/remotes/origin/main', 'x'),
      line('refs/remotes/origin/feature/x', 'd4', '', '', ' ', '', '1700000003', '', 'X'),
      line('refs/tags/v1.0', 'e5', '', '', ' ', '', '1700000004', '', 'Release'),
    ].join('\n'))
    expect(defaultBranch).toBe('main')
    expect(branches.map(b => [b.kind, b.name])).toEqual([['local', 'dev'], ['local', 'old'], ['local', 'side'], ['remote', 'origin/feature/x'], ['tag', 'v1.0']])
    expect(branches[0]).toMatchObject({ upstream: 'origin/dev', ahead: 2, behind: 1, current: true, date: 1700000000000 })
    expect(branches[1]).toMatchObject({ gone: true, current: false })
    expect(branches[2]).toMatchObject({ upstream: undefined, worktree: '/r-side' })
  })

  describe('the branch list (W57)', () => {
    const b = (name: string, o: Partial<Branch> = {}): Branch => ({ ref: `refs/heads/${name}`, name, kind: 'local', sha: 'a', ahead: 0, behind: 0, gone: false, current: false, date: 0, subject: '', ...o })
    const branches = [
      b('dev', { current: true, upstream: 'origin/dev' }), b('main', { upstream: 'origin/main' }), b('fix/login'),
      b('origin/dev', { kind: 'remote', ref: 'refs/remotes/origin/dev' }), b('origin/main', { kind: 'remote', ref: 'refs/remotes/origin/main' }),
      b('v1', { kind: 'tag', ref: 'refs/tags/v1', date: 1 }), b('v2', { kind: 'tag', ref: 'refs/tags/v2', date: 2 }),
    ]
    const actions = [{ id: 'next', label: 'Pull 2', icon: '', always: true }, { id: 'aside', label: 'Put my changes aside', icon: '', words: 'stash' }]
    const show = (rows: ReturnType<typeof branchRows>) => rows.map(r => (r.kind === 'action' ? `do ${r.action.label}` : r.kind === 'group' ? `${r.folded ? '›' : '⌄'} ${r.title} ${r.count}` : `${r.favourite ? '★' : ''}${r.branch.name}`))
    const rows = (query: string, o: Partial<Parameters<typeof branchRows>[0]> = {}) => show(branchRows({ branches, actions, query, folded: { tag: true }, favourites: ['main', 'origin/main'], recent: [], ...o }))

    test('nothing typed: the listed actions, favourites first, a folded group counted', () => {
      expect(rows('')).toEqual(['do Pull 2', '⌄ Local 3', '★main', 'dev', 'fix/login', '⌄ Remote 2', '★origin/main', 'origin/dev', '› Tags 2'])
    })
    test('typed words: every one in the name, actions by their words too, every group open', () => {
      expect(rows('ma')).toEqual(['⌄ Local 1', '★main', '⌄ Remote 1', '★origin/main'])
      expect(rows('stash')).toEqual(['do Put my changes aside'])
      expect(rows('v')).toEqual(['⌄ Local 1', 'dev', '⌄ Remote 1', 'origin/dev', '⌄ Tags 2', 'v2', 'v1'])
      expect(rows('origin dev')).toEqual(['⌄ Remote 1', 'origin/dev'])
      expect(rows('zzz')).toEqual([])
    })
    test('Recent only past five local branches, the ones that still exist, newest first', () => {
      const recent = recentBranches('checkout: moving from main to dev\ncommit: x\ncheckout: moving from gone to main\n')
      expect(recent).toEqual(['dev', 'main', 'gone'])
      expect(rows('', { recent })).not.toContain('⌄ Recent 2')
      const many = [...branches, b('a'), b('b'), b('c')]
      expect(rows('', { recent, branches: many }).slice(1, 4)).toEqual(['⌄ Recent 2', 'dev', '★main'])
      expect(rows('dev', { recent, branches: many })).not.toContain('⌄ Recent 2')
    })
    test('favourites start as the remote\'s default branch, here and there', () => {
      expect(defaultFavourites({ branches, defaultBranch: 'main' })).toEqual(['main', 'origin/main'])
      expect(defaultFavourites({ branches })).toEqual([])
    })
    test('Update fetches into a branch from what it follows; refused when both moved', () => {
      expect(updateArgs(b('feat', { upstream: 'origin/feature/x' }))).toEqual(['fetch', 'origin', 'feature/x:feat'])
      expect(updateArgs(b('feat'))).toBeUndefined()
      expect(updateArgs(b('feat', { upstream: 'main' }))).toBeUndefined()
      expect(updateArgs(b('feat', { upstream: 'origin/feat', gone: true }))).toBeUndefined()
      expect(diverged(new Error(' ! [rejected]        side       -> side  (non-fast-forward)'))).toBe(true)
      expect(diverged(new Error('fatal: refusing to fetch into branch \'refs/heads/main\' checked out at \'/r\''))).toBe(false)
    })
    test('a new worktree goes beside the repository, named after the branch', () => {
      expect(worktreeFolder('/code/app', 'feature/x y')).toBe('/code/app-feature-x-y')
    })
  })

  test('the head\'s one button: pull first, then push, publish, else fetch', () => {
    const b = (o: Partial<Branch>): Branch => ({ ref: 'refs/heads/dev', name: 'dev', kind: 'local', sha: 'a', ahead: 0, behind: 0, gone: false, current: true, date: 0, subject: '', upstream: 'origin/dev', ...o })
    expect(nextOp(b({ ahead: 2, behind: 1 }))).toEqual({ op: 'pull', label: 'Pull 1' })
    expect(nextOp(b({ ahead: 2 }))).toEqual({ op: 'push', label: 'Push 2' })
    expect(nextOp(b({ upstream: undefined }))).toEqual({ op: 'publish', label: 'Publish' })
    expect(nextOp(b({ gone: true }))).toEqual({ op: 'publish', label: 'Publish' })
    expect(nextOp(b({}))).toEqual({ op: 'fetch', label: 'Fetch' })
    expect(nextOp(undefined)).toEqual({ op: 'fetch', label: 'Fetch' })
    expect(tracking(b({ ahead: 2, behind: 1 }))).toBe('2 to push · 1 to pull')
    expect(tracking(b({}))).toBe('up to date')
  })

  test('the log: refs as chips, a root commit, a merge', () => {
    const rec = (...f: string[]) => `${f.join('\0')}\x1e`
    const log = parseLog(`${rec('m', 'a b', 'Ann', 'a@x', '1700000000', 'HEAD -> refs/heads/dev, refs/remotes/origin/dev, refs/remotes/origin/HEAD, tag: refs/tags/v1', 'Merge')}\n${rec('a', '', 'Bo', 'b@x', '1600000000', '', 'First')}\n`)
    expect(log[0]).toMatchObject({ sha: 'm', parents: ['a', 'b'], refs: [{ name: 'dev', kind: 'local' }, { name: 'origin/dev', kind: 'remote' }, { name: 'v1', kind: 'tag' }] })
    expect(log[1]).toMatchObject({ sha: 'a', parents: [], refs: [], subject: 'First', date: 1600000000000 })
  })

  test('the log\'s arguments: git\'s own filters, every branch without stashes', () => {
    const all = logArgs({ branch: 'all', author: 'ann', since: '2026-12-01', path: 'app' }, 300)
    expect(all).toContain('--skip=300')
    expect(all).toContain('--author=ann')
    expect(all.slice(-6)).toEqual(['--branches', '--remotes', '--tags', 'HEAD', '--', 'app'])
    expect(logArgs({ branch: 'current' }, 0, 'origin/dev').slice(-3)).toEqual(['HEAD', 'origin/dev', '--'])
    expect(logArgs({ branch: 'current', text: 'fix' }, 0)).toContain('--grep=fix')
  })

  test('lanes: a straight line, a branch merged back, a tip of its own, a page\'s edge', () => {
    const c = (sha: string, ...parents: string[]): Commit => ({ sha, parents, author: '', email: '', date: 0, refs: [], subject: '' })
    // m merges b into a; b and a both come from r; x is a branch tip nothing above expects.
    const rows = lanes([c('m', 'a', 'b'), c('b', 'r'), c('x', 'a'), c('a', 'r'), c('r', 'p')])
    expect(rows.map(r => r.col)).toEqual([0, 1, 2, 0, 0])
    // m starts the lane: nothing above it; it opens a second lane for b.
    expect(rows[0]!.lines).toEqual([[0, 0.5, 0, 1, 0], [0, 0.5, 1, 1, 1]])
    // x starts a lane of its own, with a new colour, and runs into a's lane.
    expect(rows[2]!.lines).toContainEqual([2, 0.5, 0, 1, 2])
    expect(rows[2]!.color).toBe(2)
    // At a, b's lane waits for r too: it bends into a's lane, which runs on straight.
    expect(rows[3]!.lines).toContainEqual([1, 0, 0, 1, 1])
    expect(rows[3]!.lines).toContainEqual([0, 0.5, 0, 1, 0])
    // r's parent p is past the page: its line runs off the bottom.
    expect(rows[4]!.lines).toEqual([[0, 0, 0, 0.5, 0], [0, 0.5, 0, 1, 0]])
    // A straight line stays in lane 0.
    expect(lanes([c('a', 'b'), c('b', 'c'), c('c')]).map(r => [r.col, r.width])).toEqual([[0, 1], [0, 1], [0, 1]])
    // An octopus merge opens a lane per extra parent.
    expect(lanes([c('o', 'a', 'b', 'd')])[0]!.lines.map(l => l[2])).toEqual([0, 1, 2])
  })

  test('a commit\'s files, renames included; stashes', () => {
    expect(parseNumstat('abc\0' + '3\t1\tapp/a.ts\0-\t-\timg.png\0' + '2\t0\t\0old.ts\0new.ts\0')).toEqual([
      { path: 'app/a.ts', additions: 3, deletions: 1 },
      { path: 'img.png', additions: undefined, deletions: undefined },
      { path: 'new.ts', origPath: 'old.ts', additions: 2, deletions: 0 },
    ])
    expect(parseStashes('stash@{0}\0On dev: ompi: put aside before switching to main\x001700000000\n')).toEqual([{ ref: 'stash@{0}', message: 'ompi: put aside before switching to main', date: 1700000000000 }])
  })

  test('mine and theirs swap during a rebase', () => {
    expect(takeSide('merge', 'mine')).toBe('--ours')
    expect(takeSide('rebase', 'mine')).toBe('--theirs')
    expect(takeSide('rebase', 'theirs')).toBe('--ours')
    expect(takeSide('unmerged-index', 'mine')).toBe('--theirs')
  })

  test('pull requests: checks, trouble in words, the remote, a draft', () => {
    const checks = checksOf([
      { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' },
      { __typename: 'CheckRun', name: 'lint', status: 'IN_PROGRESS', conclusion: '' },
      { __typename: 'StatusContext', context: 'ci/x', state: 'FAILURE', targetUrl: 'https://x' },
      { __typename: 'CheckRun', name: 'skip', status: 'COMPLETED', conclusion: 'SKIPPED' },
    ])
    expect(checks.map(c => c.state)).toEqual(['pass', 'pending', 'fail', 'skip'])
    expect(checksLine(checks)).toBe('1 check failing')
    expect(checksLine(checks.slice(0, 2))).toBe('checks running')
    expect(checksLine(checks.slice(0, 1))).toBe('checks passing')
    expect(ghTrouble(new Error('gh isn\'t installed'))).toContain('cli.github.com')
    expect(ghTrouble(new Error('gh: To use GitHub CLI in automation, set the GH_TOKEN environment variable.'))).toContain('gh auth login')
    expect(ghTrouble(new Error('none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use `gh auth login`'))).toBe('This repository\'s remote isn\'t on GitHub.')
    expect(githubSlug('https://github.com/CTRL-Neo-Studios/ompi.git')).toBe('CTRL-Neo-Studios/ompi')
    expect(githubSlug('git@github.com:a/b.git')).toBe('a/b')
    expect(githubSlug('https://gitlab.com/a/b.git')).toBeUndefined()
    expect(draftPull('feat/tab-strip', [{ subject: 'A', body: '' }, { subject: 'B', body: '' }])).toEqual({ title: 'Tab strip', body: '- A\n- B' })
    expect(draftPull('x', [{ subject: 'Fix it', body: 'Why' }])).toEqual({ title: 'Fix it', body: 'Why' })
  })

  test('deleting a branch says what goes with it', () => {
    const b: Branch = { ref: 'refs/heads/x', name: 'x', kind: 'local', sha: 'a', ahead: 0, behind: 0, gone: false, current: false, date: 0, subject: '' }
    expect(deleteBranchQuestion(b, 2).description).toBe('2 commits are on x and no other branch: they go with it.')
    expect(deleteBranchQuestion({ ...b, kind: 'remote', name: 'origin/feature/x' }, 0).title).toBe('Delete feature/x on origin?')
  })

  test('a request tab: list edits, its state, when it waits on the user, and whose comments are theirs (W47)', () => {
    expect(listEdit('label', ['bug', 'ui'], ['ui', 'docs', 'parser'])).toEqual(['--add-label', 'docs,parser', '--remove-label', 'bug'])
    expect(listEdit('reviewer', ['kai'], ['kai'])).toEqual([])
    const base = Pull.parse({
      id: 'PR_7', headRefOid: 'a'.repeat(40), baseRefOid: 'b'.repeat(40),
      number: 7, title: 'T', state: 'OPEN', isDraft: false, author: { login: 'ana' }, headRefName: 'h', baseRefName: 'main', updatedAt: '', body: '', url: '',
      reviews: [], commits: [], additions: 0, deletions: 0,
      comments: [{ id: 'IC_1', author: { login: 'kai' }, body: 'hi', createdAt: '2026-12-12T10:00:00Z', viewerDidAuthor: false }, { id: 'IC_2', author: { login: 'ana' }, body: 'yo', createdAt: '2026-12-12T11:00:00Z', viewerDidAuthor: true }],
      reviewRequests: [{ __typename: 'User', login: 'lee' }],
    })
    expect(pullState(base)).toBe('open')
    expect(pullState({ ...base, isDraft: true })).toBe('draft')
    expect(pullState({ ...base, state: 'MERGED' })).toBe('merged')
    expect(waitsOn(base, 'lee')).toBe(true)
    expect(waitsOn(base, 'ana')).toBe(false)
    expect(waitsOn({ ...base, reviewDecision: 'CHANGES_REQUESTED' }, 'ana')).toBe(true)
    expect(waitsOn({ ...base, state: 'CLOSED', reviewDecision: 'CHANGES_REQUESTED' }, 'ana')).toBe(false)
    expect(conversation(base).map(t => [t.who, t.id, t.mine])).toEqual([['kai', 'IC_1', false], ['ana', 'IC_2', true]])
  })

  test('an issue reads as gh gives it, its state and its comments in order (W49)', () => {
    const i = Issue.parse({
      number: 790, title: 'Tabs read as one space', state: 'CLOSED', stateReason: 'COMPLETED', author: { login: 'kai' }, body: '', url: 'u', createdAt: '',
      comments: [{ id: 'IC_2', author: { login: 'ana' }, body: 'fixed', createdAt: '2026-12-12T11:00:00Z', viewerDidAuthor: true }, { id: 'IC_1', author: { login: 'kai' }, body: 'seen', createdAt: '2026-12-12T10:00:00Z' }],
      closedByPullRequestsReferences: [{ number: 812, url: 'p' }],
    })
    expect(issueState(i)).toBe('closed')
    expect(i.labels).toEqual([])
    expect(conversation(i).map(t => [t.who, t.mine])).toEqual([['kai', undefined], ['ana', true]])
  })
})
