// The fake omp itself: discovery answers, scripted replies, chunking and crashes.
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { loadScenario, matches, substitute } from './recording'

const fake = join(import.meta.dir, 'fake-omp.ts')
const scenarios = join(import.meta.dir, 'scenarios')

async function play(scenario: string, input: object[], { close = true } = {}) {
  // Through bun itself: Windows can't run the script by its `#!` line.
  const proc = Bun.spawn([process.execPath, fake, '--mode', 'rpc-ui'], {
    env: { ...process.env, FAKE_OMP_SCENARIO: join(scenarios, scenario) },
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  for (const f of input) proc.stdin.write(`${JSON.stringify(f)}\n`)
  await proc.stdin.flush()
  if (close) await proc.stdin.end()
  const code = await proc.exited
  const out = (await new Response(proc.stdout).text()).trim().split('\n').filter(Boolean).map(l => JSON.parse(l) as Record<string, unknown>)
  return { code, out, err: await new Response(proc.stderr).text() }
}

describe('scenario helpers', () => {
  test('matches is a deep subset match', () => {
    expect(matches({ type: 'prompt', message: 'x', id: 'a' }, { type: 'prompt' })).toBe(true)
    expect(matches({ a: { b: 1, c: 2 } }, { a: { b: 1 } })).toBe(true)
    expect(matches({ a: [1, 2] }, { a: [1] })).toBe(false)
    expect(matches({ events: null }, { events: null })).toBe(true)
    expect(matches({ type: 'abort' }, { type: 'prompt' })).toBe(false)
  })

  test('substitute replaces "$id" anywhere', () => {
    expect(substitute({ id: '$id', data: ['$id', { x: '$id' }], y: 'id' }, 'h7')).toEqual({ id: 'h7', data: ['h7', { x: 'h7' }], y: 'id' })
  })

  test('a scenario may not expect a command its defaults answer', () => {
    const text = '{"meta":{"defaults":{"get_state":{"type":"response","id":"$id"}}}}\n{"expect":{"type":"get_state"}}'
    expect(() => loadScenario(text)).toThrow()
  })
})

describe('fake omp', () => {
  test('answers discovery', async () => {
    expect((await Bun.$`${process.execPath} ${fake} --version`.text()).trim()).toBe('omp/19.4.4')
    expect((await Bun.$`${process.execPath} ${fake} config path`.text()).trim().length).toBeGreaterThan(0)
  })

  test('answers defaults with the caller\'s id and rejects unscripted commands', async () => {
    const { code, out } = await play('chunked.jsonl', [
      { type: 'negotiate_protocol', protocolVersion: 2, id: 'n1' },
      { type: 'get_available_models', id: 'm1' },
      { type: 'abort', id: 'x1' },
    ])
    expect(code).toBe(0)
    expect(out[0]!.type).toBe('ready')
    expect(out.find(f => f.id === 'n1')).toMatchObject({ type: 'response', success: true })
    expect(out.find(f => f.id === 'm1')).toMatchObject({ command: 'get_available_models', success: true })
    expect(out.find(f => f.id === 'x1')).toMatchObject({ success: false, error: 'fake-omp: unscripted command abort' })
  })

  test('splits a frame into rpc_chunk lines once v2 is negotiated', async () => {
    const { out } = await play('chunked.jsonl', [
      { type: 'negotiate_protocol', protocolVersion: 2, id: 'n1' },
      { type: 'get_available_models', id: 'm1' },
    ])
    const chunks = out.filter(f => f.type === 'rpc_chunk')
    expect(chunks.map(c => c.index)).toEqual([0, 1, 2, 3])
    const body = Buffer.concat(chunks.map(c => Buffer.from(c.data as string, 'base64'))).toString('utf8')
    expect(JSON.parse(body)).toMatchObject({ type: 'notice', message: 'a frame split into four chunks' })
  })

  test('crashes on cue with stderr', async () => {
    const { code, out, err } = await play('crash-mid-turn.jsonl', [
      { type: 'prompt', message: 'go', id: 'p1' },
      { type: 'get_entries', id: 'e1' },
    ], { close: false })
    expect(code).toBe(1)
    expect(err).toContain('boom (simulated crash)')
    expect(out.some(f => f.type === 'message_update')).toBe(true)
    expect(out.some(f => f.id === 'e1')).toBe(false)
  })

  test('fails loudly when the client sends something unexpected', async () => {
    const { code, err } = await play('crash-mid-turn.jsonl', [{ type: 'abort', id: 'a1' }], { close: false })
    expect(code).toBe(3)
    expect(err).toContain('expected {"type":"prompt"}')
  })
})
