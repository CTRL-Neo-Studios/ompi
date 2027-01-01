// Client for ompi-bridge ops (src-tauri/resources/ompi-bridge.ts). A request is the prompt
// `/ompi <base64url JSON {req, op, ...args}>`; the bridge answers with a notify frame whose
// message is `ompi:<JSON {req, ok, ...}>`. Slash commands never reach the session file.
import type { z } from 'zod'
import { textToBase64url } from '../base64'
import { fit } from './fit'
import { BridgeReply } from './schema'

const TIMEOUT_MS = 30_000
let seq = 0

type Reply = z.infer<typeof BridgeReply>

export function createBridge(sendPrompt: (message: string) => Promise<unknown>, { timeoutMs = TIMEOUT_MS } = {}) {
  const waiters = new Map<string, (r: Reply) => void>()
  return {
    /** Run a bridge op and parse its reply with `schema`. Settles within `timeoutMs` (longer for
     *  ops that wait on a model or git's hooks), even if sending the prompt itself never returns. */
    async call<T>(op: string, args: object, schema: z.ZodType<T>, wait = timeoutMs): Promise<T> {
      const req = `r${++seq}`
      let timer: ReturnType<typeof setTimeout> | undefined
      const reply = new Promise<Reply>((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`omp didn't answer the ${op} request.`)), wait)
        waiters.set(req, resolve)
        sendPrompt(`/ompi ${textToBase64url(JSON.stringify({ req, op, ...args }))}`).catch(reject)
      })
      try {
        const r = await reply
        if (!r.ok) throw new Error(r.error ?? `${op} failed`)
        return fit(schema, r, `the ${op} request`)
      }
      finally {
        clearTimeout(timer)
        waiters.delete(req)
      }
    },
    /** A successful prompt acknowledgement can precede an exit without a notify frame. */
    disconnect() {
      for (const [req, resolve] of waiters) resolve({ req, ok: false, error: 'omp exited before replying.' })
      waiters.clear()
    },
    /** Route a notify message. Returns false when it isn't a bridge reply. */
    onNotify(message: string): boolean {
      if (!message.startsWith('ompi:')) return false
      let body: unknown
      try {
        body = JSON.parse(message.slice(5))
      }
      catch {
        return true
      }
      const reply = BridgeReply.safeParse(body)
      if (reply.success) waiters.get(reply.data.req)?.(reply.data)
      return true
    },
  }
}
