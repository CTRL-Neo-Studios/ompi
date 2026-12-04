// Client for ompi-bridge ops (src-tauri/resources/ompi-bridge.ts). A request is the prompt
// `/ompi <base64url JSON {req, op, ...args}>`; the bridge answers with a notify frame whose
// message is `ompi:<JSON {req, ok, ...}>`. Slash commands never reach the session file.
import type { z } from 'zod'
import { BridgeReply } from './schema'

const TIMEOUT_MS = 30_000
let seq = 0

type Reply = z.infer<typeof BridgeReply>

/** base64url without padding. A loop, not `String.fromCodePoint(...bytes)`: spreading ~1 MB of bytes throws RangeError. */
function base64url(text: string): string {
  let binary = ''
  for (const b of new TextEncoder().encode(text)) binary += String.fromCharCode(b)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export function createBridge(sendPrompt: (message: string) => Promise<unknown>) {
  const waiters = new Map<string, (r: Reply) => void>()
  return {
    /** Run a bridge op and parse its reply with `schema`. */
    async call<T>(op: string, args: object, schema: z.ZodType<T>): Promise<T> {
      const req = `r${++seq}`
      const { promise, resolve, reject } = Promise.withResolvers<Reply>()
      const timer = setTimeout(() => {
        waiters.delete(req)
        reject(new Error(`omp didn't answer the ${op} request.`))
      }, TIMEOUT_MS)
      waiters.set(req, (r) => {
        clearTimeout(timer)
        waiters.delete(req)
        resolve(r)
      })
      try {
        await sendPrompt(`/ompi ${base64url(JSON.stringify({ req, op, ...args }))}`)
      }
      catch (e) {
        clearTimeout(timer)
        waiters.delete(req)
        throw e
      }
      const r = await promise
      if (!r.ok) throw new Error(r.error ?? `${op} failed`)
      return schema.parse(r)
    },
    /** Route a notify message. Returns false when it isn't a bridge reply. */
    onNotify(message: string): boolean {
      if (!message.startsWith('ompi:')) return false
      const reply = BridgeReply.safeParse(JSON.parse(message.slice(5)))
      if (reply.success) waiters.get(reply.data.req)?.(reply.data)
      return true
    },
  }
}
