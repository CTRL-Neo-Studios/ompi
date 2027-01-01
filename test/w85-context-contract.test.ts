// OMPI_CONTRACT=1 OMPI_OMP=/path/to/omp bun test test/w85-context-contract.test.ts
import { expect, test } from 'bun:test'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BridgeContext, contextFigures, RpcContext } from '../app/utils/omp/context-figures'
import { SessionState } from '../app/utils/omp/schema'
import { BRIDGE, startOmp } from './omp-rpc'

test.skipIf(!process.env.OMPI_CONTRACT)('the running model sets the threshold and the bridge tool split fits the public totals', async () => {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'ompi-context-')))
  const cwd = mkdtempSync(join(home, 'project-'))
  const session = join(cwd, 'seed.jsonl')
  const model = { id: 'controlled', name: 'controlled', reasoning: false, input: ['text'], contextWindow: 65536, maxTokens: 2048 }
  const fixture = { api: 'openai-completions', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'fixture', models: [model, { ...model, id: 'wide', contextWindow: 200000 }] }
  const timestamp = new Date().toISOString()
  const message = (id: string, parentId: string | null, body: object) => ({ type: 'message', id, parentId, timestamp, message: { timestamp: Date.now(), ...body } })
  await Bun.write(join(home, 'agent/models.yml'), JSON.stringify({ providers: { fixture } }))
  await Bun.write(session, [
    { type: 'session', version: 3, id: Bun.randomUUIDv7(), timestamp, cwd },
    message('u', null, { role: 'user', content: 'Read the sample' }),
    message('a', 'u', { role: 'assistant', content: [{ type: 'toolCall', id: 'c', name: 'read', arguments: { path: 'sample' } }], api: 'openai-completions', provider: 'fixture', model: model.id, stopReason: 'toolUse', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } }),
    message('r', 'a', { role: 'toolResult', toolCallId: 'c', toolName: 'read', content: [{ type: 'text', text: 'example '.repeat(400) }], isError: false }),
  ].map(e => JSON.stringify(e)).join('\n') + '\n')
  const omp = await startOmp({ omp: process.env.OMPI_OMP, model: 'fixture/controlled', cwd, isolatedHome: home, extensions: [BRIDGE], args: ['--session', session] })
  try {
    const data = async (type: string, fields?: object) => {
      const result = await omp.request({ type, ...fields })
      expect(result).toMatchObject({ command: type, success: true })
      return result.data
    }
    await data('negotiate_protocol', { protocolVersion: 2 })
    const snapshot = async () => contextFigures(SessionState.parse(await data('get_state')),
      async () => RpcContext.parse(await data('get_context_breakdown')),
      async detail => BridgeContext.parse(await omp.bridge('context', { detail })))
    const f = await snapshot()
    const b = await f.breakdown()
    const split = await f.split(b)
    expect(split?.tools).toMatchObject([{ name: 'read', calls: 1 }])
    expect(split!.output + split!.rest).toBe(b.categories.find(c => c.label === 'Messages')?.tokens)
    if (!f.legacy) {
      expect(split!.output).toBe(b.toolOutput)
      expect(f.threshold.value?.tokens).toBe(b.contextWindow - b.autoCompactBufferTokens)
      await data('set_auto_compaction', { enabled: false })
      const off = await snapshot()
      expect(off.legacy).toBe(false)
      expect(off.threshold.value).toBeUndefined()
      await data('set_auto_compaction', { enabled: true })
      await data('set_model', { provider: 'fixture', modelId: 'wide' })
      expect((await snapshot()).threshold.value!.tokens).toBeGreaterThan(model.contextWindow)
    }
  }
  finally {
    await omp.close()
    rmSync(home, { recursive: true, force: true })
  }
}, 30_000)
