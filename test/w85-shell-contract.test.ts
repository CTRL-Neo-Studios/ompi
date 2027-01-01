// OMPI_CONTRACT=1 OMPI_OMP=/path/to/omp bun test test/w85-shell-contract.test.ts
import { expect, test } from 'bun:test'
import { mkdtempSync, realpathSync, rmSync, watch } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EntriesPage, parseEntries } from '../app/utils/omp/schema'
import { buildItems, buildTree } from '../app/utils/omp/transcript'
import { type OmpProcess, startOmp } from './omp-rpc'
import type { Frame } from './recording'

const bin = process.env.OMPI_OMP ?? 'omp'

test.skipIf(!process.env.OMPI_CONTRACT)('shell logs stay with their own rows; !! is saved but absent from the next request', async () => {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'ompi-shell-')))
  const cwd = mkdtempSync(join(home, 'project-'))
  const requests: string[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(req) {
      if (new URL(req.url).pathname !== '/v1/chat/completions') return new Response(null, { status: 404 })
      requests.push(await req.text())
      const chunk = { choices: [{ index: 0, delta: { role: 'assistant', content: 'Done' }, finish_reason: 'stop' }] }
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  const start = (...args: string[]) => startOmp({ omp: bin, model: 'fixture/local', isolatedHome: home, cwd, args })
  let omp: OmpProcess | undefined
  const data = async (type: string, fields?: Frame) => {
    const reply = await omp!.request({ type, ...fields })
    expect(reply).toMatchObject({ success: true, command: type })
    return reply.data as Frame
  }
  const rows = async () => {
    const page = EntriesPage.parse(await data('get_entries'))
    return buildItems(buildTree(parseEntries(page.entries)), page.leafId).flatMap(i => i.kind === 'event' && i.shell ? [i.shell] : [])
  }
  try {
    const version = Bun.spawnSync([bin, '--version'], { cwd, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: home, USERPROFILE: home, PI_CODING_AGENT_DIR: join(home, 'agent') } })
    expect(version.exitCode).toBe(0)
    const logs = Bun.semver.satisfies(version.stdout.toString().trim().replace(/^omp\//, ''), '>=19.8.13')
    const model = { id: 'local', name: 'local', reasoning: false, input: ['text'], contextWindow: 65536, maxTokens: 2048 }
    const fixture = { api: 'openai-completions', baseUrl: `http://127.0.0.1:${server.port}/v1`, apiKey: 'fixture', models: [model] }
    await Bun.write(join(home, 'agent/models.yml'), JSON.stringify({ providers: { fixture } }))
    omp = await start()
    expect(omp.ready.supportsBashExcludeFromContext).toBe(true)
    await data('negotiate_protocol', { protocolVersion: 2 })
    await data('bash', { command: 'echo public-marker' })
    await data('bash', { command: 'echo private-marker; exit 4', excludeFromContext: true })
    const file = String((await data('get_state')).sessionFile)
    const ids: unknown[] = []
    for (const marker of ['first', 'second']) {
      const full = `${marker}-preview\n${'line\n'.repeat(30000)}${marker}\n${'line\n'.repeat(30000)}`
      await Bun.write(join(cwd, 'output.txt'), full)
      const reply = await data('bash', { command: 'cat output.txt', excludeFromContext: marker === 'second' })
      expect(reply.truncated).toBe(true)
      if (logs) {
        expect(reply.artifactId).toBeString()
        expect(await Bun.file(join(file.replace(/\.jsonl$/, ''), 'local', `${reply.artifactId}.log`)).text()).toBe(full)
        ids.push(reply.artifactId)
      }
    }
    if (logs) expect(ids[0]).not.toBe(ids[1])
    const started = Promise.withResolvers<undefined>()
    const watcher = watch(cwd, (_, name) => {
      if (name === 'started') started.resolve(undefined)
    })
    try {
      const running = data('bash', { command: 'echo ready > started; sleep 8' })
      await Promise.race([started.promise, running.then(() => {
        throw new Error('command completed before Stop')
      })])
      await data('abort_bash')
      await running
    }
    finally { watcher.close() }
    const live = await rows()
    expect(live).toMatchObject([
      { output: 'public-marker\n', exitCode: 0, truncated: false },
      { output: 'private-marker\n', exitCode: 4, excluded: true },
      { truncated: true, excluded: false }, { truncated: true, excluded: true },
      { cancelled: true },
    ])
    if (logs) expect(live.slice(2, 4).map(run => run.artifactId)).toEqual(ids)
    await data('prompt', { message: 'Finish' })
    await omp.waitFor(f => f.type === 'agent_end')
    const sent = requests.join('')
    expect(sent).toContain('public-marker')
    expect(sent).toContain('first-preview')
    expect(sent).not.toContain('private-marker')
    expect(sent).not.toContain('second-preview')
    await omp.close()
    omp = await start('--resume', file)
    expect(await rows()).toEqual(live)
  }
  finally {
    await omp?.close()
    server.stop(true)
    rmSync(home, { recursive: true, force: true })
  }
}, 60_000)
