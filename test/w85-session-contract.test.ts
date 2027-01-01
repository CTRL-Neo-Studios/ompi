// OMPI_CONTRACT=1 OMPI_OMP=/path/to/omp bun test test/w85-session-contract.test.ts
import { expect, test } from 'bun:test'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseFrame, SideHistory } from '../app/utils/omp/frames'
import { SlashCommand } from '../app/utils/omp/schema'
import { initialCore, reduce } from '../app/utils/omp/session-state'
import { routeSlash } from '../app/utils/omp/slash'
import { BRIDGE, type OmpProcess, startOmp } from './omp-rpc'
import type { Frame } from './recording'

test.skipIf(!process.env.OMPI_CONTRACT)('an approval and a side topic survive the running omp’s reload commands', async () => {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'ompi-compat-')))
  const cwd = mkdtempSync(join(home, 'project-'))
  const write = { name: 'write', arguments: JSON.stringify({ path: 'denied.txt', content: 'not approved' }) }
  const turns = [
    { tool_calls: [{ index: 0, id: 'write-1', type: 'function', function: write }] },
    { content: 'Not written.' },
    { content: 'First reply.' },
    { content: 'Second reply.\n<inject>Check first.</inject>' },
  ]
  let calls = 0
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch(req) {
      if (new URL(req.url).pathname !== '/v1/chat/completions') return new Response(null, { status: 404 })
      const delta = turns[calls++]
      if (!delta) return new Response(null, { status: 400 })
      const chunk = { choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }] }
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  let omp: OmpProcess | undefined
  try {
    const model = { id: 'local', name: 'local', reasoning: false, input: ['text'], contextWindow: 65536, maxTokens: 2048 }
    const fixture = { api: 'openai-completions', baseUrl: `http://127.0.0.1:${server.port}/v1`, apiKey: 'fixture', models: [model] }
    await Bun.write(join(home, 'agent/models.yml'), JSON.stringify({ providers: { fixture } }))
    const config = join(home, 'run-approval.yml')
    await Bun.write(config, JSON.stringify({ tools: { approvalMode: 'always-ask' } }))
    omp = await startOmp({ omp: process.env.OMPI_OMP, cwd, isolatedHome: home, model: 'fixture/local', extensions: [BRIDGE], args: ['--config', config] })
    const data = async (type: string, fields?: Frame) => {
      const reply = await omp!.request({ type, ...fields })
      expect(reply).toMatchObject({ success: true, command: type })
      return reply.data as Frame
    }
    await data('negotiate_protocol', { protocolVersion: 2 })
    const commands = SlashCommand.array().parse((await data('get_available_commands')).commands)
    const reload = commands.some(c => c.name === 'reload') ? '/reload' : '/reload-plugins'
    const refresh = async (message: string) => {
      expect(routeSlash(message, false, commands)).toEqual({ kind: 'send' })
      expect(await data('prompt', { message })).toMatchObject({ agentInvoked: false })
      expect(await omp!.bridge('hello')).toMatchObject({ ok: true })
    }
    await refresh(reload)
    await data('prompt', { message: 'Write a note' })
    const dialog = await omp.waitFor(f => f.method === 'select' || f.type === 'agent_end')
    expect(parseFrame(dialog)).toMatchObject({ type: 'dialog', method: 'select', options: expect.arrayContaining(['Deny']) })
    omp.send({ type: 'extension_ui_response', id: dialog.id, value: 'Deny' })
    await omp.waitFor(f => f.type === 'agent_end')
    expect(omp.frames.filter(f => f.type === 'extension_error')).toEqual([])
    expect(await Bun.file(join(cwd, 'denied.txt')).exists()).toBe(false)
    expect(calls).toBe(2)

    const { record } = await data('btw', { question: 'First?', inject: true })
    const first = await omp.waitFor(f => f.type === 'btw_record' && (f.record as Frame).status === 'complete')
    const initial = reduce(initialCore(), { type: 'frame', frame: parseFrame(first) }).state
    expect(initial.btw?.answer).toBe('First reply.')
    await refresh(reload === '/reload' ? '/reload keep' : reload)
    omp.frames.length = 0
    await data('btw', { question: 'Second?', recordId: (record as Frame).id, inject: true })
    const done = await omp.waitFor(f => f.type === 'btw_record' && ((f.record as Frame).followUps as Frame[])?.at(-1)?.status === 'complete')
    const { btw } = reduce(initial, { type: 'frame', frame: parseFrame(done) }).state
    expect(btw).toMatchObject({ question: 'Second?', answer: turns[3]!.content, status: 'complete' })
    expect(btw?.inject).toBe(done.inject)
    const history = SideHistory.parse(await data('get_btw_history'))
    expect(history.records[0]?.followUps).toMatchObject([{ question: 'Second?', answer: turns[3]!.content }])
    expect(calls).toBe(4)
  }
  finally {
    await omp?.close()
    server.stop(true)
    rmSync(home, { recursive: true, force: true })
  }
}, 45_000)
