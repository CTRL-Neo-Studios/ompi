import { z } from 'zod'
import type { ImageBlock, SessionState } from './schema'
import { imageMarker, type Paste } from './composer-extras'

export type Snapshot = NonNullable<SessionState['queuedMessages']>
export type QueueName = keyof Snapshot
export type Queued = { queue: QueueName, text: string, duplicate: boolean, key: string, snapshot: Snapshot }
export type TakenBack = {
  queue: QueueName
  text: string
  images?: ImageBlock[]
  /** A submission not confirmed by omp. Keep the editable source, not just the wire text. */
  unconfirmed?: { text: string, files: string[], pastes: Map<number, Paste> }
}

const attachments = z.object({
  images: z.array(z.object({ type: z.literal('image'), data: z.string(), mimeType: z.string() })).optional(),
})
const messages = z.array(attachments.extend({ text: z.string() }))
export const Withdrawn = attachments.extend({ removed: z.boolean(), imagesDropped: z.boolean().optional() })
export const Restored = z.object({ steering: messages, followUp: messages, imagesDropped: z.boolean().optional(), truncated: z.boolean().optional() })

// Ready advertises transport limits, not individual RPC commands.
export function supportsQueue(version?: string) {
  const parts = version?.match(/^(?:omp\/)?(\d+)\.(\d+)\.(\d+)/)
  if (!parts) return false
  const [, major, minor, patch] = parts.map(Number)
  return major! > 19 || (major === 19 && (minor! > 8 || (minor === 8 && patch! >= 4)))
}

export function queueRows(snapshot?: Snapshot): Queued[] {
  if (!snapshot) return []
  const rows: Queued[] = []
  for (const queue of ['steering', 'followUp'] as const) {
    const seen = new Map<string, number>()
    for (const text of snapshot[queue]) {
      const match = seen.get(text) ?? 0
      rows.push({ queue, text, duplicate: match > 0, key: `${queue}:${match}:${text}`, snapshot })
      seen.set(text, match + 1)
    }
  }
  return rows
}

/** A chip may have no picture markers at all (e.g. from another client). */
export function recoveredText(item: TakenBack, offset: number): string {
  const count = item.images?.length ?? 0
  if (!count) return item.text
  const missing = new Set(Array.from({ length: count }, (_, i) => i + 1))
  const text = item.text.replace(/\[Image #(\d+)\]/g, (marker, n: string) => {
    const i = Number(n)
    if (i < 1 || i > count) return marker
    missing.delete(i)
    return imageMarker(offset + i)
  })
  return [text, ...Array.from(missing, i => imageMarker(offset + i))].filter(Boolean).join(' ')
}
