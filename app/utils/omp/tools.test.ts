// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import { liveStatus, parseDiff, toolCallView } from './tools'
import type { ToolView } from './transcript'
import fixtures from '../../../test/fixtures/w44-tools.json'

const call = (name: string, args: Record<string, unknown>, extra: Partial<ToolView> = {}): ToolView => ({ id: 't1', name, args, status: 'done', ...extra })

describe('tool call views', () => {
  test('bash shows its command, write its content, others their raw arguments', () => {
    expect(toolCallView(call('bash', { command: 'ls' }))).toMatchObject({ icon: 'i-lucide-square-terminal', subject: 'ls', command: 'ls', rawArgs: undefined })
    expect(toolCallView(call('write', { path: 'a.ts', content: 'x' }))).toMatchObject({ subject: 'a.ts', content: 'x', command: undefined })
    expect(toolCallView(call('mcp_thing', { q: 1 }, { intent: 'Looking up' }))).toMatchObject({ icon: 'i-lucide-wrench', subject: 'Looking up', rawArgs: { q: 1 } })
  })

  test('edit diffs and text output come from the result', () => {
    const v = toolCallView(call('edit', { path: 'a.ts' }, { result: { content: [{ type: 'text', text: 'ok' }], details: { diff: ' 1|a\n-2|b\n+2|c' } } }))
    expect(v.output).toBe('ok')
    expect(v.diff?.map(l => l.kind)).toEqual(['ctx', 'del', 'add'])
    expect(parseDiff('')).toEqual([{ text: '', kind: 'ctx' }])
  })

  test('pictures in a result are kept apart from its text', () => {
    const v = toolCallView(call('read', { path: 'shot.png' }, { result: { content: [{ type: 'text', text: 'Read image' }, { type: 'image', data: 'iVBOR', mimeType: 'image/png' }] } }))
    expect(v.output).toBe('Read image')
    expect(v.images).toEqual([{ type: 'image', data: 'iVBOR', mimeType: 'image/png' }])
  })

  test('an eval cell that commits reads as the commit, from what omp logged', () => {
    const code = 'const d = await commit.draft()\nawait d.commit("fix(package): install peers", ["- why"])'
    // Logged as omp 19.4 does, inside the draft summaries around it.
    const text = 'Selected 9 change line(s).\nHEAD f79bfc28f3 on main\n[main 67ede9ab81] fix(package): install peers\n2 path(s): bun.lock, package.json\n\nRemaining:\nHEAD 67ede9ab81 on main'
    expect(toolCallView(call('eval', { code }, { status: 'running' }))).toMatchObject({ verb: 'Committing', subject: 'fix(package): install peers' })
    expect(toolCallView(call('eval', { code }, { result: { content: [{ type: 'text', text }] } }))).toMatchObject({
      verb: 'Committed',
      subject: 'fix(package): install peers',
      after: '· 2 files',
      icon: 'i-lucide-git-commit-horizontal',
      content: '67ede9a on main  fix(package): install peers\n  bun.lock\n  package.json',
      output: '',
      rawArgs: undefined,
      commits: [{ branch: 'main', sha: '67ede9ab81', subject: 'fix(package): install peers', paths: ['bun.lock', 'package.json'], amended: false }],
    })
    const two = `${text}\n[main 1234567890] docs: notes\namended 67ede9ab81 (parent f79bfc28f3)\n1 path(s): package.json`
    expect(toolCallView(call('eval', { code }, { result: { content: [{ type: 'text', text: two }] } }))).toMatchObject({ verb: 'Made', subject: '2 commits', after: '· 2 files' })
    expect(toolCallView(call('eval', { code }, { status: 'error', result: { content: [{ type: 'text', text: 'hook failed' }], isError: true } }))).toMatchObject({ verb: 'Couldn\'t commit', output: 'hook failed' })
    // Code that drafts but doesn't commit, or commits nothing after all, is code.
    expect(toolCallView(call('eval', { code: 'print(await commit.draft())' })).verb).toBe('Ran code')
    expect(toolCallView(call('eval', { code }, { result: { content: [{ type: 'text', text: 'nothing selected' }] } })).verb).toBe('Ran code')
  })

  test('rows read as a sentence with a running and a finished verb', () => {
    expect(toolCallView(call('read', { path: 'a.ts' }, { status: 'running' }))).toMatchObject({ verb: 'Reading', subject: 'a.ts' })
    expect(toolCallView(call('bash', { command: 'ls' }))).toMatchObject({ verb: 'Ran', subject: 'ls' })
    expect(toolCallView(call('browser', { url: 'http://localhost:3000' }))).toMatchObject({ verb: 'Opened', after: 'in the browser' })
    expect(toolCallView(call('mcp_thing', {}, { status: 'running' })).verb).toBe('Running mcp_thing')
    const edit = toolCallView(call('edit', { path: 'a.ts' }, { result: { content: [], details: { diff: ' 1|a\n-2|b\n+2|c\n+3|d' } } }))
    expect([edit.verb, edit.added, edit.removed]).toEqual(['Edited', 2, 1])
  })

  test('a call that came with what it is for says that; a read or a search names its target (W32.D2)', () => {
    const why = { intent: 'Drawing the panel\'s shadow apart from the panel' }
    expect(toolCallView(call('edit', { input: '[icon.svg#1]' }, why))).toMatchObject({ sentence: why.intent, subject: 'icon.svg' })
    expect(toolCallView(call('bash', { command: 'bun test' }, { intent: 'Running the tests', status: 'running' }))).toMatchObject({ sentence: 'Running the tests', command: 'bun test' })
    for (const name of ['read', 'grep', 'find', 'web_search']) expect(toolCallView(call(name, { path: 'a.ts', pattern: 'x', query: 'q' }, why)).sentence).toBeUndefined()
    expect(toolCallView(call('grep', { pattern: 'withGlobalTauri', path: 'src-tauri' })).subject).toBe('withGlobalTauri')
    // Rows with a sentence of their own keep it: a to-do change, an artifact, a call with no intent.
    expect(toolCallView(call('todo', { op: 'done', task: 'Read config' }, why)).sentence).toBeUndefined()
    expect(toolCallView(call('write', { path: 'local://artifacts/notes.md', content: '#' }, why)).sentence).toBeUndefined()
    expect(toolCallView(call('bash', { command: 'ls' }, { intent: '  ' })).sentence).toBeUndefined()
  })

  test('omp\'s github calls say what they did and name the request (W33 §3.4)', () => {
    const row = (args: Record<string, unknown>, extra: Partial<ToolView> = {}) => {
      const v = toolCallView(call('github', args, extra))
      return { text: `${v.verb} ${v.subject}${v.after ? ` ${v.after}` : ''}`, pull: v.pull, raw: v.rawArgs }
    }
    const opened = row({ op: 'pr_create', title: 'Fix the strip' }, { result: { content: [{ type: 'text', text: '# Pull Request\nhttps://github.com/a/b/pull/8\n' }] } })
    expect(opened.text).toBe('Opened pull request #8: Fix the strip')
    expect(opened.pull).toBe(8)
    expect(opened.raw).toBeUndefined()
    expect(row({ op: 'pr_checkout', pr: '12' }, { status: 'running' }).text).toBe('Checking out pull request #12 into a worktree')
    expect(row({ op: 'pr_checkout', pr: ['1', '2'] }).pull).toBeUndefined()
    expect(row({ op: 'run_watch' }, { result: { content: [], details: { conclusion: 'failure' } } }).text).toBe('Watched the CI run · failed')
    expect(row({ op: 'search_prs', query: 'menus' }).text).toBe('Searched GitHub pull requests for menus')
  })

  test('a todo row says what changed, naming one task and counting several', () => {
    const row = (args: Record<string, unknown>, status: ToolView['status'] = 'done') => {
      const v = toolCallView(call('todo', args, { status }))
      return `${v.verb} ${v.subject}`.trim()
    }
    expect(row({ op: 'done', task: 'run the tests' })).toBe('Finished run the tests')
    expect(row({ op: 'start', task: 'run the tests' }, 'running')).toBe('Starting run the tests')
    expect(row({ op: 'init', items: ['a', 'b', 'c'] })).toBe('Planned 3 tasks')
    expect(row({ op: 'init', list: [{ phase: 'P', items: ['a', 'b'] }, { phase: 'Q', items: ['c'] }] })).toBe('Planned 3 tasks')
    expect(row({ op: 'drop', task: ['a', 'b'] })).toBe('Dropped 2 tasks')
    expect(row({ op: 'done', phase: 'Verify' })).toBe('Finished Verify')
    expect(row({ op: 'view' })).toBe('Read the to-do list')
  })

  test('an edit patch names its file in a [path#hash] header', () => {
    expect(toolCallView(call('edit', { input: '[notes.md#B07E]\nPUT 2.:\n+gamma' })).subject).toBe('notes.md')
    expect(toolCallView(call('edit', { input: '[a.ts#1]\nX\n[b.ts#2]\nY\n[c.ts#3]\nZ' })).subject).toBe('a.ts and 2 more')
    expect(toolCallView(call('edit', { input: 'no header' }, { result: { content: [], details: { path: '/w/x.ts' } } })).subject).toBe('/w/x.ts')
  })

  test('a change to an artifact names it by its title and opens it; a failed one keeps its path (W19 §3.1)', () => {
    const row = (v: ReturnType<typeof toolCallView>) => [v.verb, v.subject, v.artifact, v.icon].join(' | ')
    expect(row(toolCallView(call('write', { path: 'local://artifacts/sales-2026.csv', content: 'a,b' })))).toBe('Wrote | Sales 2026 | sales-2026.csv | i-lucide-table')
    expect(row(toolCallView(call('edit', { input: '[local://artifacts/trip-plan.md#B07E]\nPUT 2.:\n+x' }, { status: 'running' })))).toBe('Editing | Trip plan | trip-plan.md | i-lucide-file-text')
    const failed = toolCallView(call('write', { path: 'local://artifacts/sales.csv', content: '' }, { status: 'error' }))
    expect([failed.subject, failed.artifact]).toEqual(['local://artifacts/sales.csv', undefined])
    expect(toolCallView(call('write', { path: 'src/sales.csv', content: '' })).artifact).toBeUndefined()
  })

  test('the comments tool reads as what omp did on which document (W14 §3.3)', () => {
    const row = (args: Record<string, unknown>, status: ToolView['status'] = 'done') => {
      const v = toolCallView(call('artifact_comments', args, { status }))
      return [v.verb, v.subject, v.content].filter(Boolean).join(' | ')
    }
    expect(row({ op: 'list', artifact: 'local://artifacts/trip-plan.md' })).toBe('Read the comments on | Trip plan')
    expect(row({ op: 'reply', artifact: 'local://artifacts/trip-plan.md', id: 'a', text: 'Changed to Sintra.' })).toBe('Replied to a comment on | Trip plan | Changed to Sintra.')
    expect(row({ op: 'add', artifact: 'trip-plan.md', quote: 'Porto', text: 'Why Porto?' }, 'running')).toBe('Commenting on | Trip plan | Why Porto?')
  })

  test('memory tools read as what was recalled, kept or changed', () => {
    const done = (name: string, args: Record<string, unknown>, text = '', details?: Record<string, unknown>) => {
      const v = toolCallView(call(name, args, { result: { content: [{ type: 'text', text }], details } }))
      return [v.verb, v.subject, v.after].filter(Boolean).join(' ')
    }
    expect(done('recall', { query: 'deploy days' }, 'Found 3 relevant memories (as of 2026-12-07 22:00 UTC):\n\n- a')).toBe('Recalled 3 memories about deploy days')
    expect(done('recall', { query: 'deploy days' }, 'Found 1 relevant memory (as of …):\n\n- a')).toBe('Recalled 1 memory about deploy days')
    expect(done('recall', { query: 'x' }, 'No relevant memories found.')).toBe('Found no memories about x')
    expect(toolCallView(call('recall', { query: 'x' }, { status: 'running' })).verb).toBe('Recalling memories about')
    const retain = toolCallView(call('retain', { items: [{ content: 'Ships on Fridays' }, { content: 'Uses bun' }, { content: 'No tabs' }] }))
    expect([retain.verb, retain.subject, retain.after, retain.content, retain.rawArgs]).toEqual(['Remembered', 'Ships on Fridays', '+2 more', '- Ships on Fridays\n- Uses bun\n- No tabs', undefined])
    expect(done('memory_edit', { op: 'update', id: 'm1', content: 'Ships on Thursdays' }, '', { status: 'updated' })).toBe('Changed a memory to Ships on Thursdays')
    expect(done('memory_edit', { op: 'forget', id: 'm1' }, '', { status: 'not_found' })).toBe('Forgot a memory · not found')
    expect(done('reflect', { query: 'how we deploy' })).toBe('Thought back over how we deploy')
    expect(done('learn', { memory: 'Run bun test before pushing' })).toBe('Learned Run bun test before pushing')
  })
})

test('a write to another agent reads as a message', () => {
  const v = toolCallView({ id: 'w', name: 'write', args: { path: 'agent://Beta?progress', content: 'apple' }, status: 'done' })
  expect([v.verb, v.subject, v.content]).toEqual(['Sent a message to', 'Beta', 'apple'])
  expect(toolCallView({ id: 'x', name: 'wait', args: {}, status: 'running' }).verb).toBe('Waiting')
})

test('a wait row shows the jobs it waits on running, and names one or two once done', () => {
  const job = (id: string, status: string, extra: Record<string, unknown> = {}) => ({ id, type: 'bash', status, label: `${id} cmd`, durationMs: 42_000, ...extra })
  const wait = (status: ToolView['status'], jobs: unknown[]) => toolCallView({ id: 'w', name: 'wait', args: { op: 'wait' }, status, result: { content: [], details: { op: 'wait', jobs } } })
  const line = (v: ReturnType<typeof toolCallView>) => [v.verb, v.subject, v.after].filter(Boolean).join(' ')
  // Waiting on commands is the commands working; on agents, waiting on them.
  expect(line(wait('running', [job('a', 'running'), job('b', 'completed'), job('c', 'running')]))).toBe('Running a cmd and c cmd · 1 done')
  expect(line(wait('running', [job('a', 'running'), job('b', 'running'), job('c', 'running')]))).toBe('Running 3 jobs')
  expect(line(wait('running', [job('A', 'running', { type: 'task', label: 'Alpha' }), job('B', 'completed', { type: 'task' })]))).toBe('Waiting on Alpha · 1 done')
  expect(line(wait('running', ['A', 'B', 'C'].map(id => job(id, 'running', { type: 'task' }))))).toBe('Waiting on 3 of 3 agents')
  expect(line(wait('done', [job('a', 'completed', { intent: 'Build the site' }), job('b', 'failed')]))).toBe('Waited for Build the site and b cmd')
  // omp's wait can return when the first job ends, or before any does.
  expect(line(wait('done', [job('a', 'completed'), job('b', 'running')]))).toBe('Waited for a cmd · 1 still running')
  expect(line(wait('done', [job('a', 'running'), job('b', 'running')]))).toBe('Waited for a cmd and b cmd · still running')
  expect(line(wait('done', [job('A', 'completed', { type: 'task' }), job('B', 'completed', { type: 'task' }), job('C', 'completed', { type: 'task' })]))).toBe('Waited for 3 agents')
  const v = wait('running', [job('a', 'running')])
  expect(v.jobs).toEqual([{ id: 'a', status: 'running', title: 'a cmd', durationMs: 42_000, agent: false }])
  expect(v.rawArgs).toBeUndefined()
  // A saved wait with no report yet names the jobs its agent started (transcript's `markWaits`).
  expect(line(toolCallView({ id: 'w', name: 'wait', args: {}, status: 'running', waitsOn: ['sleep 150'] }))).toBe('Running sleep 150')
  // A call that went to the background started its command, which goes on as a job.
  expect(line(toolCallView({ id: 'b', name: 'bash', args: { command: 'sleep 150' }, status: 'done', result: { content: [], details: { async: { state: 'running', jobId: 'j1', type: 'bash' } } } }))).toBe('Started sleep 150 in the background')
})

test('the live status names the newest running tool, else what the turn is writing', () => {
  const tool = (id: string, name: string, args: Record<string, unknown>, status: ToolView['status']) => ({ kind: 'tool' as const, call: { id, name, args, status } })
  expect(liveStatus([])).toBe('Thinking')
  expect(liveStatus([{ kind: 'thinking', text: 'hm' }])).toBe('Thinking')
  expect(liveStatus([{ kind: 'thinking', text: 'hm' }, { kind: 'text', text: 'So' }])).toBe('Writing')
  // A finished tool and the model deciding what next: thinking again.
  expect(liveStatus([tool('a', 'read', { path: 'a.ts' }, 'done')])).toBe('Thinking')
  expect(liveStatus([tool('a', 'read', { path: 'a.ts' }, 'running'), tool('b', 'bash', { command: 'bun test\nbun lint' }, 'running'), tool('c', 'grep', { pattern: 'x' }, 'done')])).toBe('Running bun test')
  expect(liveStatus([tool('a', 'browser', { url: 'https://x.dev' }, 'running')])).toBe('Opening https://x.dev in the browser')
  expect(liveStatus([tool('a', 'bash', { command: 'x'.repeat(200) }, 'running')])).toHaveLength(80)
})

describe('what omp did, in words (W44)', () => {
  const recorded = fixtures as Record<string, { isError: boolean, result: { content: { type: 'text', text: string }[], details: Record<string, unknown> } }>
  const from = (key: string, name: string, args: Record<string, unknown>, extra: Partial<ToolView> = {}) => {
    const r = recorded[key]!
    return toolCallView(call(name, args, { status: r.isError ? 'error' : 'done', result: { ...r.result, isError: r.isError }, ...extra }))
  }
  const row = (v: ReturnType<typeof toolCallView>) => [v.verb, v.subject, v.after].filter(Boolean).join(' ')

  test('a failed command says its exit code; a long one how long it took and when it timed out', () => {
    expect(from('bash', 'bash', { command: 'seq 6000; exit 2' }).marks).toEqual([{ text: 'exit 2', tone: 'error' }])
    const slow = toolCallView(call('bash', { command: 'sleep 40' }, { result: { content: [], details: { timedOut: true, timeoutSeconds: 30, wallTimeMs: 30_412 } } }))
    expect(slow.marks).toEqual([{ text: 'timed out after 30 s', tone: 'warning' }, { text: '30 s' }])
    expect(toolCallView(call('bash', { command: 'make' }, { result: { content: [], details: { wallTimeMs: 2440 } } })).marks).toEqual([{ text: '2.4 s' }])
  })

  test('a command lists the files it changed and points to the whole output when it was cut', () => {
    const v = toolCallView(call('bash', { command: 'sed -i s/a/b/ x.ts' }, { result: { content: [{ type: 'text', text: 'line\n…\n[raw output: local://12.log]' }], details: { changes: [{ path: '/w/x.ts', diff: '-1|a\n+1|b' }, { nope: 1 }] } } }))
    expect(v.changes).toEqual([{ path: '/w/x.ts', diff: [{ text: '-1|a', kind: 'del' }, { text: '+1|b', kind: 'add' }] }])
    expect([v.log, v.output]).toEqual(['local://12.log', 'line\n…'])
  })

  test('a named service says whether it is ready, with its pid', () => {
    const v = from('service', 'bash', { command: 'python3 -m http.server 8765', name: 'srv' })
    expect([row(v), v.title]).toEqual(['Started srv · ready', 'pid 63200'])
    const late = toolCallView(call('bash', { command: 'x' }, { result: { content: [], details: { service: { name: 'web', ready: false, timedOut: true } } } }))
    expect(row(late)).toBe('Started web · not ready')
  })

  test('a code cell reads as its language, opens to its code highlighted and its output', () => {
    const v = from('eval', 'eval', { code: 'ignored' })
    expect([v.verb, v.subject, v.rawArgs]).toEqual(['Ran Python', '', undefined])
    expect(v.code).toEqual({ text: 'print(1+1)\nimport json\nprint(json.dumps({"a": 1}))', lang: 'python' })
    expect(v.output).toBe('2\n{"a": 1}')
    expect(from('eval', 'eval', {}, { intent: 'Checking the sum' }).sentence).toBe('Checking the sum')
  })

  test('a cell\'s views stand in for the text they printed; a failed cell says its exit code', () => {
    const cells = [{ language: 'js', title: 'rows', output: 'a,b\n1,2\nrest', exitCode: 1, views: [{ text: 'a,b\n1,2', view: { table: { columns: ['a', 'b'], rows: [[1, 2]] } } }, { text: '', view: { json: { value: { x: 1 } } } }] }]
    const v = toolCallView(call('eval', {}, { status: 'error', result: { content: [], details: { cells } } }))
    expect([v.verb, v.subject]).toEqual(['Ran JavaScript', 'rows'])
    expect(v.views).toEqual([{ kind: 'table', columns: ['a', 'b'], rows: [['1', '2']] }, { kind: 'json', text: '{\n  "x": 1\n}' }])
    expect(v.output).toBe('rest')
    expect(v.marks).toEqual([{ text: 'exit 1', tone: 'error' }])
  })

  test('a web search opens to its answer and its sources, naming the engine', () => {
    const v = from('web_search', 'web_search', { query: 'Tauri updater signing' })
    expect(v.answer).toMatch(/^## Tauri Updater Signing Overview/)
    expect(v.output).toBe('')
    expect(v.provider).toBe('anthropic')
    expect(v.sources?.[0]).toEqual({ title: 'Updater', url: 'https://v2.tauri.app/plugin/updater/', host: 'v2.tauri.app', date: '17 days ago' })
    expect(v.sources?.[3]?.date).toBeUndefined()
  })

  test('language server calls name what they asked', () => {
    const lsp = (args: Record<string, unknown>) => row(toolCallView(call('lsp', args)))
    expect(lsp({ action: 'references', symbol: 'parseFrame', file: 'a.ts' })).toBe('Found references to parseFrame')
    expect(lsp({ action: 'rename', symbol: 'x', new_name: 'y' })).toBe('Renamed x to y')
    expect(lsp({ action: 'diagnostics', file: 'src/a.ts' })).toBe('Checked problems in src/a.ts')
    expect(lsp({ action: 'definition', symbol: 'x' })).toBe('Looked up the definition of x')
    expect(lsp({ action: 'status' })).toBe('Checked the language servers')
  })

  test('an edit that left problems counts them and lists each once', () => {
    const details = { diff: '+1|x', diagnostics: { messages: ['a.ts:1:1 [error] bad', 'a.ts:2:1 [warning] meh'] }, meta: { diagnostics: { messages: ['a.ts:1:1 [error] bad'] } } }
    const v = toolCallView(call('edit', { path: 'a.ts' }, { result: { content: [], details } }))
    expect(v.marks).toEqual([{ text: '1 error', tone: 'error' }, { text: '1 warning', tone: 'warning' }])
    expect(v.problems).toEqual(['a.ts:1:1 [error] bad', 'a.ts:2:1 [warning] meh'])
  })

  test('structural edits say what they proposed or replaced, and how the model resolved it', () => {
    const ast = (details: Record<string, unknown>) => toolCallView(call('ast_edit', { pattern: 'x' }, { result: { content: [], details } }))
    const proposed = ast({ totalReplacements: 12, filesTouched: 4, applied: false, fileReplacements: [{ path: 'a.ts', count: 9 }, { path: 'b.ts', count: 3 }] })
    expect([row(proposed), proposed.content, proposed.rawArgs]).toEqual(['Proposed 12 replacements in 4 files', 'a.ts  9\nb.ts  3', undefined])
    expect(row(ast({ totalReplacements: 1, filesTouched: 1, applied: true }))).toBe('Replaced 1 replacement in 1 file')
    expect(row(toolCallView(call('resolve', { reason: 'ok' }, { result: { content: [], details: { action: 'apply' } } })))).toBe('Applied the proposal')
    expect(row(toolCallView(call('reject', {}, { result: { content: [], details: { action: 'discard', reason: 'too broad' } } })))).toBe('Discarded the proposal: too broad')
    expect(row(toolCallView(call('ast_grep', {}, { result: { content: [], details: { matchCount: 8, fileCount: 3, limitReached: true } } })))).toBe('Found 8 matches in 3 files · limit reached')
  })

  test('debugger calls in words; a stopped program is paused with its stack', () => {
    const dbg = (args: Record<string, unknown>, text = '', details?: Record<string, unknown>) => toolCallView(call('debug', args, { result: { content: [{ type: 'text', text }], details } }))
    expect(row(dbg({ action: 'launch', program: 'app.ts' }))).toBe('Started debugging app.ts')
    expect(row(dbg({ action: 'set_breakpoint', file: 'parser.ts', line: 40 }))).toBe('Set a breakpoint at parser.ts:40')
    expect(row(dbg({ action: 'terminate' }))).toBe('Ended the debug session')
    expect(row(dbg({ action: 'evaluate', expression: 'a + 1' }))).toBe('Evaluated a + 1')
    const stopped = dbg({ action: 'continue' }, 'Continue stopped at parser.ts:41.', { state: 'stopped', stackFrames: [{ name: 'parse', source: { path: 'parser.ts' }, line: 41 }], variables: [{ name: 'n', value: 3 }] })
    expect([row(stopped), stopped.paused, stopped.content]).toEqual(['Stopped at parser.ts:41', true, 'Stack\nparse  parser.ts:41\n\nVariables\nn = 3'])
    expect(dbg({ action: 'terminate' }, '', { state: 'terminated' }).paused).toBe(false)
  })

  test('the rest of omp\'s tools have a verb and an icon', () => {
    const r = (name: string, args: Record<string, unknown>, details?: Record<string, unknown>) => toolCallView(call(name, args, details ? { result: { content: [], details } } : {}))
    expect(row(r('gitlab', { op: 'mr_create', title: 'Fix it' }))).toBe('Opened a merge request Fix it')
    expect(row(r('gitlab', { op: 'issue_view', issue: 7 }))).toBe('Read issue #7')
    expect(row(r('gitlab', { op: 'search_issues', query: 'crash' }))).toBe('Searched GitLab issues for crash')
    expect(row(r('checkpoint', { goal: 'Find the leak' }))).toBe('Set a checkpoint: Find the leak')
    const rewind = r('rewind', {}, { report: 'It was the cache.' })
    expect([row(rewind), rewind.content, rewind.icon]).toEqual(['Rewound to the checkpoint', 'It was the cache.', 'i-lucide-undo-2'])
    expect(row(r('tts', { text: 'Done' }))).toBe('Spoke Done')
    const img = r('generate_image', { prompt: 'a cat' }, { images: [{ data: 'iVBOR', mimeType: 'image/png' }] })
    expect([row(img), img.images]).toEqual(['Made an image of a cat', [{ type: 'image', data: 'iVBOR', mimeType: 'image/png' }]])
  })
})
