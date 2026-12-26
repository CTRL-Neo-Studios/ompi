// OMPI_CONTRACT=1 bun test test/w72-contract.test.ts
// Only a loopback provider sees these prompts. Never inherit the user's model config or API keys.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Restored, supportsQueue, Withdrawn } from '../app/utils/omp/queue'
import { documentPrompt, fileDecision, Inspection } from '../app/utils/omp/documents'
import { parseEntries } from '../app/utils/omp/schema'
import { buildItems, buildTree } from '../app/utils/omp/transcript'
import { BRIDGE, type OmpProcess, startOmp } from './omp-rpc'
import type { Frame } from './recording'

const bin = process.env.OMPI_OMP ?? 'omp'
const home = process.env.OMPI_CONTRACT ? realpathSync(mkdtempSync(join(tmpdir(), 'ompi-w72-'))) : ''
function cli(...args: string[]) {
  const result = Bun.spawnSync([bin, ...args], {
    cwd: home,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: home, USERPROFILE: home, PI_CODING_AGENT_DIR: join(home, 'agent') },
  })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  return result.stdout.toString().trim()
}
if (home) afterAll(() => rmSync(home, { recursive: true, force: true }))

describe.skipIf(!home || !supportsQueue(cli('--version')))('queue and session control with installed omp', () => {
  let server: Bun.Server<unknown>
  let omp: OmpProcess
  let requests: string[]
  let messages: Frame[]
  const start = (...args: string[]) => startOmp({ omp: bin, model: 'fixture/controlled', isolatedHome: home, cwd: home, args })
  const data = async (type: string, fields?: Frame) => {
    const reply = await omp.request({ type, ...fields })
    expect(reply).toMatchObject({ success: true, command: type })
    return reply.data as Frame
  }
  const begin = async () => {
    await data('prompt', { message: 'original task' })
    await omp.waitFor(f => f.type === 'message_update')
  }
  const queue = (message: string, images?: Frame[]) => data('prompt', { message, images, streamingBehavior: 'followUp' })

  beforeAll(async () => {
    const delta = { choices: [{ index: 0, delta: { role: 'assistant', content: 'Working' }, finish_reason: null }] }
    const chunk = new TextEncoder().encode(`data: ${JSON.stringify(delta)}\n\n`)
    server = Bun.serve({
      hostname: '127.0.0.1', port: 0, idleTimeout: 0,
      async fetch(req) {
        if (new URL(req.url).pathname !== '/v1/chat/completions' || req.method !== 'POST') return new Response(null, { status: 404 })
        const body = await req.json() as { messages: Frame[] }
        messages = body.messages
        requests.push(JSON.stringify(body.messages.at(-1)))
        // Hold the response until omp aborts, without relying on a sleep to hit a streaming turn.
        const stream = new ReadableStream({ start: controller => controller.enqueue(chunk) })
        return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
      },
    })
    const model = { id: 'controlled', name: 'controlled', reasoning: false, input: ['text', 'image'], contextWindow: 65536, maxTokens: 2048 }
    const wide = { ...model, id: 'wide', name: 'wide', contextWindow: 9_000_000 }
    const fixture = { api: 'openai-completions', baseUrl: `http://127.0.0.1:${server.port}/v1`, apiKey: 'fixture', models: [model, wide] }
    await Bun.write(join(home, 'agent/models.yml'), JSON.stringify({ providers: { fixture } }))
  })
  beforeEach(async () => {
    requests = []
    omp = await start()
  }, 60_000)
  afterEach(async () => {
    await omp.close()
  }, 20_000)
  afterAll(() => server.stop(true))

  test('a dropped text document reaches the provider through its last line, without expanding mentions in it', async () => {
    await omp.close()
    const cwd = mkdtempSync(join(home, 'project-'))
    omp = await startOmp({ omp: bin, model: 'fixture/controlled', isolatedHome: home, cwd, extensions: [BRIDGE] })
    const path = join(home, 'Downloads', 'creative writing handoff.txt')
    const paths = [path, 'lines.txt', 'small.txt']
    const lines = Array.from({ length: 2047 }, (_, i) => `section-${String(i + 1).padStart(4, '0')}: the writing handoff`)
    lines[2046] += ' @other.txt'
    await Bun.write(path, lines.join('\n'))
    await Bun.write(join(cwd, 'lines.txt'), `${'a\n'.repeat(3000)}AFTER_LINE_LIMIT`)
    await Bun.write(join(cwd, 'small.txt'), 'SHORT_TEXT')
    await Bun.write(join(cwd, 'other.txt'), 'NOT_AN_ATTACHMENT')
    const inspection = crypto.randomUUID()
    const id = crypto.randomUUID()
    const info = Inspection.parse(await omp.bridge('files.inspect', { id: inspection, limit: 0, paths }))
    const text = 'Read this document. Full.'
    const decision = fileDecision(info, { limit: 0, include: 'auto', overflow: 'ask' }, text, 0)
    expect(decision.action).toBe('full')
    expect(await omp.bridge('files.prepare', { id, inspection, tokens: decision.tokens, mode: 'full' })).toMatchObject({ ok: true })
    expect(await omp.bridge('files.verify', { id })).toMatchObject({ ok: true })
    await data('prompt', { message: documentPrompt(text, info, id) })
    await omp.waitFor(f => f.type === 'message_update')
    const sent = JSON.stringify(messages)
    expect(sent.match(/section-\d{4}/g)).toEqual(lines.map(line => line.slice(0, 12)))
    expect(sent).toContain('AFTER_LINE_LIMIT')
    expect(sent.match(/SHORT_TEXT/g)).toHaveLength(1)
    expect(sent).not.toContain('NOT_AN_ATTACHMENT')
    await data('abort_and_restore_queue')
    await omp.waitFor(f => f.type === 'agent_end')
    const page = await data('get_entries')
    const entries = parseEntries(page.entries as Frame[])
    const user = buildItems(buildTree(entries), page.leafId as string).find(i => i.kind === 'user')
    expect(user).toMatchObject({ text, files: paths, read: { [path]: { document: { mode: 'full', end: Bun.file(path).size } }, 'lines.txt': { document: { end: 6016 } } } })
    expect(JSON.stringify(entries)).not.toContain('section-2047')
  }, 30_000)

  test('a full document above 5 MiB starts at zero, survives reopen and never becomes an auto-read preview', async () => {
    await omp.close()
    const cwd = mkdtempSync(join(home, 'large-'))
    const open = (...args: string[]) => startOmp({ omp: bin, model: 'fixture/wide', isolatedHome: home, cwd, extensions: [BRIDGE], args })
    omp = await open()
    await data('negotiate_protocol', { protocolVersion: 2 })
    const body = 'HEAD' + 'a'.repeat(5 * 1024 * 1024) + '尾\r\n/end'
    await Bun.write(join(cwd, 'big.txt'), body)
    const inspection = crypto.randomUUID()
    const info = Inspection.parse(await omp.bridge('files.inspect', { id: inspection, paths: ['big.txt'], limit: 0 }))
    const id = crypto.randomUUID()
    const input = { id, inspection, mode: 'full', tokens: 2_000_000 }
    expect(await omp.bridge('files.prepare', input)).toMatchObject({ ok: false })
    expect(requests).toHaveLength(0)
    expect(await omp.bridge('files.prepare', { ...input, confirmed: true })).toMatchObject({ ok: true })
    await data('prompt', { message: documentPrompt('', info, id) })
    await omp.waitFor(f => f.type === 'message_update')
    const contents = (blocks: Frame[]) => blocks.map(b => b.text).join('')
    const attached = messages.find(m => Array.isArray(m.content) && m.content.some(b => b.text?.startsWith('Complete file')))
    expect(attached?.role).toBe('user')
    expect(contents((attached?.content as Frame[]).slice(1)) === body).toBe(true)
    await data('abort_and_restore_queue')
    await omp.waitFor(f => f.type === 'agent_end')
    const { sessionFile } = await data('get_state')
    await omp.close()
    await Bun.write(join(cwd, 'big.txt'), 'Changed after delivery')
    omp = await open('--resume', String(sessionFile))
    await data('negotiate_protocol', { protocolVersion: 2 })
    const entries = (await data('get_entries')).entries as Frame[]
    const saved = entries.find(e => e.customType === 'ompi-document')
    expect(saved?.attribution).toBe('user')
    expect(contents((saved?.content as Frame[]).slice(1)) === body).toBe(true)
    expect(entries.some(e => (e.message as Frame)?.role === 'fileMention')).toBe(false)
  }, 30_000)

  test('promotion and withdrawal match the first duplicate, retaining the right images', async () => {
    await data('negotiate_protocol', { protocolVersion: 2 })
    await begin()
    const image = { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }
    await queue('same', [image])
    await queue('same')
    await queue('last')
    expect(await data('promote_queued_message', { message: 'same' })).toMatchObject({ promoted: true })
    const snapshot = { steering: ['same'], followUp: ['same', 'last'] }
    expect(omp.frames.findLast(f => f.type === 'queue_update')).toMatchObject(snapshot)
    expect((await data('get_state')).queuedMessages).toMatchObject(snapshot)
    const remove = () => data('remove_queued_message', { queue: 'followUp', message: 'same' }).then(r => Withdrawn.parse(r))
    expect(await remove()).toEqual({ removed: true })
    expect(await remove()).toMatchObject({ removed: false })
    expect(await data('promote_queued_message', { message: 'same' })).toMatchObject({ promoted: false })
    const returned = Restored.parse(await data('abort_and_restore_queue'))
    expect(returned.steering).toMatchObject([{ text: 'same', images: [{ type: 'image', data: expect.any(String) }] }])
    expect(returned.followUp).toEqual([{ text: 'last' }])
    expect((await data('get_state')).queuedMessages).toMatchObject({ steering: [], followUp: [] })
    expect(requests).toHaveLength(1)
  }, 10_000)

  test('only explicit delivery starts another turn; a delivered message cannot be retrieved', async () => {
    expect(await data('abort_and_deliver_queue')).toMatchObject({ aborted: false })
    await begin()
    await queue('second task')
    expect(await data('abort_and_deliver_queue')).toMatchObject({ aborted: true })
    await omp.waitFor(f => f.type === 'message_update' && requests.length === 2)
    expect(requests[1]).toContain('second task')
    expect(await data('remove_queued_message', { queue: 'followUp', message: 'second task' })).toMatchObject({ removed: false })
    expect(await data('abort_and_restore_queue')).toMatchObject({ steering: [], followUp: [] })
  }, 10_000)

  test('v1 reports truncation; v2 chunking retains the full drafts', async () => {
    const text = 'a'.repeat(Number(omp.ready.maxFrameBytes) / 2 + 1)
    for (const protocolVersion of [1, 2]) {
      if (protocolVersion === 2) await data('negotiate_protocol', { protocolVersion })
      omp.frames.length = 0
      await begin()
      await queue(text)
      await queue(`${text}b`)
      const restored = Restored.parse(await data('abort_and_restore_queue'))
      expect(restored.followUp[0]?.text === text).toBe(true)
      if (protocolVersion === 1) expect(restored.truncated).toBe(true)
      else expect(restored.followUp[1]?.text === `${text}b`).toBe(true)
      await omp.waitFor(f => f.type === 'agent_end')
    }
  }, 10_000)

  test('duplicating an open saved session keeps its lease, history and artifacts without a turn', async () => {
    await begin()
    await data('abort_and_restore_queue')
    await omp.waitFor(f => f.type === 'agent_end')
    await data('clear_context')
    await data('set_session_name', { name: 'Original' })
    const { sessionId, sessionFile } = await data('get_state') as { sessionId: string, sessionFile: string }
    const artifact = (path: string) => join(path.replace(/\.jsonl$/, ''), 'local', 'saved.txt')
    await Bun.write(artifact(sessionFile), 'kept')
    const before = await Bun.file(sessionFile).text()
    const id = crypto.randomUUID()
    const copy = await startOmp({ omp: bin, isolatedHome: home, cwd: home, args: ['--fork', sessionFile, '--session-id', id] })
    try {
      const state = (await copy.request({ type: 'get_state' })).data as Frame
      expect(state).toMatchObject({ sessionId: id, sessionName: 'Original', messageCount: 0, model: { id: 'controlled' } })
      const file = String(state.sessionFile)
      expect(file).not.toBe(sessionFile)
      expect(await Bun.file(artifact(file)).text()).toBe('kept')
      const entries = ((await copy.request({ type: 'get_entries' })).data as Frame).entries as Frame[]
      expect(entries.some(e => e.type === 'reset_boundary')).toBe(true)
      expect(await copy.request({ type: 'set_session_name', name: 'Copy of Original' })).toMatchObject({ success: true })
      expect(await data('get_state')).toMatchObject({ sessionId, sessionFile, sessionName: 'Original' })
      expect(await data('get_session_lease', { sessionIds: [sessionId] })).toEqual({ held: [sessionId], unknown: [] })
      expect(await Bun.file(sessionFile).text()).toBe(before)
      expect(requests).toHaveLength(1)
    }
    finally {
      await copy.close()
    }
  }, 30_000)

  test('local controls do not prompt; clear persists a boundary, not a replacement session', async () => {
    const { sessionId, sessionFile } = await data('get_state') as { sessionId: string, sessionFile: string }
    expect(await data('handoff', { local: true })).toBeNull()
    const phases = [{ name: 'Plan', tasks: [{ content: 'test', status: 'pending', notes: 'not representable' }] }]
    const expected = [{ name: 'Plan', tasks: [{ content: 'test', status: 'pending' }] }]
    expect((await data('set_todos', { phases })).todoPhases).toEqual(expected)
    expect((await data('get_state')).todoPhases).toEqual(expected)
    expect((await data('get_available_commands')).commands).toContainEqual(expect.objectContaining({ source: 'builtin', name: 'fresh' }))
    const fresh = await omp.request({ type: 'prompt', message: '/fresh' })
    await omp.waitFor(f => f.type === 'prompt_result' && f.id === fresh.id)
    expect(omp.frames).toContainEqual(expect.objectContaining({ type: 'command_output', text: expect.stringContaining('Fresh provider session started') }))
    expect(requests).toHaveLength(0)
    await begin()
    expect(await omp.request({ type: 'clear_context' })).toMatchObject({ success: false, code: 'session_busy' })
    const { savedPath } = await data('handoff', { local: true })
    expect(await Bun.file(String(savedPath)).text()).toContain('original task')
    const held = { held: [sessionId], unknown: [] }
    expect(await data('get_session_lease', { sessionIds: [sessionId] })).toEqual(held)
    const lease = () => JSON.parse(cli('session', 'lease', '--json', '--', sessionId))
    expect(lease()).toEqual(held)
    await data('abort_and_restore_queue')
    await omp.waitFor(f => f.type === 'agent_end')
    expect(await data('clear_context')).toMatchObject({ droppedCount: 2 })
    await omp.close()
    expect(lease()).toEqual({ held: [], unknown: [] })
    omp = await start('--resume', sessionFile)
    expect(await data('get_state')).toMatchObject({ sessionId, sessionFile, messageCount: 0, isStreaming: false })
    const entries = (await data('get_entries')).entries as Frame[]
    const first = entries.findIndex(e => e.type === 'message')
    expect(first).toBeGreaterThanOrEqual(0)
    expect(entries.findIndex(e => e.type === 'reset_boundary')).toBeGreaterThan(first)
    expect(requests).toHaveLength(1)
  }, 20_000)
})
