// OMPI_CONTRACT=1 bun test test/artifact-comments-contract.test.ts
import { expect, test } from 'bun:test'
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BRIDGE, type OmpProcess, startOmp } from './omp-rpc'
import type { Frame } from './recording'

test.skipIf(!process.env.OMPI_CONTRACT)('nested comments stay on the right document; links cannot escape the session', async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'ompi-artifact-comments-')))
  const cwd = mkdtempSync(join(home, 'project-'))
  const calls: { name: string, args: object }[] = []
  let seq = 0
  let messages: Frame[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(req) {
      if (new URL(req.url).pathname !== '/v1/chat/completions' || req.method !== 'POST') return new Response(null, { status: 404 })
      messages = (await req.json() as { messages: Frame[] }).messages
      const call = calls.shift()
      const delta = call
        ? { tool_calls: [{ index: 0, id: `call_${++seq}`, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } }] }
        : { content: 'Done' }
      const chunk = (delta: object, finish_reason: string | null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`
      return new Response(chunk({ role: 'assistant', ...delta }, null) + chunk({}, call ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  let omp: OmpProcess | undefined
  try {
    const fixture = {
      api: 'openai-completions', baseUrl: `http://127.0.0.1:${server.port}/v1`, apiKey: 'fixture',
      models: [{ id: 'controlled', name: 'controlled', reasoning: false, input: ['text'], contextWindow: 65536, maxTokens: 2048 }],
    }
    await Bun.write(join(home, 'agent/models.yml'), JSON.stringify({ providers: { fixture } }))
    omp = await startOmp({ omp: process.env.OMPI_OMP, model: 'fixture/controlled', isolatedHome: home, cwd, extensions: [BRIDGE], args: ['--auto-approve'] })
    const turn = async (session: OmpProcess, message: string) => {
      const start = session.frames.length
      expect(await session.request({ type: 'prompt', message })).toMatchObject({ success: true })
      await session.waitFor(f => f.type === 'agent_end' && session.frames.indexOf(f) >= start)
      return session.frames.slice(start).filter(f => f.type === 'tool_execution_end')
    }
    const name = 'Research/雪 1/notes.md'
    const artifact = `local://artifacts/${name}`
    const flat = 'local://artifacts/notes.md'
    calls.push(
      { name: 'write', args: { path: flat, content: 'root' } },
      { name: 'write', args: { path: artifact, content: 'nested' } },
      { name: 'artifact_comments', args: { op: 'add', artifact: flat, text: 'flat only' } },
      { name: 'artifact_comments', args: { op: 'add', artifact, quote: 'nested', text: 'nested only' } },
    )
    expect((await turn(omp, 'create')).map(f => f.isError)).toEqual([false, false, false, false])
    const { sessionFile } = (await omp.request({ type: 'get_state' })).data as { sessionFile: string }
    const folder = sessionFile.replace(/\.jsonl$/, '')
    const comments = join(folder, '.ompi/nested-comments')
    const log = Bun.file(join(comments, 'Research.dir/雪 1.dir/notes.md.jsonl'))
    const { id } = await log.json() as { id: string }
    const outside = join(home, 'outside')
    mkdirSync(outside)
    symlinkSync(outside, join(comments, 'Linked.dir'), 'junction')
    symlinkSync(outside, join(folder, 'local/artifacts/Link'), 'junction')
    await Bun.write(join(outside, 'notes.md'), 'outside')
    linkSync(join(outside, 'notes.md'), join(comments, 'Research.dir/雪 1.dir/shared.md.jsonl'))
    calls.push(
      { name: 'artifact_comments', args: { op: 'reply', artifact, id, text: 'answer' } },
      { name: 'artifact_comments', args: { op: 'list', artifact: flat } },
      { name: 'write', args: { path: 'local://artifacts/Linked/notes.md', content: 'safe' } },
      { name: 'write', args: { path: 'local://artifacts/Research/雪 1/shared.md', content: 'other' } },
      ...['Linked/notes.md', 'Link/notes.md', 'Research/雪 1/shared.md', 'Research/../notes.md', 'Research\\notes.md'].map(path => ({ name: 'artifact_comments', args: { op: 'add', artifact: `local://artifacts/${path}`, text: 'refuse' } })),
    )
    expect(await omp.bridge('artifacts.edited', { names: [name], moves: [{ from: 'Original', to: 'Research' }] })).toMatchObject({ ok: true })
    const results = await turn(omp, 'review')
    expect(results.map(f => f.isError)).toEqual([false, false, false, false, true, true, true, true, true])
    expect(await log.text()).toContain('answer')
    expect(JSON.stringify(results[1]!.result)).toContain('flat only')
    expect(JSON.stringify(results[1]!.result)).not.toContain('nested only')
    expect(await Bun.file(join(outside, 'notes.md.jsonl')).exists()).toBe(false)
    expect(await Bun.file(join(outside, 'notes.md')).text()).toBe('outside')
    const sent = JSON.stringify(messages)
    expect(sent).toContain('local://artifacts/Original → local://artifacts/Research')
    expect(sent).toContain(`The user edited ${artifact}`)
  }
  finally {
    await omp?.close()
    server.stop(true)
    rmSync(home, { recursive: true, force: true })
  }
}, 30_000)
