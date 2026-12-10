// omp's answers read as ompi expects them (plans/W26-error-handling.md §3.3, W26.D5). One that
// doesn't fit says so in words, naming the request; Zod's list of issues and the answer go to
// the log instead of the user.
import type { z } from 'zod'
import { logError } from '../background'

export function fit<T>(schema: z.ZodType<T>, data: unknown, what: string): T {
  const r = schema.safeParse(data)
  if (r.success) return r.data
  logError(`omp's answer to ${what} didn't fit: ${r.error.message}\n${JSON.stringify(data)?.slice(0, 4000)}`)
  throw new Error(`omp answered ${what} in a form ompi doesn't know. ompi or omp may need an update.`)
}
