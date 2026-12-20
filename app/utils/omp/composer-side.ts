// The empty composer's side turns (plans/W35-empty-composer.md): omp's suggestion of the user's
// next message and its recap after a pause. omp journals each reply in the session file as a
// `model_usage` entry, by purpose, on the branch; what stands since the conversation's last
// message is current, so a reload or a resume finds it again, and the next message retires it.
import type { Entry } from './schema'

/** omp's purposes for the two side turns. */
export const SUGGESTION = 'composer-prediction'
export const RECAP = 'recap'

/** What omp's prompt asks for when the model has no confident guess. */
const SKIP = 'NO_PREDICTION'
/** Longer replies ramble; not a message the user would type (omp's limit). */
const MAX_LENGTH = 500
/** One pair of quotes or backticks around the whole reply. */
const WRAPPING_QUOTES = /^(?:"([^"]*)"|“([^“”]*)”|`([^`]*)`)$/
/** A secret's placeholder (`$$SEC1$$`): never offered as text to send. */
const SECRET = /\$\$[A-Z]+\d+\$\$/
// eslint-disable-next-line no-control-regex -- control characters are what it removes
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F]/g

/** A suggestion reply as the one line the composer offers, or undefined when the model skipped,
 *  rambled or gave nothing usable (omp's `parseComposerPrediction`). */
export function parseSuggestion(reply: string): string | undefined {
  let text = reply.replace(CONTROL, '').replace(/\s+/g, ' ').trim()
  const quoted = WRAPPING_QUOTES.exec(text)
  if (quoted) text = (quoted[1] ?? quoted[2] ?? quoted[3] ?? '').trim()
  if (!text || text.includes(SKIP) || text.length > MAX_LENGTH || SECRET.test(text)) return undefined
  return text
}

export interface SideReplies {
  /** The conversation's last message, which the replies answer; undefined before any. */
  anchor?: string
  /** A completed answer, not an interrupt, failure or unfinished tool batch. */
  waiting: boolean
  /** A suggestion was asked for since that message (offered or not), so it isn't asked again. */
  asked: boolean
  suggestion?: string
  recap?: string
}

/** The side replies that stand on `path`: those after its last message, the newest of each. A
 *  compaction or a branch summary ends the search, as a message does. */
export function sideReplies(path: readonly Entry[]): SideReplies {
  const out: SideReplies = { waiting: false, asked: false }
  for (let i = path.length - 1; i >= 0; i--) {
    const e = path[i]!
    if (e.type === 'message') {
      out.anchor = e.id
      out.waiting = e.message.role === 'assistant' && (!e.message.stopReason || e.message.stopReason === 'stop')
        && !e.message.content.some(b => b.type === 'toolCall')
      return out
    }
    if (e.type === 'compaction' || e.type === 'branch_summary') return out
    if (e.type !== 'other' || !e.side) continue
    if (e.side.purpose === SUGGESTION && !out.asked) {
      out.asked = true
      out.suggestion = parseSuggestion(e.side.reply)
    }
    else if (e.side.purpose === RECAP && out.recap === undefined) out.recap = e.side.reply.trim() || undefined
  }
  return out
}

/** ↑ and ↓ through earlier prompts, newest first (W35 §3.2). `at` is the prompt shown, -1 for
 *  none; undefined when the key goes nowhere (past the oldest, or down from none). */
export function recallStep(prompts: readonly string[], at: number, key: 'ArrowUp' | 'ArrowDown'): { at: number, text: string } | undefined {
  const next = key === 'ArrowUp' ? at + 1 : at - 1
  if (next < -1 || next >= prompts.length || (key === 'ArrowDown' && at < 0)) return undefined
  return { at: next, text: next < 0 ? '' : prompts[next]! }
}
