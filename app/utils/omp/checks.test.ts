import { describe, expect, test } from 'bun:test'
import { reviewChecks } from './checks'
import type { Item, ToolView } from './transcript'

let n = 0
type Cmd = [argv: string, st?: number, more?: Record<string, unknown>]
const call = (name: string, args: Record<string, unknown>, details: Record<string, unknown>, status: ToolView['status'] = 'done'): ToolView =>
  ({ id: `c${++n}`, name, args, status, result: { content: [], details, isError: status === 'error' } as unknown as ToolView['result'] })
/** A shell call as omp records it: each command with its own exit status and its words' places in
 *  the script, in bytes. The call's status is the last one's. */
const shell = (...cmds: Cmd[]): ToolView => {
  const bytes = (s: string) => new TextEncoder().encode(s).length
  const nodes: Record<string, unknown>[] = []
  let script = 'echo é; '
  for (const [text, st, more] of cmds) {
    const at = bytes(script)
    nodes.push({ k: 'pipeline' }, { k: 'simple', lo: at, hi: at + bytes(text), ...(st === undefined ? {} : { st }), runs: 1, ...more })
    const p = nodes.length - 1
    for (const m of text.matchAll(/(?<=^|[\s>&])[^\s>&]+(?=\s|$)/g)) nodes.push({ k: 'word', p, lo: at + bytes(text.slice(0, m.index)), hi: at + bytes(text.slice(0, m.index) + m[0]) })
    script += `${text}; `
  }
  const last = cmds.at(-1)![1]
  return call('bash', { command: script }, { trace: { v: 1, script, units: [{ at: 0, nodes }] }, ...(last ? { exitCode: last } : {}) }, last ? 'error' : 'done')
}
const edit = (path = '/p/a.ts') => call('edit', {}, { path, diff: '+1|x' })
const turn = (...calls: ToolView[]) => calls.map(c => ({ kind: 'assistant', entryId: `e-${c.id}`, parts: [{ kind: 'tool', call: c }] }) as unknown as Item)
const said = (...calls: ToolView[]) => reviewChecks(turn(...calls)).map(c => `${c.name} ${c.ok ? 'passed' : 'failed'}${c.stale ? ' before the last edit' : ''}`)

describe('how a check ended', () => {
  test('its own status counts, not that of what it is piped or chained into', () => {
    expect(said(edit(), shell(['bun test', 1], ['tail -5', 0]))).toEqual(['bun test failed'])
    expect(said(edit(), shell(['bun run typecheck', 0], ['grep -c TS', 1]))).toEqual(['bun run typecheck passed'])
  })
  test('pass, fail, fail then pass, pass then fail', () => {
    expect(said(edit(), shell(['bun test', 0]))).toEqual(['bun test passed'])
    expect(said(edit(), shell(['bun test', 1]))).toEqual(['bun test failed'])
    expect(said(shell(['bun test', 1]), edit(), shell(['bun test', 0]))).toEqual(['bun test passed'])
    expect(said(shell(['bun test', 0]), edit(), shell(['bun test', 1]))).toEqual(['bun test failed'])
  })
  test('files changed after it are said', () => {
    expect(said(edit(), shell(['bun test', 0]), edit())).toEqual(['bun test passed before the last edit'])
    // A plan or README written afterwards doesn't put it in doubt.
    expect(said(edit(), shell(['bun test', 0]), edit('/p/README.md'))).toEqual(['bun test passed'])
    // A command's own changes come with it.
    const fix = shell(['bunx eslint --fix .', 0])
    fix.result!.details = { ...fix.result!.details, changes: [{ path: '/p/a.ts', diff: '+1|x' }] }
    expect(said(edit(), fix)).toEqual(['eslint passed'])
  })
  test('two checks: failures first, then the newest', () => {
    expect(said(edit(), shell(['bunx eslint .', 1], ['bun test', 0], ['cargo clippy', 0]))).toEqual(['eslint failed', 'cargo clippy passed', 'bun test passed'])
  })
  test('commands named like inherited properties leave the real checks visible', () => {
    expect(said(edit(), shell(['constructor', 1], ['cargo test', 0], ['__proto__', 0]))).toEqual(['cargo test passed'])
    expect(said(edit(), call('bash', { command: 'toString' }, {}))).toEqual([])
  })
  test('nothing for a turn without one', () => {
    expect(said(edit(), shell(['git status', 0], ['bun install', 0], ['rg test', 0], ['cat build', 0]))).toEqual([])
  })
})

test('a redirect\'s file isn\'t part of the command, and the expanded words win over the script\'s', () => {
  expect(said(edit(), shell(['bun test >/tmp/out.log 2>&1', 0]))).toEqual(['bun test passed'])
  expect(said(edit(), shell(['bun test $f', 0, { argv: ['bun', 'test', 'app/find.test.ts'] }]))).toEqual(['bun test find.test.ts passed'])
  // One `$f` doesn't answer for another.
  expect(said(edit(), shell(['bun test $f', 1]), shell(['bun test $f', 0]))).toEqual(['bun test $f failed', 'bun test $f passed'])
})

describe('what can\'t be told', () => {
  test('a run with no status says nothing, and takes back what an earlier one said', () => {
    expect(said(shell(['bun test', undefined]))).toEqual([])
    expect(said(shell(['bun test', 0]), edit(), shell(['bun test', undefined]))).toEqual([])
    const background = call('bash', { command: 'bun test ./app 2>&1 | tail -5' }, { async: { state: 'running' } })
    expect(said(shell(['bun test ./app', 0]), edit(), background)).toEqual([])
  })
  test('stopped, timed out and not found are not failures', () => {
    for (const st of [124, 127, 130, 143]) expect(said(shell(['timeout 60 bun test', st]))).toEqual([])
  })
  test('without a trace only one plain command counts', () => {
    expect(said(call('bash', { command: 'CI=1 bun test' }, {}))).toEqual(['bun test passed'])
    expect(said(call('bash', { command: 'bun test' }, { exitCode: 1 }, 'error'))).toEqual(['bun test failed'])
    expect(said(call('bash', { command: 'bun test | tail -5' }, {}))).toEqual([])
    expect(said(call('bash', { command: 'bun test' }, {}, 'running'))).toEqual([])
  })
  test('a loop passed only if every round did', () => {
    expect(said(shell(['bun test', 0, { runs: 3 }]))).toEqual(['bun test passed'])
    expect(said(shell(['bun test', 0, { runs: 3, fails: 1 }]))).toEqual([])
  })
})

describe('what a run stands for', () => {
  test('a narrower pass doesn\'t hide a wider failure', () => {
    expect(said(shell(['bun test', 1]), edit(), shell(['bun test app/find.test.ts', 0]))).toEqual(['bun test failed before the last edit', 'bun test find.test.ts passed'])
    expect(said(shell(['cargo test', 1]), shell(['cargo test --lib frame', 0]))[0]).toBe('cargo test failed')
    expect(said(shell(['bun test', 1]), shell(['pnpm --filter app test', 0], ['bun test -t find', 0]))[0]).toBe('bun test failed')
  })
  test('a wider run speaks for the narrower ones', () => {
    expect(said(shell(['bun test app/find.test.ts', 1]), edit(), shell(['bun test ./app ./test', 0]))).toEqual(['bun test app test passed'])
    expect(said(shell(['bun test', 0], ['bun test app/find.test.ts', 0]))).toEqual(['bun test passed'])
    // Not once files changed in between: the whole wasn't run on them.
    expect(said(shell(['bun test', 0]), edit(), shell(['bun test app/find.test.ts', 0]))).toEqual(['bun test find.test.ts passed', 'bun test passed before the last edit'])
  })
  test('one folder doesn\'t speak for another', () => {
    expect(said(shell(['cd web', 0], ['bun test', 1], ['cd ../api', 0], ['bun test', 0]))).toEqual(['bun test failed', 'bun test passed'])
  })
})

test('the names, as run', () => {
  const name = (argv: string) => reviewChecks(turn(shell([argv, 0])))[0]?.name
  expect(name('/p/node_modules/.bin/eslint .')).toBe('eslint')
  expect(name('timeout -k 5 300 bun run test:types')).toBe('bun run test:types')
  expect(name('uv run pytest -q')).toBe('pytest')
  expect(name('python3 -m mypy src')).toBe('mypy src')
  expect(name('env CI=1 npm test')).toBe('npm test')
  expect(name('make -j4 lint')).toBe('make lint (part)')
  expect(name('bunx vitest run')).toBe('vitest')
  expect(name('bunx nuxt typecheck --dotenv .env.dev')).toBe('nuxt typecheck (part)')
  expect(name('go test ./...')).toBe('go test')
  expect(name('eslint a.ts b.ts c.ts')).toBe('eslint (3 paths)')
  expect(name('pytest -v')).toBe('pytest')
  for (const no of ['bun run dev', 'bun run test:watch', 'bunx eslint --version', 'bun build src/a.ts', 'cargo run', 'cargo test --no-run', 'bun run lint-staged-setup.ts', 'npm install test', 'vitest --watch', 'tsc -p . --listFilesOnly', 'node_modules/.bin/tsc -v']) expect(name(no)).toBeUndefined()
})
