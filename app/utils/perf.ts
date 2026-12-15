// Dev/perf probe (plans/PERFORMANCE.md M0). Off unless enabled; every export is a no-op then.
// Contract used by the rest of the app: `perfSpan` only. The probe itself fills in the rest.

let enabled = false

export function enablePerf(): void {
  enabled = true
}

/** Omit User Timing entries for a memory control run, without disabling the workload. */
export const perfEnabled = (): boolean => enabled && !perfOff('spans')

declare global {
  interface Window {
    /** The probe's in-page API (`utils/perf/probe`), present while it is on. */
    __ompiPerf?: unknown
    /** The kill-switches turned on (M2), for code that a stylesheet can't switch off. */
    __ompiPerfOff?: string[]
  }
}

/** Whether kill-switch `name` is on: JS-driven work (the field's loop, the rim write) checks this. */
export const perfOff = (name: string): boolean => enabled && !!window.__ompiPerfOff?.includes(name)

/** Time `fn` as a User Timing measure named `name` when the probe is on. Promises are timed to
 *  settlement. Returns what `fn` returns. */
export function perfSpan<T>(name: string, fn: () => T): T {
  if (!perfEnabled()) return fn()
  const start = performance.now()
  const out = fn()
  const end = () => performance.measure(name, { start, end: performance.now() })
  if (out instanceof Promise) return out.finally(end) as T
  end()
  return out
}

const NO_SPAN = { end: () => {} }
/** comark's parse phases (`comark:tokenize`, `comark:nodes`, `comark:post:shiki`…) as measures
 *  when the probe is on, for its long-frame trace. comark takes it as its `tracer` option. */
export const perfTracer = {
  startSpan(name: string) {
    if (!perfEnabled()) return NO_SPAN
    const start = performance.now()
    return { end: () => void performance.measure(name, { start, end: performance.now() }) }
  },
  startActiveSpan<T>(name: string, ...rest: unknown[]): T {
    return (rest.at(-1) as (span: { end: () => void }) => T)(this.startSpan(name))
  },
}
