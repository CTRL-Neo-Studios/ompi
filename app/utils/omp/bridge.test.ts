// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { createBridge } from './bridge'

/** A fake omp: decodes each `/ompi <payload>` prompt and answers through `onNotify`. */
function fakeOmp(answer: (req: Record<string, unknown>) => object) {
  const sent: Record<string, unknown>[] = []
  const bridge = createBridge(async (message) => {
    const req = JSON.parse(Buffer.from(message.replace(/^\/ompi /, ''), 'base64url').toString('utf8'))
    sent.push(req)
    queueMicrotask(() => bridge.onNotify(`ompi:${JSON.stringify({ req: req.req, ...answer(req) })}`))
  })
  return { bridge, sent }
}

describe('bridge client', () => {
  test('each reply resolves its own request, even with large args', async () => {
    const { bridge, sent } = fakeOmp(req => ({ ok: true, echo: String(req.op) }))
    const big = 'é'.repeat(600_000) // 1.2 MB of UTF-8: spreading that many bytes into one call throws RangeError
    const [a, b] = await Promise.all([
      bridge.call('editAssistant', { texts: [big] }, z.object({ echo: z.string() })),
      bridge.call('hello', {}, z.object({ echo: z.string() })),
    ])
    expect([a.echo, b.echo]).toEqual(['editAssistant', 'hello'])
    expect((sent[0]!.texts as string[])[0]).toBe(big)
  })

  test('an error reply rejects with the bridge error', async () => {
    const { bridge } = fakeOmp(() => ({ ok: false, error: 'no live main session' }))
    await expect(bridge.call('plan.enter', {}, z.object({}))).rejects.toThrow('no live main session')
  })

  test('other notify messages are not bridge replies', () => {
    expect(createBridge(async () => {}).onNotify('MCP server mounted')).toBe(false)
  })

  test('a call settles at its timeout even when sending the prompt never returns', async () => {
    const bridge = createBridge(() => new Promise(() => {}), { timeoutMs: 50 })
    await expect(bridge.call('hello', {}, z.object({}))).rejects.toThrow('omp didn\'t answer the hello request.')
  })

  test('a failed send rejects at once, and a session that is not running throws inside the call', async () => {
    const failing = createBridge(async () => {
      throw new Error('session process has exited')
    }, { timeoutMs: 10_000 })
    await expect(failing.call('hello', {}, z.object({}))).rejects.toThrow('session process has exited')
    const throwing = createBridge(() => {
      throw new Error('This session isn\'t running.')
    })
    await expect(throwing.call('hello', {}, z.object({}))).rejects.toThrow('isn\'t running')
  })

  test('a malformed reply is swallowed, not thrown', () => {
    expect(createBridge(async () => {}).onNotify('ompi:{not json')).toBe(true)
  })
})
