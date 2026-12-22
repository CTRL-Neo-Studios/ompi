import type { ModelOverride, ModelWindow } from './omp/model-context'
import type { SessionState } from './omp/schema'

export type WindowMode = 'inherit' | 'fixed' | 'paired'

interface WindowDraft {
  value?: ModelWindow
  standardError?: string
  extendedError?: string
}

function countError(text: string, ceiling?: number) {
  const count = Number(text)
  if (!/^\d+$/.test(text.trim()) || !Number.isSafeInteger(count) || count <= 0) return 'Enter a positive whole token count.'
  if (ceiling !== undefined && count > ceiling) return `The input ceiling is ${ceiling.toLocaleString()} tokens.`
}

export function windowDraft(mode: WindowMode, standard: string, extended: string, saved: ModelOverride): WindowDraft {
  if (mode === 'inherit') return { value: {} }
  const standardError = countError(standard, saved.ceiling)
  if (standardError) return { standardError }
  const contextWindow = Number(standard)
  if (mode === 'fixed') {
    // omp merges wildcard fields independently. Omitting max does not remove an inherited tier.
    const max = saved.inherited.maxContextWindow
    if (max && contextWindow < max) return { standardError: `A matching rule still allows ${max.toLocaleString()} extended tokens. Choose at least that many or set both tiers.` }
    return { value: { contextWindow } }
  }
  const extendedError = countError(extended, saved.ceiling)
  if (extendedError) return { extendedError }
  const maxContextWindow = Number(extended)
  if (maxContextWindow <= contextWindow) return { extendedError: 'Extended input must exceed standard input.' }
  return { value: { contextWindow, maxContextWindow } }
}

function tier(exact: ModelWindow, inherited: ModelWindow, extended?: boolean) {
  const standard = exact.contextWindow ?? inherited.contextWindow
  const max = exact.maxContextWindow ?? inherited.maxContextWindow
  if (!max || (standard && standard >= max)) return standard
  if (extended === undefined) return
  return extended ? max : standard
}

export function shrinkWarning(draft: ModelWindow, saved: ModelOverride, sessions: SessionState[]) {
  let peak = 0
  let unknown = false
  for (const s of sessions) {
    const used = s.contextUsage?.tokens
    const limit = tier(draft, saved.inherited, s.extendedContextEnabled)
    if (used === undefined || limit === undefined) unknown = true
    else if (used > Math.min(limit, saved.ceiling ?? Infinity)) peak = Math.max(peak, used)
  }
  if (peak) return `An open conversation already uses ${peak.toLocaleString()} tokens, more than the new input limit. omp may compact sooner.`
  if (unknown) return 'The new limit may not fit an open conversation. omp may compact sooner.'
}

export function windowStatus(saved: ModelOverride, effective?: number, extended?: boolean, catalog?: number) {
  if (!effective) return
  const configured = tier(saved.exact, saved.inherited, extended)
  // Without a policy readout, only a standard tier over the ceiling proves both are clamped.
  if (saved.ceiling === effective && (configured ?? tier(saved.exact, saved.inherited, false) ?? 0) > effective) return 'Clamped'
  const expected = configured ?? catalog
  if (!expected || expected === effective) return
  // A model-specific compaction rule can opt into the larger tier even with the default off.
  if (tier(saved.exact, saved.inherited, true) === effective || (extended === undefined && tier(saved.exact, saved.inherited, false) === effective)) return
  return 'Reopen required'
}
