import { afterAll, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ConflictList, Resolution } from '../app/utils/omp/conflicts'
import { checkFinish, conflictSources } from '../app/utils/omp/conflicts'
import { mergeBaseLocally, reviewResolution } from '../app/utils/omp/pull-finish'
import { operationArgs, runner } from '../app/utils/omp/repo'
import { listConflicts, readConflict, saveConflict } from '../src-tauri/resources/git-conflicts'

// Many git calls each, which take seconds on CI's Windows.
setDefaultTimeout(30_000)

// `.native`: Windows' temp folder can come in its short form (RUNNER~1), and git answers the long one.
const sandbox = realpathSync.native(mkdtempSync(join(tmpdir(), 'ompi-conflicts-')))
afterAll(() => rmSync(sandbox, { recursive: true, force: true }))

// Don't inherit a caller's index, signing settings, hooks, aliases or remote URL rewrites.
function run(cwd: string, code: number, args: string[], stdin?: Buffer) {
  const p = Bun.spawnSync(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
    cwd, stdin, env: { PATH: process.env.PATH, HOME: sandbox, GIT_CONFIG_NOSYSTEM: '1', GIT_EDITOR: 'true', GIT_ALLOW_PROTOCOL: 'file' },
  })
  if (p.exitCode !== code) throw new Error(`git ${args.join(' ')} exited ${p.exitCode}: ${p.stderr}${p.stdout}`)
  return p.stdout
}
const git = (root: string, ...args: string[]) => run(root, 0, args).toString()
const stop = (root: string, ...args: string[]) => run(root, 1, args)
const rev = (root: string, ref: string) => git(root, 'rev-parse', ref).trim()

function init() {
  const root = mkdtempSync(join(sandbox, 'repo-'))
  git(root, 'init', '-qb', 'main')
  git(root, 'config', 'core.autocrlf', 'false')
  return root
}

function commit(root: string, subject: string, files: Record<string, string | Buffer | null>) {
  for (const [path, data] of Object.entries(files)) {
    const name = join(root, path)
    if (data === null) rmSync(name)
    else {
      if (path.includes('/')) mkdirSync(dirname(name), { recursive: true })
      writeFileSync(name, data)
    }
  }
  git(root, 'add', '-A')
  git(root, 'commit', '-qm', subject)
}

function merge(...paths: string[]) {
  const root = init()
  const change = (side: string) => commit(root, side, Object.fromEntries(paths.map(path => [path, `${side}\n`])))
  change('base')
  git(root, 'switch', '-qc', 'topic')
  change('incoming')
  git(root, 'switch', '-q', 'main')
  change('local')
  stop(root, 'merge', 'topic')
  return root
}

async function open(list: ConflictList, path = 'f') {
  const { root, step } = list
  const file = list.files.find(f => f.path === path)
  if (!file) throw new Error(`Missing conflict: ${path}`)
  const target = { root, step, path, file }
  const read = await readConflict(root, target)
  const request = { ...target, token: read.token }
  return { read, request, save: (choice: Resolution, text?: string) => saveConflict(root, { ...request, choice, text }) }
}

test('pull: worktrees are isolated; replaying two commits on the same path needs two decisions', async () => {
  const root = init()
  const remote = join(sandbox, 'remote.git')
  const other = join(sandbox, 'linked')
  git(root, 'init', '--bare', '-qb', 'main', remote)
  commit(root, 'base', { f: 'base\n' })
  git(root, 'worktree', 'add', '-qb', 'upstream', other)
  commit(other, 'upstream', { f: 'remote\n' })
  git(other, 'push', '-q', remote, 'HEAD:main')
  commit(root, 'first', { f: 'local1\n' })
  commit(root, 'second', { f: 'local2\n' })
  const upstream = rev(other, 'HEAD')
  const local = rev(root, 'HEAD')
  stop(root, 'pull', '--no-rebase', remote, 'main')
  const list = await listConflicts(root)
  expect(list).toMatchObject({ root, operation: 'merge', files: [{
    path: 'f', base: { oid: rev(root, ':1:f'), mode: '100644' },
    ours: { oid: rev(root, ':2:f') }, theirs: { oid: rev(root, ':3:f') },
  }] })
  const pull = await open(list)
  expect(pull.read.input).toMatchObject({ base: 'base\n', ours: 'local2\n', theirs: 'remote\n' })
  stop(other, 'merge', 'main')
  const linked = await listConflicts(other)
  expect(linked).toMatchObject({ root: other, operation: 'merge' })
  await expect(saveConflict(other, { ...pull.request, choice: 'theirs' })).rejects.toThrow()
  const reverse = await open(linked)
  expect(reverse.read.input).toMatchObject({ ours: 'remote\n', theirs: 'local2\n' })
  expect((await reverse.save('ours')).staged).toBe(true)
  expect(git(other, 'show', ':f')).toBe('remote\n')
  expect(git(root, 'show', ':2:f')).toBe('local2\n')
  git(root, 'merge', '--abort')
  await expect(pull.save('theirs')).rejects.toThrow()
  expect(readFileSync(join(root, 'f'), 'utf8')).toBe('local2\n')

  writeFileSync(join(root, '.git/info/attributes'), 'f conflict-marker-size=10\n')
  git(root, 'config', 'merge.conflictStyle', 'diff3')
  stop(root, 'pull', '--rebase', remote, 'main')
  const first = await listConflicts(root)
  expect(first.operation).toBe('rebase')
  expect(conflictSources(first, false)).toMatchObject({ local: 'theirs', incomingLabel: first.ours })
  expect(first.ours).toContain(upstream.slice(0, 12))
  expect(first.theirs).toContain(rev(root, 'REBASE_HEAD').slice(0, 12))
  const one = await open(first)
  expect(one.read.input).toMatchObject({ base: 'base\n', ours: 'remote\n', theirs: 'local1\n', manual: false })
  expect((await one.save('result', 'combined\n')).staged).toBe(true)
  expect(rev(root, 'HEAD')).toBe(upstream)
  git(root, 'config', 'merge.conflictStyle', 'zdiff3')
  stop(root, 'rebase', '--continue')
  const second = await listConflicts(root)
  expect(second.step).not.toBe(first.step)
  expect(second.theirs).toContain(local.slice(0, 12))
  await expect(one.save('ours')).rejects.toThrow()
  const two = await open(second)
  expect(two.read.input).toMatchObject({ base: 'local1\n', ours: 'combined\n', theirs: 'local2\n', manual: false })
  expect((await two.save('theirs')).staged).toBe(true)
  git(root, 'rebase', '--continue')
  expect(git(root, 'show', 'HEAD~:f')).toBe('combined\n')
  expect(git(root, 'show', 'HEAD:f')).toBe('local2\n')
  expect(rev(remote, 'main')).toBe(upstream)
})

test('cherry-pick, revert and stash pop expose the actual three stages; resolving does not drop the stash', async () => {
  const root = init()
  commit(root, 'base', { f: 'base\n' })
  git(root, 'switch', '-qc', 'topic')
  commit(root, 'incoming', { f: 'incoming\n' })
  git(root, 'switch', '-q', 'main')
  commit(root, 'one', { f: 'one\n' })
  commit(root, 'two', { f: 'two\n' })
  stop(root, 'cherry-pick', 'topic')
  const pick = await listConflicts(root)
  expect(pick.operation).toBe('cherry-pick')
  expect((await open(pick)).read.input).toMatchObject({ base: 'base\n', ours: 'two\n', theirs: 'incoming\n' })
  git(root, 'cherry-pick', '--abort')
  stop(root, 'revert', '--no-edit', 'HEAD~')
  const revert = await listConflicts(root)
  expect(revert.operation).toBe('revert')
  expect((await open(revert)).read.input).toMatchObject({ base: 'one\n', ours: 'two\n', theirs: 'base\n' })
  git(root, 'revert', '--abort')
  writeFileSync(join(root, 'f'), 'stashed\n')
  git(root, 'stash', 'push', '-q')
  const stash = rev(root, 'refs/stash')
  commit(root, 'current', { f: 'current\n' })
  stop(root, 'stash', 'pop')
  const popped = await listConflicts(root)
  expect(popped.operation).toBe('unmerged-index')
  const file = await open(popped)
  expect(conflictSources(popped, false)).toMatchObject({ localLabel: 'Git stage 2', incomingLabel: 'Git stage 3' })
  expect(conflictSources(popped, true)).toMatchObject({ local: 'theirs', localLabel: 'Stashed changes' })
  expect(() => checkFinish(popped, popped, 'abort')).toThrow()
  expect(file.read.input).toMatchObject({ base: 'two\n', ours: 'current\n', theirs: 'stashed\n' })
  expect((await file.save('theirs')).staged).toBe(true)
  expect(git(root, 'show', ':f')).toBe('stashed\n')
  expect(rev(root, 'refs/stash')).toBe(stash)
})

test('a PR worktree hands its stopped merge to the resolver and returns a reviewable merge, never a push', async () => {
  const root = init()
  const cwd = join(root, '..', 'pr-checkout')
  const branch = 'pr-17-local'
  commit(root, 'common', { f: 'base\n' })
  git(root, 'switch', '-qc', 'feature')
  commit(root, 'feature', { f: 'head\n' })
  const head = rev(root, 'HEAD')
  git(root, 'switch', '-q', 'main')
  commit(root, 'target', { f: 'upstream\n' })
  const base = rev(root, 'HEAD')
  git(root, 'worktree', 'add', '-qb', branch, cwd, head)
  const plan = { cwd, branch, head, base }
  const local = runner(async (program, args, where) => {
    if (where !== cwd || program !== 'git' || args.includes('push')) throw new Error('Unexpected remote or parent action')
    const result = run(cwd, args[0] === 'merge' ? 1 : 0, args)
    return { code: args[0] === 'merge' ? 1 : 0, out: result.toString(), err: '', cut: false }
  })
  expect(await mergeBaseLocally(local, plan)).toBe('conflict')
  const list = await listConflicts(cwd)
  expect(conflictSources(list, false).local).toBe('ours')
  expect(() => checkFinish(list, list, 'continue')).toThrow()
  expect((await (await open(list)).save('result', 'combined\n')).staged).toBe(true)
  const before = await listConflicts(cwd)
  writeFileSync(join(cwd, 'f'), 'out of band\n')
  git(cwd, 'add', 'f')
  const changed = await listConflicts(cwd)
  expect(() => checkFinish(before, changed, 'continue')).toThrow()
  writeFileSync(join(cwd, 'f'), 'combined\n')
  git(cwd, 'add', 'f')
  checkFinish(before, await listConflicts(cwd), 'continue')
  git(cwd, ...operationArgs('merge', 'continue'))
  const preview = await reviewResolution(local, plan)
  expect(preview.sha).toBe(rev(cwd, 'HEAD'))
  expect(preview.stat).toContain('f |')
  expect(git(cwd, 'show', 'HEAD:f')).toBe('combined\n')
  expect(rev(root, 'main')).toBe(base)
  expect(rev(root, 'feature')).toBe(head)
})

test('whole-file choices are literal, include clean hunks, handle absent sides and stage only the chosen path', async () => {
  const root = init()
  const magic = process.platform === 'win32' ? '-file [12]' : ':(glob)*'
  const spaced = process.platform === 'win32' ? '- file with spaces' : '- file\twith spaces\n[1]'
  const renamed = (side: string) => `${side}\nsecond\nthird\nfourth\nfifth\nsixth\n`
  const text = (side: string) => `${side === 'local' ? 'local only' : 'start'}\na\nb\n${side}\nc\nd\n${side === 'incoming' ? 'incoming only' : 'end'}\n`
  const common = (side: string) => ({ [magic]: text(side), [spaced]: text(side) })
  const bytes = Buffer.from([0, 0xff, 3])
  commit(root, 'base', { ...common('base'), old: renamed('base'), bin: '\0base', gone: 'remove', keep: 'retain', other: 'initial' })
  git(root, 'switch', '-qc', 'topic')
  commit(root, 'incoming', { ...common('incoming'), old: null, new: renamed('incoming'), bin: bytes, gone: null, keep: '', added: 'incoming' })
  git(root, 'switch', '-q', 'main')
  commit(root, 'local', { ...common('local'), old: renamed('local'), bin: '\0local', gone: 'modified', keep: null, added: 'local' })
  stop(root, 'merge', 'topic')
  const head = rev(root, 'HEAD')
  writeFileSync(join(root, 'other'), 'staged')
  git(root, 'add', 'other')
  writeFileSync(join(root, 'other'), 'unstaged')
  const list = await listConflicts(root)
  expect(list.staged).toContain('other')
  expect(list.files.map(f => f.path).sort()).toEqual([magic, spaced, 'new', 'bin', 'gone', 'keep', 'added'].sort())
  const choices = [
    [magic, 'ours', text('local')], [spaced, 'theirs', text('incoming')],
    ['new', 'ours', renamed('local')], ['bin', 'theirs', bytes], ['added', 'theirs', 'incoming'],
    ['gone', 'theirs', null], ['keep', 'theirs', ''],
  ] as const
  for (const [path, choice, expected] of choices) {
    const { request, read, save } = await open(list, path)
    if (path === 'new') expect(request.file.original).toBe('old')
    if (path === 'bin') expect(read.input).toBeUndefined()
    if (path === 'added') expect(request.file.base).toBeUndefined()
    if (path === 'gone') expect(request.file.theirs).toBeUndefined()
    if (path === 'keep') expect(request.file.ours).toBeUndefined()
    expect((await save(choice)).staged).toBe(true)
    if (expected === null) {
      expect(existsSync(join(root, path))).toBe(false)
      expect(git(root, 'ls-files', '--', path)).toBe('')
    }
    else {
      const data = typeof expected === 'string' ? Buffer.from(expected) : expected
      expect(readFileSync(join(root, path))).toEqual(data)
      expect(run(root, 0, ['show', `:${path}`])).toEqual(data)
    }
  }
  expect(existsSync(join(root, 'old'))).toBe(false)
  expect(git(root, 'ls-files', '-u')).toBe('')
  expect(git(root, 'show', ':other')).toBe('staged')
  expect(readFileSync(join(root, 'other'), 'utf8')).toBe('unstaged')
  expect(rev(root, 'HEAD')).toBe(head)
  const ready = await listConflicts(root)
  expect(ready).toMatchObject({ operation: 'merge', files: [] })
  expect(ready.staged).toContain('other')
  const tree = git(root, 'write-tree').trim()
  git(root, 'merge', '--continue')
  expect(rev(root, 'HEAD^{tree}')).toBe(tree)
  expect(rev(root, 'HEAD^2')).toBe(rev(root, 'topic'))
  expect(git(root, 'diff', '--name-only')).toBe('other\n')
})

test('an external edit survives stale choices and reopening; a failed add retries the saved bytes without another write', async () => {
  const root = merge('f')
  const path = join(root, 'f')
  const first = await open(await listConflicts(root))
  const manual = 'my prior edit\n<<<<<<< intentional text\n'
  writeFileSync(path, manual)
  await expect(first.save('theirs')).rejects.toThrow()
  const reopened = await open(await listConflicts(root))
  expect(reopened.read.input).toMatchObject({ manual: true, result: manual })
  expect(readFileSync(path, 'utf8')).toBe(manual)
  const lock = join(root, '.git/index.lock')
  const result = `${'line\r\n'.repeat(2001)}last line without newline`
  writeFileSync(lock, '')
  const saved = await reopened.save('result', result)
  expect(saved.staged).toBe(false)
  expect(saved.error).toBeTruthy()
  expect(saved.token).toBeTruthy()
  expect(readFileSync(path, 'utf8')).toBe(result)
  expect(git(root, 'ls-files', '-u')).not.toBe('')
  rmSync(lock)
  const retried = await saveConflict(root, { ...reopened.request, token: saved.token!, choice: 'working' })
  expect(retried.staged).toBe(true)
  expect(git(root, 'show', ':f')).toBe(result)
  expect(git(root, 'ls-files', '-u')).toBe('')
  expect(git(root, 'diff', '--cached', '--name-only')).toBe('f\n')
})

test('an external index resolution or a changed operation invalidates the decision even with identical working bytes', async () => {
  const root = merge('index', 'operation')
  const list = await listConflicts(root)
  const index = await open(list, 'index')
  const operation = await open(list, 'operation')
  const initial = readFileSync(join(root, 'index'), 'utf8')
  run(root, 0, ['update-index', '--index-info'], Buffer.from(`100755 ${rev(root, ':2:index')} 2\tindex\n`))
  const changed = git(root, 'ls-files', '-u', 'index')
  await expect(index.save('ours')).rejects.toThrow()
  expect(git(root, 'ls-files', '-u', 'index')).toBe(changed)
  const refreshed = await open(await listConflicts(root), 'index')
  git(root, 'add', 'index')
  await expect(refreshed.save('result', 'replacement')).rejects.toThrow()
  expect(git(root, 'show', ':index')).toBe(initial)
  expect(readFileSync(join(root, 'index'), 'utf8')).toBe(initial)
  const stages = git(root, 'ls-files', '-u')
  const working = readFileSync(join(root, 'operation'))
  git(root, 'merge', '--quit')
  await expect(operation.save('ours')).rejects.toThrow()
  expect(git(root, 'ls-files', '-u')).toBe(stages)
  expect(readFileSync(join(root, 'operation'))).toEqual(working)
})

test.skipIf(process.platform === 'win32')('a manual result preserves the executable bit and an empty result is not a deletion', async () => {
  const root = init()
  const path = join(root, 'script')
  writeFileSync(path, 'base\n', { mode: 0o755 })
  commit(root, 'base', {})
  git(root, 'switch', '-qc', 'topic')
  commit(root, 'incoming', { script: 'incoming\n' })
  git(root, 'switch', '-q', 'main')
  commit(root, 'local', { script: 'local\n' })
  stop(root, 'merge', 'topic')
  const file = await open(await listConflicts(root), 'script')
  expect((await file.save('result', '')).staged).toBe(true)
  expect(statSync(path).mode & 0o111).not.toBe(0)
  expect(git(root, 'ls-files', '-s', 'script')).toStartWith('100755 ')
  expect(git(root, 'show', ':script')).toBe('')
})

test.skipIf(process.platform === 'win32')('neither a swapped file nor a symlinked parent can redirect a resolution', async () => {
  const root = merge('file', 'dir/file')
  const list = await listConflicts(root)
  const stages = git(root, 'ls-files', '-u')
  for (const name of ['file', 'dir']) {
    const path = name === 'dir' ? 'dir/file' : 'file'
    const prior = await open(list, path)
    const before = readFileSync(join(root, path))
    renameSync(join(root, name), join(sandbox, name))
    symlinkSync(join(sandbox, name), join(root, name))
    await expect(prior.save('result', 'overwrite')).rejects.toThrow()
    const blocked = await open(list, path)
    expect(blocked.read.blocked).toBe(true)
    expect(blocked.read.reason).toBeTruthy()
    await expect(blocked.save('theirs')).rejects.toThrow()
    expect(readFileSync(join(sandbox, path))).toEqual(before)
  }
  expect(git(root, 'ls-files', '-u')).toBe(stages)
})
