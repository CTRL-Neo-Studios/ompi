// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import { artifactOfListing, artifactOfStep, artifactOfUrl, artifactPath, artifactTargets, blockedHost, changedArtifacts, droppedLines, firstCalls, kindOf, pageMessage, pointPrompt, replyArtifacts, sourceBlock, titleOf, wrapsByDefault } from './artifacts'
import type { Item, ToolView } from './transcript'

const view = (name: string, args: object, status: ToolView['status'] = 'done', isError = false): ToolView =>
  ({ id: 'c', name, args: args as Record<string, unknown>, status, result: { content: [], isError } })

describe('artifact names', () => {
  test('nested paths stay relative and every component is safe', () => {
    expect(artifactOfUrl('local://artifacts/pomodoro-timer.html')).toBe('pomodoro-timer.html')
    expect(artifactOfUrl('local://artifacts/sub/x.html')).toBe('sub/x.html')
    for (const url of ['local://PLAN.md', 'local://artifacts/', 'local://artifacts/sub/../x.html', 'local://artifacts/.hidden', 'artifacts/x.html', '/w/local/artifacts/x.html', 'local://artifacts/..', 'local://artifacts/sub//x', 'local://artifacts/a/.hidden/x', 'local://artifacts/C:/x', 'local://artifacts/sub\\x'])
      expect(artifactOfUrl(url)).toBeUndefined()
    expect(artifactOfListing('local/artifacts/chart.html')).toBe('chart.html')
    expect(artifactOfListing('local/PLAN.md')).toBeUndefined()
    expect(artifactOfListing('local/artifacts/sub/x.html')).toBe('sub/x.html')
    expect(artifactTargets(view('edit', { input: '@@:open local://artifacts/June/notes.md\n@@:open local://artifacts/May/notes.md' }))).toEqual(['June/notes.md', 'May/notes.md'])
    expect(titleOf('a.b/June/notes.md')).toBe('Notes')
    expect(artifactPath('C:\\a\\s\\x.jsonl', 'June/notes.md')).toBe('C:\\a\\s\\x\\local\\artifacts\\June\\notes.md')
  })

  test('an artifact\'s file is spelled as its session\'s file', () => {
    expect(artifactPath('/a/s/x.jsonl', 'p.html')).toBe('/a/s/x/local/artifacts/p.html')
    expect(artifactPath('C:\\a\\s\\x.jsonl', 'p.html')).toBe('C:\\a\\s\\x\\local\\artifacts\\p.html')
  })

  test('kind by extension, title from the name', () => {
    expect(['a.html', 'b.MD', 'c.svg', 'd.png', 'e.csv', 'f.tsv', 'g.py', 'Makefile'].map(kindOf)).toEqual(['page', 'document', 'image', 'image', 'table', 'table', 'code', 'code'])
    expect(titleOf('theme-token-map.html')).toBe('Theme token map')
    expect(titleOf('REST_vs_GraphQL_Comparison.md')).toBe('REST vs GraphQL comparison')
    expect(titleOf('http-status-codes.csv')).toBe('Http status codes')
    expect(titleOf('pomodoroTimer.html')).toBe('Pomodoro timer')
    expect(titleOf('.html')).toBe('.html')
  })
})

describe('tool calls', () => {
  test('a write names its path; a hashline edit only its input headers', () => {
    expect(artifactTargets(view('write', { path: 'local://artifacts/a.html', content: 'x' }))).toEqual(['a.html'])
    expect(artifactTargets(view('edit', { input: '[local://artifacts/a.html#6777]\nPUT 4.=4:\n+<p>[x#y]</p>' }))).toEqual(['a.html'])
    // One edit across a project file and two artifacts.
    expect(artifactTargets(view('edit', { input: '[src/a.ts#1A2B]\nCUT 1\n[local://artifacts/b.md#3C4D]\nPUT 1.=1:\n+b\n[local://artifacts/c.csv#5E6F]\nCUT 2' }))).toEqual(['b.md', 'c.csv'])
    expect(artifactTargets(view('edit', { path: 'local://artifacts/d.md', oldText: 'a', newText: 'b' }))).toEqual(['d.md'])
    expect(artifactTargets(view('write', { path: 'local://PLAN.md', content: 'x' }))).toEqual([])
    expect(artifactTargets(view('bash', { command: 'echo > local://artifacts/a.html' }))).toEqual([])
  })

  test('only a call that succeeded changed an artifact', () => {
    const args = { path: 'local://artifacts/a.html', content: 'x' }
    expect(changedArtifacts(view('write', args))).toEqual(['a.html'])
    expect(changedArtifacts(view('write', args, 'running'))).toEqual([])
    expect(changedArtifacts(view('write', args, 'error', true))).toEqual([])
    expect(changedArtifacts(view('edit', { input: '[local://artifacts/a.html#FFFF]\nCUT 1' }, 'done', true))).toEqual([])
  })

  test('a subagent step carries only the tool and its path', () => {
    expect(artifactOfStep({ tool: 'write', target: 'local://artifacts/sub.html', error: false, at: 1 })).toBe('sub.html')
    expect(artifactOfStep({ tool: 'edit', target: 'local://artifacts/sub.html', error: true, at: 1 })).toBeUndefined()
    expect(artifactOfStep({ tool: 'read', target: 'local://artifacts/sub.html', error: false, at: 1 })).toBeUndefined()
  })

  test('the first call that succeeded made the artifact; a failed one made nothing', () => {
    const reply = (calls: ToolView[]): Item => ({ kind: 'assistant', entryId: 'e', parts: calls.map(call => ({ kind: 'tool', call })), model: 'm', aborted: false, siblings: { index: 0, count: 1, ids: [] }, time: '' })
    const write = (id: string, status: ToolView['status'] = 'done') => ({ ...view('write', { path: 'local://artifacts/a.html', content: 'x' }, status, status === 'error'), id })
    const items = [reply([write('failed', 'error')]), reply([write('w1'), view('edit', { input: '[local://artifacts/b.md#1]\nCUT 1' })]), reply([write('w2')])]
    expect([...firstCalls(items)]).toEqual([['a.html', 'w1'], ['b.md', 'c']])
    // A reply's tiles: one per artifact it changed, however often, in the order it came to them.
    expect(replyArtifacts(items)).toEqual([{ name: 'a.html', changes: 2, first: 'w1' }, { name: 'b.md', changes: 1, first: 'c' }])
    expect(replyArtifacts([reply([write('failed', 'error'), write('going', 'running')])])).toEqual([])
  })
})

describe('the user\'s edits', () => {
  const before = '# Fruit\n\n- apples\n- pears\n'
  const mine = '# Fruit\n\n- apples\n- quince\n- cherries\n\n'
  test('omp\'s version without lines the user added drops them', () => {
    // gemma, W14 §6 (a): read the file, then wrote it back from memory.
    expect(droppedLines(before, mine, '# Fruit\n\n- green apples\n- pears\n')).toEqual(['- quince', '- cherries'])
  })
  test('omp\'s version that keeps them, moved or re-indented, drops nothing', () => {
    expect(droppedLines(before, mine, '# Fruit (sorted)\n\n  - cherries\n- green apples\n- quince\n')).toEqual([])
    // Lines the user removed are the user's to remove; they never count.
    expect(droppedLines(before, '# Fruit\n', '# Fruit\n')).toEqual([])
  })
})

describe('showing artifacts', () => {
  test('source is fenced longer than any backtick run in it', () => {
    expect(sourceBlock('page.htm', '<p>x</p>')).toBe('```html\n<p>x</p>\n```')
    expect(sourceBlock('notes.md', 'Use ```js blocks and `x`\n')).toBe('````markdown\nUse ```js blocks and `x`\n````')
    expect(sourceBlock('Makefile', 'all:')).toBe('```\nall:\n```')
  })

  test('page messages: only the script in front\'s shapes, links only to the web', () => {
    expect(pageMessage({ ompi: 'artifact', kind: 'scroll', x: 22, y: 315.5 })).toEqual({ kind: 'scroll', x: 22, y: 315.5 })
    for (const y of [null, '3', Infinity, NaN]) expect(pageMessage({ ompi: 'artifact', kind: 'scroll', x: 0, y })).toBeUndefined()
    expect(pageMessage({ ompi: 'artifact', kind: 'error', text: 'x is not defined (line 3)' })).toEqual({ kind: 'error', text: 'x is not defined (line 3)' })
    expect(pageMessage({ ompi: 'artifact', kind: 'blocked', url: 'https://cdn.jsdelivr.net/npm/x', directive: 'script-src-elem' })).toEqual({ kind: 'blocked', url: 'https://cdn.jsdelivr.net/npm/x', directive: 'script-src-elem' })
    expect(pageMessage({ ompi: 'artifact', kind: 'link', url: 'https://example.com/' })).toEqual({ kind: 'link', url: 'https://example.com/' })
    for (const bad of [null, 'text', { kind: 'error', text: 'x' }, { ompi: 'artifact', kind: 'error', text: 1 }, { ompi: 'artifact', kind: 'link', url: 'tauri://localhost/' }, { ompi: 'artifact', kind: 'link', url: 'javascript:alert(1)' }, { ompi: 'artifact', kind: 'run', cmd: 'x' }])
      expect(pageMessage(bad)).toBeUndefined()
    expect(pageMessage({ ompi: 'artifact', kind: 'error', text: 'x'.repeat(5000) })).toEqual({ kind: 'error', text: 'x'.repeat(2000) })
    expect(blockedHost('https://CDN.example.com:8443/a.js')).toBe('cdn.example.com:8443')
    expect(blockedHost('http://example.com/a.js')).toBeUndefined()
    expect(blockedHost('inline')).toBeUndefined()
  })

  test('a page\'s console lines, and the element it was pointed at (W14 §3.5)', () => {
    expect(pageMessage({ ompi: 'artifact', kind: 'log', level: 'warn', text: 'slow' })).toEqual({ kind: 'log', level: 'warn', text: 'slow' })
    expect(pageMessage({ ompi: 'artifact', kind: 'log', level: 'table', text: 'x' })).toEqual({ kind: 'log', level: 'log', text: 'x' })
    expect(pageMessage({ ompi: 'artifact', kind: 'log', level: 'error' })).toBeUndefined()
    // Escape in the page: nothing picked.
    expect(pageMessage({ ompi: 'artifact', kind: 'picked' })).toEqual({ kind: 'picked', element: undefined })
    const el = pageMessage({ ompi: 'artifact', kind: 'picked', path: 'main > button#buy`\n```', text: ' Buy now ', html: '<button id="buy">Buy now</button>' })
    expect(el).toEqual({ kind: 'picked', element: { path: 'main > button#buy', text: 'Buy now', html: '<button id="buy">Buy now</button>' } })
    expect(pointPrompt('local://artifacts/shop.html', { path: 'main > button#buy', text: 'Buy now', html: '<button id="buy">Buy now</button>' }))
      .toBe('In local://artifacts/shop.html, this element, `main > button#buy`:\n\n```html\n<button id="buy">Buy now</button>\n```\n\n')
    // HTML that was cut short brings its text; backticks in it can't close the fence.
    expect(pointPrompt('local://artifacts/a.html', { path: 'p', text: 'Use ``` here', html: '<p>Use ``` here and…' }))
      .toBe('In local://artifacts/a.html, this element, `p`:\n\n````html\n<p>Use ``` here and…\n````\n\nIts text: "Use ``` here"\n\n')
  })

  test('code starts unwrapped, prose and data wrapped', () => {
    expect(['app.ts', 'style.CSS', 'data.json', 'notes.md', 'page.html', 'sales.csv', 'Makefile'].map(wrapsByDefault)).toEqual([false, false, false, true, true, true, true])
  })
})
