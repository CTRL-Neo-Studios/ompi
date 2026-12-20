import { describe, expect, test } from 'bun:test'
import { configArg, configGroup, contextStatus, joinArgs, joinSelector, mcpForm, mcpFromForm, mcpKind, mcpSummary, parseKeyValues, presetsOf, roleRows, splitArgs, splitSelector, withRole } from './config'
import { SessionState } from './schema'

test('context reports actual usage, distinguishes pending and fixed limits, and never compares different routes', () => {
  const before = SessionState.parse({
    sessionId: 's', model: { provider: 'a', id: 'fixed', contextWindow: 999 }, extendedContextEnabled: false,
    contextUsage: { tokens: 80, contextWindow: 100, percent: 80 },
  })
  const on = { ...before, extendedContextEnabled: true }
  expect(contextStatus(true, before)).toContain('still reports Off')
  expect(contextStatus(true, on, before)).toContain('100 input tokens')
  expect(contextStatus(true, on, before)).toContain('override')
  expect(contextStatus(true, { ...on, model: { ...on.model!, provider: 'b' } }, before)).not.toContain('override')
  expect(contextStatus(false, { ...on, extendedContextEnabled: undefined })).toContain('doesn’t report')
})

describe('role selectors', () => {
  test('a trailing known level is thinking', () => {
    expect(splitSelector('anthropic/claude-sonnet-4-5:high')).toEqual({ model: 'anthropic/claude-sonnet-4-5', level: 'high' })
    expect(splitSelector('openai/gpt-5:off')).toEqual({ model: 'openai/gpt-5', level: 'off' })
  })

  test('a colon inside the model id is not', () => {
    expect(splitSelector('ollama/gemma4:latest')).toEqual({ model: 'ollama/gemma4:latest' })
    expect(splitSelector('ollama/gemma4:latest:low')).toEqual({ model: 'ollama/gemma4:latest', level: 'low' })
    expect(splitSelector('openrouter/x/y:free')).toEqual({ model: 'openrouter/x/y:free' })
  })

  test('empty means unset, and joins back', () => {
    expect(splitSelector(undefined)).toEqual({})
    expect(splitSelector('  ')).toEqual({})
    expect(joinSelector({ level: 'high' })).toBeUndefined()
    expect(joinSelector({ model: 'a/b' })).toBe('a/b')
    expect(joinSelector(splitSelector('ollama/gemma4:latest:low'))).toBe('ollama/gemma4:latest:low')
  })

  test('changing a role keeps the others; no model removes it', () => {
    const roles = { default: 'a/b', smol: 'c/d:low' }
    expect(withRole(roles, 'smol', { model: 'c/d' })).toEqual({ default: 'a/b', smol: 'c/d' })
    expect(withRole(roles, 'smol', {})).toEqual({ default: 'a/b' })
    expect(withRole(roles, 'plan', { model: 'e/f', level: 'max' })).toEqual({ default: 'a/b', smol: 'c/d:low', plan: 'e/f:max' })
    expect(roles).toEqual({ default: 'a/b', smol: 'c/d:low' })
  })

  test('unknown roles in the record are listed after the known ones', () => {
    const rows = roleRows({ smol: 'a/b', mine: 'c/d' })
    expect(rows[0]!.role).toBe('default')
    expect(rows.at(-1)).toEqual({ role: 'mine' })
    expect(rows.filter(r => r.role === 'smol')).toHaveLength(1)
  })

  test('presets tolerate odd shapes', () => {
    expect(presetsOf({ fast: { modelRoles: { default: 'a/b', bad: 3 }, defaultThinkingLevel: 'low' }, empty: null })).toEqual({
      fast: { modelRoles: { default: 'a/b' }, defaultThinkingLevel: 'low' },
      empty: { modelRoles: {} },
    })
    expect(presetsOf(undefined)).toEqual({})
  })
})

describe('MCP server forms', () => {
  test('a command line splits on spaces, keeping quoted parts', () => {
    expect(splitArgs('npx -y  @scope/server "/Users/me/My Files" --flag')).toEqual(['npx', '-y', '@scope/server', '/Users/me/My Files', '--flag'])
    expect(splitArgs('run --name="a b" ""')).toEqual(['run', '--name=a b', ''])
    expect(splitArgs('say "a \\"b\\""')).toEqual(['say', 'a "b"'])
    expect(splitArgs('   ')).toEqual([])
  })

  test('joining quotes what needs it and splits back the same', () => {
    const args = ['npx', '/My Files/x', '', 'a"b']
    expect(joinArgs(args)).toBe('npx "/My Files/x" "" "a\\"b"')
    expect(splitArgs(joinArgs(args))).toEqual(args)
  })

  test('KEY=value lines', () => {
    expect(parseKeyValues('A=1\n\n# note\nTOKEN = a=b=c \nEMPTY=')).toEqual({ values: { A: '1', TOKEN: 'a=b=c', EMPTY: '' }, bad: [] })
    expect(parseKeyValues('A=1\nnope\n=x').bad).toEqual([2, 3])
  })

  test('the kind comes from type, else from the fields', () => {
    expect(mcpKind({ command: 'x' })).toBe('stdio')
    expect(mcpKind({ url: 'https://x' })).toBe('http')
    expect(mcpKind({ type: 'sse', url: 'https://x' })).toBe('sse')
  })

  test('the summary never shows env or headers', () => {
    expect(mcpSummary({ command: 'npx', args: ['-y', 'a b'], env: { SECRET: 's3' } })).toBe('npx -y "a b"')
    expect(mcpSummary({ type: 'http', url: 'https://x.test/mcp', headers: { Authorization: 'Bearer s3' } })).toBe('https://x.test/mcp')
  })

  test('a form round-trips and keeps fields it does not show', () => {
    const server = { command: 'npx', args: ['-y', 'srv'], env: { KEY: 'v' }, timeout: 30 }
    const form = mcpForm('one', server)
    expect(form).toEqual({ name: 'one', kind: 'stdio', url: '', command: 'npx -y srv', pairs: 'KEY=v' })
    expect(mcpFromForm(form, server)).toEqual(server)
    expect(mcpFromForm({ ...form, kind: 'http', url: ' https://x.test/mcp ', pairs: 'Authorization=Bearer t' }, server)).toEqual({ type: 'http', url: 'https://x.test/mcp', headers: { Authorization: 'Bearer t' }, timeout: 30 })
    expect(mcpFromForm({ ...form, command: 'node', pairs: '' }, { type: 'stdio', ...server })).toEqual({ type: 'stdio', command: 'node', timeout: 30 })
  })

  test('a form says what is missing', () => {
    const blank = { name: 'x', kind: 'stdio' as const, url: '', command: ' ', pairs: '' }
    expect(() => mcpFromForm(blank)).toThrow('command')
    expect(() => mcpFromForm({ ...blank, kind: 'http', url: 'x.test' })).toThrow('http://')
    expect(() => mcpFromForm({ ...blank, command: 'x', pairs: 'oops' })).toThrow('Line 1')
  })
})

describe('config values', () => {
  test('one argument per value', () => {
    expect(configArg('boolean', false)).toBe('false')
    expect(configArg('number', -1)).toBe('-1')
    expect(configArg('record', { a: 'b' })).toBe('{"a":"b"}')
    expect(configArg('array', '["x"]')).toBe('["x"]')
  })

  test('groups are the first segment', () => {
    expect(configGroup('compaction.thresholdPercent')).toBe('compaction')
    expect(configGroup('modelRoles')).toBe('general')
  })
})
