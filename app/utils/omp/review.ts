// omp's review as data (plans/W17-review.md §3.1): what its reviewer agents reported through
// `yield`, read from the `job_result` entry omp saves when a `task` call's agents end (§6).
import { z } from 'zod'

export interface Finding {
  title: string
  body: string
  /** 0 blocks a release … 3 nice to have. */
  priority: number
  /** 0–1, how sure the reviewer is that it is a real bug. */
  confidence?: number
  file?: string
  lineStart?: number
  lineEnd?: number
}

export interface Reviewer {
  id: string
  /** omp's: completed, failed, aborted. */
  status: string
  verdict?: 'correct' | 'incorrect'
  explanation?: string
  confidence?: number
  findings: Finding[]
  /** What it answered when it reported no data (a model that didn't yield). */
  text?: string
  /** Why it gave up, when it did (an aborted `yield`'s error). */
  error?: string
}

export interface Review {
  reviewers: Reviewer[]
  /** Incorrect when any reviewer found it so; correct when every one that judged did. */
  verdict?: 'correct' | 'incorrect'
  /** The least sure reviewer's. */
  confidence?: number
  /** Every reviewer's findings, most serious first. */
  findings: Finding[]
}

// The last, whole yield has no `type`, an aborted one no `data`.
const Yield = z.object({ type: z.unknown().optional(), status: z.string().optional(), data: z.unknown().optional(), error: z.string().optional() })
const Progress = z.object({
  id: z.string(),
  agent: z.string().catch(''),
  status: z.string().catch(''),
  // Each yield is read on its own: one odd item must not hide the rest.
  extractedToolData: z.object({ yield: z.array(z.unknown()).catch([]) }).partial().optional().catch(undefined),
})

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
/** A priority as a number, from 1 or "P1". */
const priorityOf = (v: unknown): number => num(v) ?? Number(/^P?(\d)$/i.exec(String(v))?.[1] ?? 3)

function findingOf(v: unknown): Finding | undefined {
  if (!v || typeof v !== 'object') return undefined
  const f = v as Record<string, unknown>
  const title = str(f.title)
  if (!title) return undefined
  return { title, body: str(f.body) ?? '', priority: priorityOf(f.priority), confidence: num(f.confidence), file: str(f.file_path), lineStart: num(f.line_start), lineEnd: num(f.line_end) }
}

/** One reviewer's yields: sections (`type: ["findings"]`, `["overall_correctness"]`, …), and a
 *  last whole object (`type` not a list) repeating them, which wins where it has a field. */
function reviewerOf(p: z.infer<typeof Progress>, text: string | undefined): Reviewer {
  const fields: Record<string, unknown> = {}
  const sectionFindings: Finding[] = []
  let error: string | undefined
  let whole: Record<string, unknown> | undefined
  for (const raw of p.extractedToolData?.yield ?? []) {
    const y = Yield.safeParse(raw).data
    if (!y) continue
    if (y.status === 'aborted') {
      error = str(y.error) ?? error
      continue
    }
    if (!Array.isArray(y.type)) {
      if (y.data && typeof y.data === 'object') whole = y.data as Record<string, unknown>
      continue
    }
    for (const label of y.type) {
      if (label === 'findings') {
        const f = findingOf(y.data)
        if (f) sectionFindings.push(f)
      }
      else if (typeof label === 'string') fields[label] = y.data
    }
  }
  const pick = (k: string) => whole?.[k] ?? fields[k]
  const verdict = pick('overall_correctness')
  const wholeFindings = Array.isArray(whole?.findings) ? whole.findings.map(findingOf).filter(f => !!f) : []
  const findings = wholeFindings.length ? wholeFindings : sectionFindings
  const judged = verdict === 'correct' || verdict === 'incorrect'
  return {
    id: p.id,
    status: p.status,
    verdict: judged ? verdict : undefined,
    explanation: str(pick('explanation')),
    confidence: num(pick('confidence')),
    findings,
    text: judged || findings.length || error ? undefined : text,
    error,
  }
}

/** The review a `task` call's agents made, when any is omp's `reviewer`; `outputs` holds each
 *  agent's answer as text, for one that reported no data. */
export function reviewOf(progress: readonly unknown[], outputs: ReadonlyMap<string, string> = new Map()): Review | undefined {
  const rows = progress.flatMap((p) => {
    const r = Progress.safeParse(p)
    return r.success && r.data.agent === 'reviewer' ? [r.data] : []
  })
  if (!rows.length) return undefined
  const reviewers = rows.map(p => reviewerOf(p, outputs.get(p.id)))
  const judged = reviewers.filter(r => r.verdict)
  const verdict = judged.some(r => r.verdict === 'incorrect') ? 'incorrect' : judged.length ? 'correct' : undefined
  const sure = judged.map(r => r.confidence).filter(c => c !== undefined)
  const findings = reviewers.flatMap(r => r.findings).sort((a, b) => a.priority - b.priority || (b.confidence ?? 0) - (a.confidence ?? 0))
  return { reviewers, verdict, confidence: sure.length ? Math.min(...sure) : undefined, findings }
}

/** Each agent's answer in omp's `<task-result id="…"><output>…</output>` envelopes, as `wait`
 *  and a background job's result carry them. */
export function taskOutputs(text: string, into = new Map<string, string>()): Map<string, string> {
  for (const m of text.matchAll(/<task-result id="([^"]+)"[^>]*>\s*<output>\n?([\s\S]*?)\n?<\/output>/g)) into.set(m[1]!, m[2]!.trim())
  return into
}

/** Where a finding is: `file`, `file:4` or `file:4-9`. */
export function findingPlace(f: Finding): string | undefined {
  if (!f.file) return undefined
  if (f.lineStart === undefined) return f.file
  return f.lineEnd !== undefined && f.lineEnd !== f.lineStart ? `${f.file}:${f.lineStart}-${f.lineEnd}` : `${f.file}:${f.lineStart}`
}

/** The review's head: "Found problems · 2 findings · 100% sure", "Looks correct · 82% sure". */
export function reviewHead(r: Review): { verdict: string, rest: string } {
  const verdict = r.verdict === 'incorrect' ? 'Found problems' : r.verdict === 'correct' ? 'Looks correct' : 'No verdict'
  const n = r.findings.length
  const parts = [n ? `${n} ${n === 1 ? 'finding' : 'findings'}` : '', r.confidence !== undefined ? `${Math.round(r.confidence * 100)}% sure` : '']
  return { verdict, rest: parts.filter(Boolean).join(' · ') }
}

/** `/review`'s first words for another of the project's repositories (plans/W66 §6): omp reviews
 *  the folder a leading path names (since 19.4), quoted for spaces; the findings are asked for by
 *  whole path, as ompi places a relative one in the session's folder.
 *  shortcut: a reviewer that still answers relative paths opens them in the session's folder; read
 *  the reviewed folder from the request if that happens. */
export const reviewArgs = (root: string | undefined): string => (root ? `"${root}" Name each finding's file by its absolute path.` : '')

/** What Fix this and Fix these… send omp (plans/W17-review.md §3.3): each finding as the
 *  reviewer wrote it, with its place, so omp can find and change the lines. */
export function fixPrompt(findings: readonly Finding[]): string {
  const one = (f: Finding) => `[P${f.priority}] ${f.title}${findingPlace(f) ? ` (${findingPlace(f)})` : ''}${f.body ? `\n${f.body}` : ''}`
  if (findings.length === 1) return `Fix this finding from the review:\n\n${one(findings[0]!)}`
  return `Fix these findings from the review:\n\n${findings.map((f, i) => `${i + 1}. ${one(f).replace(/\n/g, '\n   ')}`).join('\n\n')}`
}
