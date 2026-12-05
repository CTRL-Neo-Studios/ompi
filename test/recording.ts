/**
 * Scenario files: what the fake omp plays, and what recordings of real omp are saved as.
 *
 * One JSON object per line:
 *
 *   {"meta": {"omp": "19.4.4", "recorded": "...", "description": "...", "defaults": {...}}}
 *       First line. `defaults` maps a command type to a response template; commands of that
 *       type are answered at once whenever they arrive, outside the script.
 *   {"out": frame, "chunks"?: n}
 *       Write a frame to stdout. After protocol v2 is negotiated, frames larger than the ready
 *       frame's maxFrameBytes are sent as rpc_chunk sequences; `chunks` forces n chunks.
 *   {"expect": pattern, "timeout"?: ms}
 *       Wait for the next stdin frame and check that it contains `pattern` (deep subset match).
 *   {"reply": frame}
 *       Answer the last expected frame. The string "$id" becomes that frame's id, here and in
 *       later `out` frames (prompt_result carries the prompt's id).
 *   {"sleep": ms}     {"stderr": text}     {"raw": text}  (a stdout line written verbatim)
 *   {"exit": code}    exit now, as a crash would
 *   {"hang": true}    ignore stdin closing; the process never exits on its own
 *
 * When the script ends the fake stays up until stdin closes, then exits 0, and answers any
 * further command that has an id with an error response.
 */

export type Frame = Record<string, unknown>

export type Step
  = | { out: Frame, chunks?: number }
    | { expect: Frame, timeout?: number }
    | { reply: Frame }
    | { sleep: number }
    | { stderr: string }
    | { raw: string }
    | { exit: number }
    | { hang: boolean }

export interface Meta {
  omp?: string
  recorded?: string
  description?: string
  defaults?: Record<string, Frame>
}

export interface Scenario {
  meta: Meta
  steps: Step[]
}

const KINDS = ['out', 'expect', 'reply', 'sleep', 'stderr', 'raw', 'exit', 'hang'] as const

export function loadScenario(text: string): Scenario {
  const lines = text.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('//'))
  const meta: Meta = {}
  const steps: Step[] = []
  lines.forEach((line, i) => {
    const obj = JSON.parse(line) as Record<string, unknown>
    if ('meta' in obj) {
      if (i !== 0) throw new Error(`scenario line ${i + 1}: meta must be the first line`)
      Object.assign(meta, obj.meta)
      return
    }
    if (!KINDS.some(k => k in obj)) throw new Error(`scenario line ${i + 1}: unknown step ${line.slice(0, 80)}`)
    steps.push(obj as Step)
  })
  for (const s of steps) {
    if ('expect' in s && typeof s.expect.type === 'string' && meta.defaults?.[s.expect.type]) {
      throw new Error(`scenario expects ${s.expect.type}, which meta.defaults already answers`)
    }
  }
  return { meta, steps }
}

/** Deep subset match: every key in `pattern` is present in `value` with a matching value. */
export function matches(value: unknown, pattern: unknown): boolean {
  if (pattern === null || typeof pattern !== 'object') return value === pattern
  if (Array.isArray(pattern)) {
    return Array.isArray(value) && value.length === pattern.length && pattern.every((p, i) => matches(value[i], p))
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const v = value as Record<string, unknown>
  return Object.entries(pattern).every(([k, p]) => k in v && matches(v[k], p))
}

/** Replace the string "$id" anywhere in `frame` with `id`. */
export function substitute<T>(frame: T, id: string): T {
  if (frame === '$id') return id as T
  if (Array.isArray(frame)) return frame.map(f => substitute(f, id)) as T
  if (frame && typeof frame === 'object') {
    return Object.fromEntries(Object.entries(frame).map(([k, v]) => [k, substitute(v, id)])) as T
  }
  return frame
}

/** The frames a scenario writes to stdout, in order (replies with "$id" left as is). */
export function outputFrames(s: Scenario): Frame[] {
  return s.steps.flatMap((step) => {
    if ('out' in step) return [step.out]
    if ('reply' in step) return [step.reply]
    return []
  })
}
