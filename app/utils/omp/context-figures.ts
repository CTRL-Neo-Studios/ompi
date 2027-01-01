import { computed, shallowRef } from 'vue'
import { z } from 'zod'
import type { SessionState } from './schema'
import { messagesSplit } from './sidebar'
import type { ContextBreakdown } from './types'

const count = z.number().int().nonnegative()
const category = z.object({ label: z.string(), tokens: count })
const totals = z.object({ contextWindow: count, usedTokens: count, autoCompactBufferTokens: count, freeTokens: count })
export const BridgeContext = totals.extend({
  categories: z.array(category),
  tools: z.array(z.object({ name: z.string(), tokens: count, calls: count })).optional(),
}).or(z.object({ unavailable: z.string() }))

// Keep Messages together (W83): the provider's thinking count isn't reliable enough to show separately.
const messages = ['user-messages', 'assistant-messages', 'assistant-thinking', 'tool-calls', 'tool-output']
export const RpcContext = totals.extend({ categories: z.array(category.extend({ id: z.string() })) })
  .refine(b => b.categories.reduce((sum, c) => sum + c.tokens, 0) === b.usedTokens)
  .transform((b): ContextBreakdown => {
    let tokens = 0
    let toolOutput: number | undefined
    const categories = []
    for (const c of b.categories) {
      if (messages.includes(c.id)) tokens += c.tokens
      else categories.push(c)
      if (c.id === 'tool-output') toolOutput = c.tokens
    }
    categories.push({ label: 'Messages', tokens })
    return { ...b, categories, toolOutput }
  })

/** One get_state snapshot. The three views share its threshold and, on older omp, a lazy bridge read.
 * A new snapshot has its own promises, so a late answer cannot populate the next session or model. */
export function contextFigures(info: SessionState, rpc: () => Promise<ContextBreakdown>, bridge?: (detail: boolean) => Promise<z.infer<typeof BridgeContext>>) {
  const boundary = info.compactionBoundaries
  const legacy = boundary === undefined
  const limit = info.contextUsage?.contextWindow ?? info.model?.contextWindow
  const capacity = limit && limit > 0 ? limit : undefined
  const available = !!info.model && !!capacity && (!legacy || !!bridge)
  const loaded = shallowRef<ContextBreakdown>()
  const used = computed(() => loaded.value?.usedTokens ?? info.contextUsage?.tokens)
  const percent = computed(() => capacity && used.value !== undefined ? Math.round(used.value / capacity * 100) : undefined)
  const threshold = computed(() => {
    if (!available || !capacity || boundary === null) return
    if (boundary) return { percent: Math.round(boundary.thresholdPercent * 10) / 10, tokens: Math.round(capacity * boundary.thresholdPercent / 100) }
    const keep = loaded.value?.autoCompactBufferTokens
    if (keep && keep < capacity) return { percent: Math.round((capacity - keep) / capacity * 100), tokens: capacity - keep }
  })

  let pending: Promise<ContextBreakdown> | undefined
  async function read() {
    if (!available) throw new Error('The context window is unknown.')
    const b = legacy ? await bridge!(false) : await rpc()
    if ('unavailable' in b) throw new Error(b.unavailable)
    if (b.contextWindow !== capacity) throw new Error('The context window changed.')
    loaded.value = b
    return b
  }
  function breakdown() {
    pending ??= read().catch((e: unknown) => {
      pending = undefined
      throw e
    })
    return pending
  }
  async function split(b: ContextBreakdown) {
    if (!bridge || (!legacy && !b.toolOutput)) return
    const detail = await bridge(true)
    if ('unavailable' in detail || detail.contextWindow !== b.contextWindow || detail.usedTokens !== b.usedTokens) return
    // The RPC scales categories to provider usage. Never put unscaled tool counts under a different total.
    if (legacy && detail.categories.find(c => c.label === 'Messages')?.tokens !== b.categories.find(c => c.label === 'Messages')?.tokens) return
    const parts = messagesSplit({ ...b, tools: detail.tools })
    if (legacy || parts?.output === b.toolOutput) return parts
  }
  async function output() {
    if (!legacy) return (await breakdown()).toolOutput
    const detail = await bridge!(true)
    if (!('unavailable' in detail) && detail.contextWindow === capacity) return messagesSplit(detail)?.output
  }
  return { capacity, used, percent, threshold, available, legacy, breakdown, split, output }
}
