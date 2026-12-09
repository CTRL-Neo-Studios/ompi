// Comments on a document artifact (plans/W14-artifacts.md §3.3). Kept as a log of events in the
// session folder, `.ompi/comments/<name>.jsonl`, which ompi and omp's comments tool (the bridge's
// `artifact_comments`) both append to: an appended line can't overwrite the other's.
// The bridge folds the same log for omp; keep `foldComments` and its copy there in step.

export type Author = 'user' | 'omp'

export type CommentEvent
  = | { type: 'thread', id: string, at: number, by: Author, quote: string, prefix: string, suffix: string, text: string }
    | { type: 'reply', id: string, at: number, by: Author, text: string }
    | { type: 'resolve' | 'reopen' | 'delete', id: string, at: number }

export interface CommentMessage {
  by: Author
  text: string
  at: number
}

/** A thread: on the words `quote` (with what came before and after them), or, with no quote, on
 *  the whole document. */
export interface Thread {
  id: string
  quote: string
  prefix: string
  suffix: string
  messages: CommentMessage[]
  resolved: boolean
}

/** The threads a log leaves, oldest first; deleted ones are gone. Bad lines are skipped. */
export function foldComments(log: string): Thread[] {
  const threads = new Map<string, Thread>()
  for (const line of log.split('\n')) {
    let e: CommentEvent
    try {
      e = JSON.parse(line) as CommentEvent
    }
    catch {
      continue
    }
    const t = threads.get(e.id)
    if (e.type === 'thread' && !t) threads.set(e.id, { id: e.id, quote: e.quote, prefix: e.prefix, suffix: e.suffix, messages: [{ by: e.by, text: e.text, at: e.at }], resolved: false })
    else if (e.type === 'reply' && t) t.messages.push({ by: e.by, text: e.text, at: e.at })
    else if (e.type === 'resolve' && t) t.resolved = true
    else if (e.type === 'reopen' && t) t.resolved = false
    else if (e.type === 'delete') threads.delete(e.id)
  }
  return [...threads.values()]
}

/** Characters kept either side of a thread's words, to tell repeats apart (W14 §6 (f)). */
const CONTEXT = 32

/** The anchor for a new thread on `text[from..to]`. */
export function anchorAt(text: string, from: number, to: number): Pick<Thread, 'quote' | 'prefix' | 'suffix'> {
  return { quote: text.slice(from, to), prefix: text.slice(Math.max(0, from - CONTEXT), from), suffix: text.slice(to, to + CONTEXT) }
}

/** How alike two strings are, by shared pairs of characters (Dice), 0 to 1. */
function alike(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0
  const pairs = new Map<string, number>()
  for (let i = 0; i < a.length - 1; i++) pairs.set(a.slice(i, i + 2), (pairs.get(a.slice(i, i + 2)) ?? 0) + 1)
  let both = 0
  for (let i = 0; i < b.length - 1; i++) {
    const n = pairs.get(b.slice(i, i + 2))
    if (n) {
      both++
      pairs.set(b.slice(i, i + 2), n - 1)
    }
  }
  return (2 * both) / (a.length + b.length - 2)
}

/** Near matches must be this alike (W14 §6 (f): a third of lost quotes came back at 0.8). */
const NEAR = 0.8
/** Past this size a document isn't searched for near matches, only exact ones. */
const NEAR_LIMIT = 200_000

/** Where a thread's words are in `text` now: exactly, the one whose surroundings fit best when
 *  they repeat, else the most alike stretch of the same length. Undefined when they are gone, and
 *  for a thread on the whole document. */
// ponytail: the near match scans every position, O(text × quote); fine to NEAR_LIMIT, an index of
// character pairs if long documents need it.
export function locate(text: string, t: Pick<Thread, 'quote' | 'prefix' | 'suffix'>): { from: number, to: number } | undefined {
  const { quote } = t
  if (!quote) return
  const hits: number[] = []
  for (let p = text.indexOf(quote); p >= 0; p = text.indexOf(quote, p + 1)) hits.push(p)
  const fit = (p: number) => alike(t.prefix, text.slice(Math.max(0, p - t.prefix.length), p)) + alike(t.suffix, text.slice(p + quote.length, p + quote.length + t.suffix.length))
  if (hits.length) {
    const best = hits.length === 1 ? hits[0]! : hits.reduce((a, b) => (fit(b) > fit(a) ? b : a))
    return { from: best, to: best + quote.length }
  }
  if (text.length > NEAR_LIMIT || quote.length < 4) return
  let best = -1
  let score = NEAR
  for (let p = 0; p + quote.length <= text.length; p++) {
    const s = alike(quote, text.slice(p, p + quote.length))
    if (s > score) {
      score = s
      best = p
    }
  }
  return best < 0 ? undefined : { from: best, to: best + quote.length }
}

/** A new thread's or reply's id: short, and unique within a document's log. */
export const commentId = () => Math.random().toString(36).slice(2, 10)

/** Threads still waiting for omp: open, and the user wrote last. */
export const waitingForOmp = (threads: readonly Thread[]) => threads.filter(t => !t.resolved && t.messages.at(-1)?.by === 'user')

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** What "Send to omp" sends: the threads, in words, and how to answer them. */
export function sendPrompt(url: string, title: string, threads: readonly Thread[]): string {
  const lines = threads.map(t => `- ${t.quote ? `On “${short(t.quote.replace(/\s+/g, ' '), 80)}”` : 'On the whole document'} [${t.id}]: ${t.messages.at(-1)!.text}`)
  return `${threads.length} ${threads.length === 1 ? 'comment' : 'comments'} on ${title} (${url}):\n\n${lines.join('\n')}\n\nAnswer each with the artifact_comments tool: change the document, reply, or both, and say in the reply what you changed.`
}

/** What "Have omp comment" sends. */
export const reviewPrompt = (url: string) => `Read ${url} and leave comments on it with the artifact_comments tool (op "add"), each quoting the exact words it is about. Don't change the document.`
