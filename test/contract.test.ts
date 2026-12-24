// Contract tests: the omp installed on this machine still speaks the protocol ompi relies on.
// Opt-in, because they need a real omp and a model it can start with (no prompt is sent to
// the model):
//
//   OMPI_CONTRACT=1 bun test test/contract.test.ts
//   OMPI_CONTRACT=1 OMPI_CONTRACT_MODEL=ollama/gemma4:latest OMPI_OMP=/path/to/omp bun test test/contract.test.ts
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { parseFrame } from '../app/utils/omp/frames'
import { Inventory } from '../app/utils/omp/inventory'
import { KeyProviders } from '../app/utils/omp/accounts'
import { EntriesPage, Goal, SessionState, SlashCommand, parseEntries } from '../app/utils/omp/schema'
import { labels } from '../app/utils/omp/transcript'
import { GitDiff, GitStatus, RunResult, Worktrees, hunkPatch } from '../app/utils/omp/git'
import { SessionStats, StatsReport, UsageReport } from '../app/utils/omp/usage'
import { Roster } from '../app/utils/omp/roster'
import { messagesSplit } from '../app/utils/omp/sidebar'
import type { ContextBreakdown } from '../app/utils/omp/types'
import { BRIDGE, type OmpProcess, startOmp } from './omp-rpc'

/** A plugin's extension that answers its view (Creator Mode). */
const VIEW_ECHO = join(import.meta.dir, 'fixtures/view-echo.ts')

const enabled = !!process.env.OMPI_CONTRACT
const MIN = [19, 4, 0]

/** A temporary folder by its long name: Windows' own can come in its short form (RUNNER~1). */
const tempDir = (name: string) => realpathSync.native(mkdtempSync(join(tmpdir(), name)))

describe.skipIf(!enabled)('contract with the installed omp', () => {
  let omp: OmpProcess
  /** Folders omp may still be in: Windows deletes them only once it has ended. */
  const leftovers: string[] = []
  const data = async (command: Record<string, unknown>) => {
    const r = await omp.request(command)
    expect(r).toMatchObject({ type: 'response', command: command.type, success: true })
    return r.data
  }

  beforeAll(async () => {
    const bin = process.env.OMPI_OMP ?? 'omp'
    const version = (await Bun.$`${bin} --version`.text()).trim().replace(/^omp\//, '')
    const parts = version.split(/[.-]/).slice(0, 3).map(Number)
    const supported = parts[0]! > MIN[0]! || (parts[0] === MIN[0] && (parts[1]! > MIN[1]! || (parts[1] === MIN[1] && parts[2]! >= MIN[2]!)))
    if (!supported) throw new Error(`omp ${version} is older than ompi's minimum ${MIN.join('.')}`)
    // As ompi starts omp: the report tool writes here.
    const reports = join(tempDir('ompi-contract-reports-'), 'reports.jsonl')
    omp = await startOmp({ omp: bin, model: process.env.OMPI_CONTRACT_MODEL ?? 'ollama/gemma4:latest', extensions: [BRIDGE, VIEW_ECHO], env: { OMPI_REPORTS: reports } })
  }, 90_000)

  afterAll(async () => {
    const code = await omp?.close()
    for (const dir of leftovers) rmSync(dir, { recursive: true, force: true })
    if (omp) expect(code).toBe(0)
  }, 30_000)

  test('ready offers protocol v2 and frame limits', () => {
    expect(omp.ready).toMatchObject({ type: 'ready', supportedProtocolVersions: expect.arrayContaining([2]) })
    expect(omp.ready.maxFrameBytes).toBeNumber()
  })

  test('the handshake the host sends is accepted', async () => {
    expect(await data({ type: 'negotiate_protocol', protocolVersion: 2 })).toMatchObject({ protocolVersion: 2 })
    await data({ type: 'set_event_filter', events: null, messageUpdates: 'delta' })
    await data({ type: 'set_ask_dialog', enabled: true })
  })

  test('get_state, get_entries and get_available_commands parse with ompi\'s schemas', async () => {
    const state = SessionState.parse(await data({ type: 'get_state' }))
    expect(state.sessionFile).toBeString()
    const page = EntriesPage.parse(await data({ type: 'get_entries' }))
    expect(parseEntries(page.entries).length).toBeGreaterThan(0)
    z.object({ commands: z.array(SlashCommand) }).parse(await data({ type: 'get_available_commands' }))
  })

  test('!cmd runs through omp\'s bash and is saved as ompi reads it (plans/W41 §3.2)', async () => {
    await data({ type: 'bash', command: 'echo contract; exit 4', excludeFromContext: true })
    const entries = parseEntries(EntriesPage.parse(await data({ type: 'get_entries' })).entries)
    const run = entries.flatMap(e => (e.type === 'message' && e.message.role === 'bashExecution' ? [e.message] : [])).at(-1)
    expect(run).toMatchObject({ command: 'echo contract; exit 4', output: 'contract\n', exitCode: 4, excludeFromContext: true })
  })

  test('set_label and navigate_tree are native', async () => {
    const first = parseEntries(EntriesPage.parse(await data({ type: 'get_entries' })).entries)[0]!
    await data({ type: 'set_label', entryId: first.id, label: 'contract' })
    const after = parseEntries(EntriesPage.parse(await data({ type: 'get_entries' })).entries)
    expect(labels(after).get(first.id)).toBe('contract')
    await data({ type: 'set_label', entryId: first.id })

    expect(await data({ type: 'navigate_tree', entryId: first.id })).toMatchObject({ cancelled: false })
    const missing = await omp.request({ type: 'navigate_tree', entryId: 'no-such-entry' })
    expect(missing).toMatchObject({ success: false })
  })

  test('the bridge loads and reports probed capabilities', async () => {
    const hello = await omp.bridge('hello')
    expect(hello).toMatchObject({ ok: true, version: 33, capabilities: { plan: true, editAssistant: true, context: true, modes: true, browser: true, jobs: true, inventory: true, keyProviders: true, memory: true, git: true, files: true, plugins: true, creator: true, predict: true, recap: true, history: true, agents: true, schedule: true, keywords: true, goal: true, advisor: true, prewalk: true, tiers: true, tools: true }, plan: { enabled: false } })
    expect(hello.capabilities).not.toHaveProperty('goto')
    const breakdown = await omp.bridge('context')
    expect(breakdown).toMatchObject({ ok: true, contextWindow: expect.any(Number), usedTokens: expect.any(Number) })
    expect(breakdown).not.toHaveProperty('unavailable')
    expect(await omp.bridge('jobs')).toMatchObject({ ok: true, running: [], recent: [] })
    expect(await omp.bridge('jobs.cancel', { id: 'no-such-job' })).toMatchObject({ ok: false, error: 'no-such-job isn\'t running' })
    // The Agents view (plans/W39-agent-hub.md): no agents yet; omp names one it doesn't know.
    expect(Roster.parse(await omp.bridge('agents'))).toMatchObject({ agents: [], spend: { session: 0, agents: 0 } })
    expect(await omp.bridge('agents.message', { id: 'Nobody', message: 'hi' })).toMatchObject({ ok: false, error: expect.stringContaining('Unknown agent "Nobody"') })
    const inventory = await omp.bridge('inventory')
    expect(inventory.ok).toBe(true)
    // Each item's raw definition stays in omp; only what ompi shows crosses over.
    const items = inventory.items as object[]
    expect(Array.isArray(items)).toBe(true)
    expect(items.some(i => 'raw' in i)).toBe(false)
    expect(Inventory.parse(inventory).items.length).toBeGreaterThan(0)
    expect(Array.isArray(inventory.disabled)).toBe(true)
    const keys = KeyProviders.parse(await omp.bridge('keyProviders')).providers
    expect(keys.find(k => k.id === 'openai')?.env).toBe('OPENAI_API_KEY')
  })

  test('tool output comes by tool when asked for, as totals and never as text (plans/W83)', async () => {
    // omp ends when it can't restore a session's model, so the session has one this machine has.
    const { provider, id: model } = (await data({ type: 'get_state' })).model as { provider: string, id: string }
    const dir = tempDir('ompi-contract-context-')
    const file = join(dir, 's.jsonl')
    const at = new Date().toISOString()
    let parentId: string | null = null
    const entry = (id: string, message: object) => {
      const e = { type: 'message', id, parentId, timestamp: at, message: { timestamp: Date.now(), ...message } }
      parentId = id
      return e
    }
    const call = (id: string, name: string, text: string) => [
      entry(`a-${id}`, { role: 'assistant', content: [{ type: 'toolCall', id, name, arguments: { path: 'x' } }], api: 'openai-completions', provider, model, stopReason: 'toolUse', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } }),
      entry(`r-${id}`, { role: 'toolResult', toolCallId: id, toolName: name, content: [{ type: 'text', text }], isError: false }),
    ]
    writeFileSync(file, [
      { type: 'session', version: 3, id: Bun.randomUUIDv7(), timestamp: at, cwd: dir },
      entry('u1', { role: 'user', content: 'look around' }),
      ...call('c1', 'read', 'SECRET_TEXT word '.repeat(400)),
      ...call('c2', 'read', 'more words '.repeat(100)),
      ...call('c3', 'bash', 'a line '.repeat(50)),
    ].map(e => JSON.stringify(e)).join('\n') + '\n')
    const seeded = await startOmp({ omp: process.env.OMPI_OMP, cwd: dir, extensions: [BRIDGE], args: ['--session', file] })
    try {
      expect(await seeded.bridge('context')).not.toHaveProperty('tools')
      const b = await seeded.bridge('context', { detail: true }) as unknown as ContextBreakdown
      expect(b.tools).toMatchObject([{ name: 'read', calls: 2 }, { name: 'bash', calls: 1 }])
      expect(JSON.stringify(b)).not.toContain('SECRET_TEXT')
      expect(messagesSplit(b)).toMatchObject({ output: b.tools!.reduce((n, t) => n + t.tokens, 0) })
    }
    finally {
      await seeded.close()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)

  test('the bridge gives omp its comments, terminal and report tools, always loaded (plans/W14-artifacts.md §3.3)', async () => {
    const state = JSON.stringify(await data({ type: 'get_state' }))
    expect(state).toContain('artifact_comments')
    expect(state).toContain('ask_in_terminal')
    expect(state).toContain('ompi_report')
  })

  test('Creator Mode turns its offer tool on and off, and plugin views reach their extension (plans/W24)', async () => {
    const tools = async () => JSON.stringify(await data({ type: 'get_state' }))
    expect(await tools()).not.toContain('offer_plugin')
    const root = tempDir('ompi-contract-made-')
    try {
      expect(await omp.bridge('mode.set', { name: 'Creator', creator: root })).toMatchObject({ ok: true, mode: 'Creator' })
      expect(await tools()).toContain('offer_plugin')
      expect(await omp.bridge('mode.set', { name: 'Build', instructions: '' })).toMatchObject({ ok: true, mode: null })
      expect(await tools()).not.toContain('offer_plugin')
    }
    finally {
      rmSync(root, { recursive: true, force: true })
    }
    expect(await omp.bridge('view.call', { plugin: 'echo', name: 'hi', data: [1] })).toMatchObject({ ok: true, data: { name: 'hi', data: [1] } })
    expect(await omp.bridge('view.call', { plugin: 'echo', name: 'fail' })).toMatchObject({ ok: false, error: 'nope' })
    const sent = omp.waitFor(f => typeof f.message === 'string' && f.message.startsWith('ompi-view:'))
    await data({ type: 'prompt', message: '/echo-send' })
    expect(JSON.parse(String((await sent).message).slice('ompi-view:'.length))).toEqual({ plugin: 'echo', data: { n: 1 }, open: 'main' })
  })

  test('the bridge reports omp\'s memory and applies its settings by id', async () => {
    // Off here (a protocol host's default): applying `off` again touches no memory files.
    const status = await omp.bridge('memory.status')
    expect(status).toMatchObject({ ok: true, status: { backend: 'off', active: false } })
    expect((status.cacheDirs as string[]).map(d => basename(d))).toEqual(['fastembed', 'fastembed-runtime'])
    expect(await omp.bridge('memory.apply', { values: { 'memory.backend': 'off' } })).toMatchObject({ ok: true, status: { backend: 'off' } })
    expect(await omp.bridge('memory.apply', { values: { 'no.such.setting': 1 } })).toMatchObject({ ok: false, error: 'omp has no setting no.such.setting' })
    // What the Memory view calls; with memory off they answer without touching any memory files.
    expect(await omp.bridge('memory.search', { query: 'deploy' })).toMatchObject({ ok: true, result: { backend: 'off', count: 0, items: [] } })
    expect(await omp.bridge('memory.run', { verb: 'stats' })).toMatchObject({ ok: true, text: '' })
    expect(await omp.bridge('memory.files')).toMatchObject({ ok: true, files: [] })
    expect(await omp.bridge('memory.forget', { id: 'x' })).toMatchObject({ ok: false, error: 'omp\'s memory isn\'t running in this session' })
  })

  test('the bridge searches the session\'s folder as omp\'s @ list does', async () => {
    await Bun.write(`${omp.cwd}/m/docs/guide.md`, '# guide\n')
    await Bun.write(`${omp.cwd}/m/with space.txt`, 'x\n')
    await Bun.write(`${omp.cwd}/m/node_modules/dep.js`, 'x\n')
    await Bun.write(`${omp.cwd}/m/.gitignore`, 'node_modules\n')
    const find = async (query: string) => ((await omp.bridge('files.find', { query })) as { matches: { path: string, dir: boolean }[] }).matches
    // `m/` lists inside it, paths still from the session's folder; ignored folders are left out.
    expect(await find('m/')).toEqual(expect.arrayContaining([{ path: 'm/docs', dir: true }, { path: 'm/with space.txt', dir: false }]))
    expect((await find('m/')).some(h => h.path.includes('node_modules'))).toBe(false)
    expect((await find('guide'))[0]).toEqual({ path: 'm/docs/guide.md', dir: false })
    expect(await find('zzzz-nothing')).toEqual([])
    // The git tests after this one read the folder's changes.
    await Bun.$`rm -rf m`.cwd(omp.cwd)
  }, 60_000)

  test('the bridge gives the session its project\'s folders and words (plans/W56-projects.md §3.3–3.6)', async () => {
    const lib = tempDir('ompi-contract-lib-')
    const gone = `${lib}-gone`
    await Bun.write(`${lib}/strings.ts`, 'export const shout = 1\n')
    await Bun.write(`${lib}/shared/lib.ts`, 'export const lib = 1\n')
    await Bun.write(`${omp.cwd}/shared/app.ts`, 'export const app = 1\n')
    const set = (libTags: string[], more: { path: string, tags: string[] }[] = [], drop: string[] = []) =>
      omp.bridge('project.set', { name: 'Drive hub', folders: [{ path: omp.cwd, tags: ['main'] }, ...(libTags.length ? [{ path: lib, tags: libTags }] : []), ...more], drop })
    const prompt = async () => [(await data({ type: 'get_state' })).systemPrompt].flat().join('\n')
    const projectEntries = async () => ((await data({ type: 'get_entries' })).entries as { type: string, customType?: string, content?: string, details?: unknown }[]).filter(e => e.customType === 'ompi-project')
    try {
      // Added: omp's prompt lists it; one that can't be found is left out and said in a row.
      expect(await set(['utils library'], [{ path: gone, tags: [] }])).toMatchObject({ ok: true, added: [lib], removed: [], missing: [gone] })
      expect(await prompt()).toContain(`- ${lib}`)
      expect(await prompt()).not.toContain(gone)
      expect((await projectEntries()).at(-1)?.details).toEqual({ added: [], removed: [], missing: [gone] })
      // `@` finds a file in the added folder by its whole path.
      const found = ((await omp.bridge('files.find', { query: 'strings' })) as { matches: { path: string, dir: boolean }[] }).matches
      expect(found).toContainEqual({ path: join(lib, 'strings.ts'), dir: false })
      const find = async (query: string) => ((await omp.bridge('files.find', { query })) as { matches: { path: string }[] }).matches.map(m => m.path)
      expect(await find('shared/')).toEqual(expect.arrayContaining(['shared/app.ts', join(lib, 'shared/lib.ts')]))
      expect(await find(`${basename(lib)}/str`)).toContain(join(lib, 'strings.ts'))
      expect(await find('')).toContain(lib)
      // New words reach omp as a message with the project's words.
      expect(await set(['utils library', 'published package'])).toMatchObject({ ok: true, added: [], removed: [] })
      const told = (await projectEntries()).at(-1)
      expect(told?.content).toContain('# Project: Drive hub')
      expect(told?.content).toContain(`- ${omp.cwd} (the working folder): main`)
      expect(told?.content).toContain(`- ${lib}: utils library, published package`)
      // The Git view can show the added folder's repository, then the session's own again.
      await Bun.$`git init -q`.cwd(lib).quiet()
      expect(await omp.bridge('git.folder', { path: lib })).toMatchObject({ ok: true, path: lib })
      expect(GitStatus.parse(await omp.bridge('git.status'))).toMatchObject({ repo: true, root: lib })
      expect(await omp.bridge('git.folder', { path: null })).toMatchObject({ ok: true, path: null })
      // Taken out of the project: the session loses it, and says so in a row.
      expect(await set([], [], [lib])).toMatchObject({ ok: true, added: [], removed: [lib] })
      expect(await prompt()).not.toContain(lib)
      expect(await find('shared/')).not.toContain(join(lib, 'shared/lib.ts'))
      expect((await projectEntries()).at(-1)?.details).toEqual({ added: [], removed: [lib], missing: [] })
    }
    finally {
      await omp.bridge('git.folder', { path: null })
      rmSync(lib, { recursive: true, force: true })
      rmSync(join(omp.cwd, 'shared'), { recursive: true, force: true })
    }
  }, 60_000)

  test('the bridge reads the repository with omp\'s git engine', async () => {
    // The session's folder isn't a repository yet; then it becomes one with one change of each kind.
    expect(await omp.bridge('git.status')).toMatchObject({ ok: true, repo: false })
    const git = (...args: string[]) => Bun.$`git -c user.name=t -c user.email=t@t -c init.defaultBranch=main -c commit.gpgsign=false ${args}`.cwd(omp.cwd).quiet()
    await git('init')
    // omp commits as the machine's git user, which CI has none of; Windows' git rewrites line ends.
    await git('config', 'user.name', 't')
    await git('config', 'user.email', 't@t')
    await git('config', 'core.autocrlf', 'false')
    await Bun.write(`${omp.cwd}/a.txt`, 'one\ntwo\n')
    await Bun.write(`${omp.cwd}/b.txt`, 'keep\n')
    await git('add', '.')
    await git('commit', '-m', 'base')
    await Bun.write(`${omp.cwd}/a.txt`, 'ONE\ntwo\n')
    await git('mv', 'b.txt', 'c.txt')
    await Bun.write(`${omp.cwd}/new.txt`, 'fresh\n')
    const status = GitStatus.parse(await omp.bridge('git.status'))
    expect(status).toMatchObject({ repo: true, branch: 'main', detached: false, operation: null })
    if (!status.repo) throw new Error('not a repository')
    expect(status.staged).toEqual([expect.objectContaining({ kind: 'renamed', path: 'c.txt', origPath: 'b.txt' })])
    expect(status.unstaged.map(f => [f.kind, f.path, f.additions, f.deletions])).toEqual([['modified', 'a.txt', 1, 1], ['untracked', 'new.txt', undefined, undefined]])
    expect(GitDiff.parse(await omp.bridge('git.diff', { path: 'a.txt', kind: 'modified' }))).toMatchObject({ kind: 'text', diff: expect.stringContaining('@@ -1,2 +1,2 @@\n-one\n+ONE\n two') })
    expect(GitDiff.parse(await omp.bridge('git.diff', { path: 'new.txt', kind: 'untracked' }))).toEqual({ kind: 'text', diff: '@@ -0,0 +1,1 @@\n+fresh\n' })
  }, 60_000)

  test('the bridge stages, throws away and commits with omp\'s git engine', async () => {
    // Goes on in the repository the test above made: a.txt changed, b.txt renamed and staged,
    // new.txt untracked.
    const git = (...args: string[]) => Bun.$`git -c user.name=t -c user.email=t@t -c commit.gpgsign=false ${args}`.cwd(omp.cwd).quiet()
    const status = async () => {
      const s = GitStatus.parse(await omp.bridge('git.status'))
      if (!s.repo) throw new Error('not a repository')
      return { last: s.last?.subject, staged: s.staged.map(f => f.path), unstaged: s.unstaged.map(f => f.path) }
    }
    // What is staged gets committed, and nothing else.
    expect(await omp.bridge('git.commit', { message: 'rename b' })).toMatchObject({ ok: true, sha: expect.any(String) })
    expect(await status()).toEqual({ last: 'rename b', staged: [], unstaged: ['a.txt', 'new.txt'] })
    // One hunk of two staged, unstaged and thrown away.
    const ten = Array.from({ length: 10 }, (_, i) => `${i + 1}`)
    await Bun.write(`${omp.cwd}/long.txt`, `${ten.join('\n')}\n`)
    await git('add', 'long.txt')
    await git('commit', '-m', 'long')
    await Bun.write(`${omp.cwd}/long.txt`, `${['1x', ...ten.slice(1, 9), '10x'].join('\n')}\n`)
    const diff = GitDiff.parse(await omp.bridge('git.diff', { path: 'long.txt', kind: 'modified' }))
    if (diff.kind !== 'text') throw new Error(diff.kind)
    const [first, second] = [hunkPatch(diff.diff, 0)!, hunkPatch(diff.diff, 1)!]
    expect(await omp.bridge('git.apply', { patch: second, cached: true })).toMatchObject({ ok: true })
    expect(await git('diff', '--cached', '--', 'long.txt').text()).toContain('+10x')
    expect(await git('diff', '--cached', '--', 'long.txt').text()).not.toContain('+1x')
    expect(await omp.bridge('git.apply', { patch: second, cached: true, reverse: true })).toMatchObject({ ok: true })
    expect(await git('diff', '--cached', '--name-only').text()).toBe('')
    expect(await omp.bridge('git.apply', { patch: first, reverse: true })).toMatchObject({ ok: true })
    expect(await Bun.file(`${omp.cwd}/long.txt`).text()).toBe(`${[...ten.slice(0, 9), '10x'].join('\n')}\n`)
    // Whole files: an untracked one thrown away is deleted; staging, then amending with it.
    expect(await omp.bridge('git.discard', { paths: ['new.txt'] })).toMatchObject({ ok: true })
    expect(await Bun.file(`${omp.cwd}/new.txt`).exists()).toBe(false)
    expect(await omp.bridge('git.stage', { paths: [] })).toMatchObject({ ok: false, error: 'paths must name at least one file' })
    expect(await omp.bridge('git.stage', { paths: ['a.txt'] })).toMatchObject({ ok: true })
    expect(await omp.bridge('git.commit', { message: 'long, and a', amend: true })).toMatchObject({ ok: true })
    expect(await status()).toEqual({ last: 'long, and a', staged: [], unstaged: ['long.txt'] })
    // Nothing staged: everything is committed.
    expect(await omp.bridge('git.commit', { message: 'the rest' })).toMatchObject({ ok: true })
    expect(await status()).toEqual({ last: 'the rest', staged: [], unstaged: [] })
    expect(await omp.bridge('git.commit', { message: 'again' })).toMatchObject({ ok: false, error: 'nothing to commit' })
  }, 60_000)

  test('the bridge runs git in the repository, never asking, with git\'s own words (W33)', async () => {
    // Goes on in the repository the tests above made: everything committed, on main.
    const branch = RunResult.parse(await omp.bridge('git.run', { args: ['branch', '--show-current'] }))
    expect(branch).toMatchObject({ code: 0, out: 'main\n', cut: false })
    // A push with nowhere to go fails at once, in English, instead of asking for anything.
    const push = RunResult.parse(await omp.bridge('git.run', { args: ['push', 'https://127.0.0.1:9/none.git', 'main'] }))
    expect(push.code).not.toBe(0)
    expect(push.err).toMatch(/fatal|unable|Failed/i)
    expect(await omp.bridge('git.run', { args: [1] })).toMatchObject({ ok: false, error: 'args must be a list of strings' })
  }, 60_000)

  test('the bridge lists a repository\'s worktrees and removes one, keeping its branch', async () => {
    const wt = tempDir('ompi-contract-wt-')
    rmSync(wt, { recursive: true })
    const git = (...args: string[]) => Bun.$`git ${args}`.cwd(omp.cwd).quiet()
    try {
      await git('worktree', 'add', '-q', '-b', 'side', wt)
      await Bun.write(`${wt}/side.txt`, 'new\n')
      const list = async () => Worktrees.parse(await omp.bridge('git.worktrees')).worktrees
      expect((await list()).map(w => ({ ...w, path: realpathSync.native(w.path) }))).toEqual([
        { path: omp.cwd, branch: 'main', head: expect.any(String), main: true, changed: 0 },
        { path: wt, branch: 'side', head: expect.any(String), main: false, changed: 1 },
      ])
      expect(await omp.bridge('git.worktreeRemove', { path: omp.cwd })).toMatchObject({ ok: false, error: 'the main checkout can\'t be removed' })
      expect(await omp.bridge('git.worktreeRemove', { path: wt })).toMatchObject({ ok: false, error: 'it has uncommitted changes' })
      expect(await omp.bridge('git.worktreeRemove', { path: wt, force: true })).toMatchObject({ ok: true })
      expect((await list()).map(w => realpathSync.native(w.path))).toEqual([omp.cwd])
      expect((await git('branch', '--list', 'side').text()).trim()).toBe('side')
    }
    finally {
      rmSync(wt, { recursive: true, force: true })
    }
  }, 60_000)

  test('sidebar and usage sources answer with the shapes ompi parses', async () => {
    const stats = SessionStats.parse(await data({ type: 'get_session_stats' }))
    expect(stats.tokens).toMatchObject({ input: expect.any(Number), output: expect.any(Number) })
    expect(await data({ type: 'get_tree' })).toMatchObject({ tree: expect.any(Array) })
    expect(await omp.bridge('browser.tabs')).toMatchObject({ ok: true, tabs: expect.any(Array) })
    // omp's /reload keep without its line in the conversation (plans/W21 §3.3).
    expect(await omp.bridge('plugins.reload')).toMatchObject({ ok: true })
    const history = StatsReport.parse(JSON.parse(await Bun.$`${process.env.OMPI_OMP ?? 'omp'} stats --json < /dev/null`.quiet().text()))
    expect(history.overall.totalRequests).toBeNumber()
    const usage = UsageReport.parse(JSON.parse(await Bun.$`${process.env.OMPI_OMP ?? 'omp'} usage --json < /dev/null`.text()))
    expect(usage.reports).toBeArray()
  }, 60_000)

  test('the bridge\'s plan mode round-trips', async () => {
    expect(await omp.bridge('plan.enter')).toMatchObject({ ok: true, plan: { enabled: true } })
    expect(await omp.bridge('plan.exit')).toMatchObject({ ok: true, plan: { enabled: false } })
  })

  test('the composer\'s bridge ops answer with the shapes ompi parses (plans/W42)', async () => {
    expect(await omp.bridge('history.search', { query: 'x' })).toMatchObject({ ok: true, prompts: expect.any(Array) })
    const kw = await omp.bridge('keywords') as { ok: boolean, keywords: { word: string, description: string }[] }
    expect(kw.keywords.map(k => k.word)).toContain('ultrathink')
    expect(await omp.bridge('paste.save', { text: 'pasted' })).toMatchObject({ ok: true, url: expect.stringMatching(/^local:\/\/paste-\d+\.md$/) })
    expect(await omp.bridge('mentions.extra')).toMatchObject({ ok: true, resources: expect.any(Array), secrets: expect.any(Array), ssh: expect.any(Array) })
    // A message an hour away is kept, then cancelled before it goes.
    const added = await omp.bridge('schedule.add', { text: 'later', dueAt: Date.now() + 3_600_000 }) as { ok: boolean, id: number, dueAt: number }
    expect(added).toMatchObject({ ok: true, id: expect.any(Number), dueAt: expect.any(Number) })
    expect(await omp.bridge('schedule.cancel', { id: added.id })).toMatchObject({ ok: true })
  })

  test('a goal over RPC, its budget through the bridge, and the modes ops (plans/W43)', async () => {
    const Answer = z.object({ goal: Goal.nullable() })
    const goal = async (op: string, args: object = {}) => Answer.parse(await data({ type: 'goal', op, ...args })).goal
    expect(await goal('create', { objective: 'Say hello.' })).toMatchObject({ objective: 'Say hello.', status: 'active' })
    expect(await goal('pause')).toMatchObject({ status: 'paused' })
    expect(await omp.bridge('goal.budget', { budget: 12345 })).toMatchObject({ ok: true })
    expect(await goal('get')).toMatchObject({ status: 'paused', tokenBudget: 12345 })
    expect(await goal('drop')).toBeNull()
    expect(await omp.bridge('models.cycle')).toMatchObject({ ok: true, tiers: expect.any(Array) })
    expect(await omp.bridge('modes')).toMatchObject({ ok: true })
    expect(await omp.bridge('loop.check', { command: 'exit 1' })).toMatchObject({ ok: true, code: 1 })
    expect(await omp.bridge('loop.check', { command: 'echo done' })).toMatchObject({ ok: true, code: 0, out: expect.stringMatching(/^done\r?\n$/) })
  })

  test('services, language servers and the usage reset through the agent\'s own tools (plans/W44)', async () => {
    expect(await omp.bridge('services')).toMatchObject({ ok: true, services: [] })
    // The contract's omp runs with `--no-lsp`: no servers, and no error for it.
    expect(await omp.bridge('lsp.status')).toMatchObject({ ok: true })
    expect(await omp.bridge('usage.resetAt')).toMatchObject({ ok: true })
    expect(await omp.bridge('service.log', { name: 'nothing-here' })).toMatchObject({ ok: false })
  })

  test('after /move the bridge works in the new folder, and the move\'s entry parses', async () => {
    const dir = tempDir('ompi-contract-move-')
    leftovers.push(dir)
    const git = (...args: string[]) => Bun.$`git -c user.name=t -c user.email=t@t -c init.defaultBranch=other -c commit.gpgsign=false ${args}`.cwd(dir).quiet()
    await git('init')
    await git('commit', '--allow-empty', '-m', 'base')
    // omp moves a session with no message yet without a word: it reads as if it started there.
    await data({ type: 'bash', command: 'true', excludeFromContext: true })
    const from = omp.frames.length
    await data({ type: 'prompt', message: `/move ${dir}` })
    await omp.waitFor(f => f.type === 'command_output' && omp.frames.indexOf(f) >= from)
    // omp files the moved session under the folder in its own store, outside `--session-dir`.
    const moved = SessionState.parse(await data({ type: 'get_state' })).sessionFile
    if (moved && basename(dirname(moved)).endsWith(basename(dir))) leftovers.push(dirname(moved))
    expect(await omp.bridge('git.status')).toMatchObject({ ok: true, repo: true, root: dir, branch: 'other' })
    const entries = parseEntries(EntriesPage.parse(await data({ type: 'get_entries' })).entries)
    // Not at the end: omp may write other entries after the move's own.
    expect(entries.findLast(e => e.type === 'custom_message' && e.customType === 'session-move')).toMatchObject({ details: { cwd: dir } })
  }, 60_000)

  test('every frame omp sent is one ompi can parse or deliberately ignores', () => {
    const routed = new Set(['response', 'agent_start', 'agent_end', 'message_update', 'session_settled', 'prompt_result', 'available_commands_update'])
    for (const f of omp.frames) {
      if (routed.has(String(f.type))) expect(parseFrame(f).type).toBe(String(f.type))
    }
  })
})
