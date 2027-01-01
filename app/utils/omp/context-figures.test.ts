import { expect, test } from 'bun:test'
import { contextFigures, RpcContext, BridgeContext } from './context-figures'
import { liveParts } from './live-line'
import { SessionState } from './schema'

const base = {
  sessionId: 's', model: { provider: 'p', id: 'm', contextWindow: 1000 },
  contextUsage: { tokens: 860, contextWindow: 1000, percent: 86 },
}
const totals = { contextWindow: 1000, usedTokens: 860, autoCompactBufferTokens: 200, freeTokens: 0 }
const legacy = { ...totals, categories: [{ label: 'Messages', tokens: 860 }] }
const rpc = RpcContext.parse({ ...totals, categories: [
  { id: 'skills', label: 'Skills', tokens: 60 },
  { id: 'assistant-thinking', label: 'Assistant Thinking', tokens: 500 },
  { id: 'tool-output', label: 'Tool Output', tokens: 300 },
] })
const modern = SessionState.parse({ ...base, compactionBoundaries: { thresholdPercent: 92.5, speculationPercent: 81 } })

test('a live warning and the attachment threshold use the state, without fetching totals', async () => {
  const calls: string[] = []
  const publicRead = async () => {
    calls.push('public')
    return rpc
  }
  const bridge = async () => {
    calls.push('bridge')
    return legacy
  }
  const enabled = contextFigures(modern, publicRead, bridge)
  const disabled = contextFigures(SessionState.parse({ ...base, compactionBoundaries: null }), publicRead, bridge)
  const line = (f: typeof enabled) => liveParts({ changed: 0, context: { percent: f.percent.value!, compactAt: f.threshold.value?.percent } })[0]?.text
  expect(line(enabled)).toBe('Context 86%, threshold 92.5%')
  expect(enabled.threshold.value?.tokens).toBe(925)
  expect(line(disabled)).toBe('Context 86%')
  expect(calls).toEqual([])
  await disabled.breakdown()
  expect(disabled.threshold.value).toBeUndefined()
  expect(calls).toEqual(['public'])
})

test('an older process shares one estimate, isolated from a new session of the same capacity', async () => {
  const delayed = Promise.withResolvers<typeof legacy>()
  let requests = 0
  const previous = contextFigures(SessionState.parse(base), async () => rpc, () => {
    requests++
    return delayed.promise
  })
  const both = Promise.all([previous.breakdown(), previous.breakdown()])
  const next = contextFigures(SessionState.parse({ ...base, sessionId: 'other' }), async () => rpc, async () => ({ ...legacy, autoCompactBufferTokens: 100 }))
  await next.breakdown()
  delayed.resolve(legacy)
  await both
  expect(requests).toBe(1)
  expect(previous.threshold.value).toEqual({ percent: 80, tokens: 800 })
  expect(next.threshold.value).toEqual({ percent: 90, tokens: 900 })
})

test('the per-tool rows must match both the window usage and the public tool total', async () => {
  const detail = { ...legacy, tools: [{ name: 'read', calls: 2, tokens: 300 }] }
  const f = contextFigures(modern, async () => rpc, async () => detail)
  const b = await f.breakdown()
  expect(b.categories.at(-1)).toEqual({ label: 'Messages', tokens: 800 })
  expect(await f.split(b)).toMatchObject({ output: 300, rest: 500, tools: detail.tools })
  detail.usedTokens++
  expect(await f.split(b)).toBeUndefined()
  detail.usedTokens--
  detail.tools[0]!.tokens--
  expect(await f.split(b)).toBeUndefined()
  expect(await f.output()).toBe(300)
})

test('an unavailable or malformed breakdown does not invent zero usage or a threshold', async () => {
  const f = contextFigures(SessionState.parse({ ...base, contextUsage: undefined }), async () => rpc, async () => BridgeContext.parse({ unavailable: 'no counts' }))
  await expect(f.breakdown()).rejects.toThrow('no counts')
  expect(f.percent.value).toBeUndefined()
  expect(f.used.value).toBeUndefined()
  expect(f.threshold.value).toBeUndefined()
  expect(RpcContext.safeParse({ ...totals, categories: [] }).success).toBe(false)
  expect(BridgeContext.safeParse({ categories: [] }).success).toBe(false)
  const noModel = contextFigures({ ...modern, model: undefined }, async () => rpc)
  expect(noModel.threshold.value).toBeUndefined()
  expect(noModel.available).toBe(false)
  const unknown = contextFigures({ ...modern, contextUsage: { ...base.contextUsage, contextWindow: 0 } }, async () => rpc)
  expect(unknown.used.value).toBe(860)
  expect(unknown.percent.value).toBeUndefined()
  expect(unknown.threshold.value).toBeUndefined()
})
