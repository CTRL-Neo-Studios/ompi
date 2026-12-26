export interface AttachmentPolicy {
  /** Per file, in MiB. Zero removes only the user's size limit. */
  limit: 0 | 5 | 10 | 25 | 50
  include: 'always' | 'auto' | 'preview'
  overflow: 'ask' | 'progressive' | 'refuse'
}

export interface FileInfo {
  path: string
  kind: 'text' | 'native' | 'binary' | 'over'
  size: number
  stamp: string
  tokens: number
}

type Mode = 'full' | 'preview' | 'progressive'
interface Decision {
  action: 'native' | Mode | 'ask' | 'hold'
  reason?: string
  choices: Mode[]
  tokens: number
  overLimit: boolean
}

const MiB = 1024 * 1024
const rangeBytes = 8192

/** Draft includes other inputs such as native media. Available is the remaining input window.
 *  Estimate the chosen request, or the requested contents before any fallback for Ask/Hold. */
export function decideAttachments(
  policy: AttachmentPolicy,
  files: readonly FileInfo[],
  budget: { available?: number, draft: number, progressive: boolean, uncertain: boolean },
): Decision {
  let full = budget.draft
  let bounded = budget.draft
  let bytes = 0
  let large = false
  let hasTail = false
  let overLimit = false
  let binary = false
  for (const file of files) {
    if (file.kind === 'native') continue
    if (file.kind === 'binary') {
      binary = true
      continue
    }
    overLimit ||= file.kind === 'over' || (policy.limit !== 0 && file.size > policy.limit * MiB)
    large ||= file.size > 5 * MiB
    hasTail ||= file.size > rangeBytes
    bytes += file.size
    const text = Math.max(1, file.tokens)
    full += 128 + text
    // Matches inspectDocuments: one token per three bytes, plus a header for every file.
    bounded += 128 + (file.size > rangeBytes ? Math.min(text, Math.ceil(rangeBytes / 3)) : text)
  }

  const preview = policy.include === 'preview'
  const result = (action: Decision['action'], reason?: string, choices: Mode[] = []): Decision => ({
    action, reason, choices, overLimit, tokens: preview || action === 'progressive' ? bounded : full,
  })
  if (overLimit) return result('hold', 'A file exceeds the per-file limit. Remove it or change the limit.')
  if (binary) return result('hold', 'An attachment is binary or not valid UTF-8 text. Remove it to send.')
  if (full === budget.draft) return result('native')

  const available = budget.available ?? Infinity
  const uncertain = budget.uncertain || budget.available === undefined
  const refuse = policy.include === 'auto' && policy.overflow === 'refuse'
  const unknown = 'The remaining input or the cost of other attachments is uncertain.'
  const transport = bytes > 16 * MiB
  const fits = !transport && full <= available
  const overflow = transport ? 'Full text exceeds the 16 MiB combined transfer limit.' : 'Full contents exceed the remaining input.'

  if (!preview && !fits && (policy.include === 'always' || refuse || !hasTail)) return result('hold', overflow)
  if (refuse && uncertain) return result('hold', unknown)
  if (bounded > available) return result('hold', 'Even the first 8 KiB per file would exceed the remaining input.')
  if (preview) return uncertain ? result('ask', unknown, ['preview']) : result('preview')
  if (!uncertain && fits && !large) return result('full')
  if (!uncertain && !fits && policy.overflow === 'progressive' && budget.progressive) return result('progressive')

  const reasons: string[] = []
  const choices: Mode[] = []
  if (fits) {
    choices.push('full')
    if (large) reasons.push('Confirm sending files over 5 MiB in full.')
  }
  else reasons.push(overflow)
  if (uncertain) reasons.push(unknown)
  if (policy.include === 'auto' && !refuse && hasTail) {
    if (budget.progressive) choices.push('progressive')
    else reasons.push('Progressive reading is unavailable for this session.')
    choices.push('preview')
  }
  return result('ask', reasons.join(' '), choices)
}
