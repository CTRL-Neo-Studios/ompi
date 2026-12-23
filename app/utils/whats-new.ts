// What came while the user was away from a session (plans/W79-whats-new-and-quick-looks.md §2):
// where it starts, and with several replies what they add up to. Counted from what omp recorded,
// as a turn's own line is. Pure; `useWhatsNew` keeps when the user left.
import { reviewChecks } from './omp/checks'
import { reviewFiles, reviewSteps } from './omp/insights'
import { groupItems } from './omp/transcript'
import type { Item } from './omp/transcript'

/** Where the conversation stood when the user left: its last entry (none yet: undefined). */
export interface Left { after?: string, at: number }
export interface WhatsNew {
  /** The block the line stands above, and its first entry. */
  group: string
  entryId: string
  /** When the user left. */
  since: number
  replies: number
  files: number
  /** The check that matters most: a failure if there is one. */
  check?: string
  /** The user has been at the line. */
  seen: boolean
}

/** A glance at another window isn't leaving. */
export const AWAY_MS = 60_000

/** What came after `left`, if anything did that is worth a line: a reply that ended, or a question.
 *  `working`: the last reply is still under way. */
export function whatsNew(items: readonly Item[], left: Left, working: boolean, asked: boolean): WhatsNew | undefined {
  const last = left.after === undefined ? -1 : items.findLastIndex(i => i.entryId === left.after)
  // Rewound, or on another branch: what was read last isn't here.
  if (left.after !== undefined && last < 0) return
  // A reply under way when the user left counts whole: the line goes above it. Their own
  // message, or a loop's, isn't news.
  const groups = groupItems(items).filter(g => g.role !== 'user' && g.start + g.steps.length - 1 > last)
  const first = groups[0]
  if (!first) return
  const ended = groups.filter(g => reviewSteps(items, g) && !(working && g.start + g.steps.length === items.length))
  if (!ended.length && !asked) return
  const steps = ended.length > 1 ? items.slice(first.start) : []
  const check = reviewChecks(steps)[0]
  return {
    group: first.id,
    entryId: first.steps[0]!.entryId,
    since: left.at,
    replies: ended.length,
    files: reviewFiles(steps).length,
    ...(check && !check.stale ? { check: `${check.name} ${check.ok ? 'passed' : 'failed'}` } : {}),
    seen: false,
  }
}

const many = (n: number, one: string) => `${n} ${n === 1 ? one : one === 'reply' ? 'replies' : `${one}s`}`
/** "New since 14:32", with the day if it isn't today's. */
export function sinceLabel(since: number, now = Date.now()): string {
  const d = new Date(since)
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return `New since ${d.toDateString() === new Date(now).toDateString() ? '' : `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}, `}${time}`
}
/** The line: one reply says the rest itself. */
export const newLine = (n: WhatsNew, now?: number): string => [
  sinceLabel(n.since, now),
  ...(n.replies > 1 ? [many(n.replies, 'reply'), ...(n.files ? [`${many(n.files, 'file')} changed`] : []), ...(n.check ? [n.check] : [])] : []),
].join(' · ')
