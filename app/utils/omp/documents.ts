import { z } from 'zod'
import { decideAttachments, type AttachmentPolicy } from '../attachment-policy'
import { withAttachments } from './mentions'

const size = z.number().int().nonnegative()
export const Inspection = z.object({
  files: z.array(z.object({ path: z.string(), kind: z.enum(['text', 'native', 'binary', 'over']), size, stamp: z.string(), tokens: size })),
  destination: z.object({ sessionId: z.string(), provider: z.string(), modelId: z.string(), window: size, used: size.optional(), progressive: z.boolean() }),
})
export type Inspection = z.infer<typeof Inspection>
export const DocumentRange = z.object({
  id: z.string(), path: z.string(), size, start: size, end: size, mode: z.enum(['full', 'preview', 'progressive']),
}).refine(r => r.start <= r.end && r.end <= r.size)
export type DocumentRange = z.infer<typeof DocumentRange>
/** What the bridge's `files.peek` shows of a path, for a preview. */
export const Peek = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string(), size, stamp: z.string(), cut: z.boolean() }),
  z.object({ kind: z.literal('picture'), data: z.string(), mimeType: z.string(), size }),
  z.object({ kind: z.literal('folder'), entries: z.array(z.string()), more: size }),
  z.object({ kind: z.literal('other'), size }),
])
export type Peek = z.infer<typeof Peek>
/** What `files.look` shows of a file, for a card: lines from `first` on, of `count`. */
export const FileLook = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string(), first: size, count: size, cut: z.boolean() }),
  z.object({ kind: z.literal('picture'), data: z.string(), mimeType: z.string(), size }),
  z.object({ kind: z.literal('other'), size }),
])
export type FileLook = z.infer<typeof FileLook>
/** Lines chosen in a preview, as they were shown. */
export interface Lines { path: string, from: number, to: number, stamp: string, text: string }
export type Delivery = { id: string, message: string, handle: number, sessionId: string }
export type Reviewed = { message: string, delivery?: Delivery }
export interface DocumentPanel {
  /** Ask one yes-or-no question in the tray before a send. */
  confirm(title: string, reason: string, choice: string): Promise<boolean>
  review(paths: string[], text: string, images: number, route: 'direct' | 'resend' | 'paths'): Promise<Reviewed | undefined>
}

export function fileDecision(info: Inspection, policy: AttachmentPolicy, text: string, images: number) {
  const { destination: d, files } = info
  const available = d.window && d.used !== undefined ? Math.max(0, d.window - d.used) : undefined
  const native = files.filter(f => f.kind === 'native')
  const draft = 32 + Math.ceil(new TextEncoder().encode(text).length / 3) + native.reduce((tokens, f) => tokens + f.tokens, 0)
  const budget = { available, draft, progressive: d.progressive, uncertain: !!(images || native.length || /(?:^|\s)@/.test(text)) }
  const decision = decideAttachments(policy, files, budget)
  const bounded = decideAttachments({ ...policy, include: 'preview' }, files, budget).tokens
  return { ...decision, available, bounded }
}

// Explicit documents travel in the companion, never in @ syntax. Only media stay native.
export function documentPrompt(text: string, info: Inspection, id: string) {
  const native = info.files.filter(f => f.kind === 'native').map(f => f.path)
  return [withAttachments(text, native), `[ompi-document:${id}]`].filter(Boolean).join('\n\n')
}
export const DOCUMENT_MARKER = /(?:^|\n\n)\[ompi-document:([a-f0-9-]{36})\]$/

export function pathsOnly(text: string, paths: string[]) {
  // This must stay path-only even if the queue drains during admission.
  return [text, `File paths only: ${JSON.stringify(paths).replaceAll('@', '\\u0040')}`].filter(Boolean).join('\n\n')
}

export function byteLabel(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} KiB`
  return `${(bytes / 1048576).toLocaleString(undefined, { maximumFractionDigits: 2 })} MiB`
}
