// Unsent messages as they are saved (plans/W77-composer-drafts-and-tray.md §3): which session one
// belongs to, which are offered again with ↑, and which are too old to keep. Pure; the host stores
// them (`src-tauri/src/drafts.rs`) and `composables/useDrafts.ts` moves them.
import { z } from 'zod'
import type { Entry } from './omp/schema'
import { textOf } from './omp/transcript'

const Content = z.object({
  text: z.string(),
  files: z.array(z.string()),
  /** Folded pastes by their number in the text. */
  pastes: z.array(z.tuple([z.number(), z.object({ text: z.string(), wrapped: z.boolean(), source: z.object({ path: z.string(), from: z.number(), to: z.number(), stamp: z.string() }).optional() })])),
  /** Pictures by the id their bytes are saved under. */
  images: z.array(z.object({ id: z.string(), mimeType: z.string() })),
})
export type DraftContent = z.infer<typeof Content>

const SavedDraft = Content.extend({
  id: z.string(),
  at: z.number(),
  workspaceId: z.string(),
  /** The tab it was typed in, and its session once there is one. */
  tab: z.string().optional(),
  file: z.string().optional(),
  sessionId: z.string().optional(),
  /** Cleared, or closed before its session was ever sent: ↑ offers it. */
  kept: z.boolean().optional(),
  /** Handed to omp, not confirmed yet. `message` is the text omp was given. */
  outbox: Content.extend({ message: z.string(), at: z.number() }).optional(),
})
export type SavedDraft = z.infer<typeof SavedDraft>

export const KEEP_PER_PROJECT = 20
const KEEP_MS = 30 * 24 * 60 * 60_000
/** Clearing less than this isn't worth offering again. */
const WORTH = 10

export function readDrafts(bodies: readonly string[]): SavedDraft[] {
  return bodies.flatMap((body) => {
    try {
      return [SavedDraft.parse(JSON.parse(body))]
    }
    catch {
      return []
    }
  })
}

/** A secret being entered never reaches the disk. */
export const secret = (text: string): boolean => /^\s*\/secrets\b/i.test(text)
export const isEmpty = (c: DraftContent): boolean => !c.text.trim() && !c.files.length && !c.images.length
export const worthKeeping = (c: DraftContent): boolean => !secret(c.text) && (c.text.trim().length >= WORTH || !!c.files.length || !!c.images.length)

/** The draft of a session being opened: the one its reopened tab names, its tab's, or its file's
 *  (a moved session's file has a new name but its id). */
export function draftFor(drafts: Iterable<SavedDraft>, by: { hint?: string, tab: string, file?: string, sessionId?: string }): SavedDraft | undefined {
  const all = [...drafts]
  return all.find(d => d.id === by.hint)
    ?? all.find(d => !d.kept && d.tab === by.tab)
    ?? all.find(d => !d.kept && ((!!by.file && d.file === by.file) || (!!by.sessionId && d.sessionId === by.sessionId)))
}

/** Whether the conversation has a message handed to omp at `at`. An equal one from before doesn't
 *  count; the clocks are this computer's both. */
export const delivered = (entries: readonly Entry[], { message, at }: { message: string, at: number }): boolean =>
  entries.some(e => e.type === 'message' && e.message.role === 'user' && Date.parse(e.timestamp) >= at - 1000 && textOf(e.message.content) === message)

/** What ↑ offers in a project, newest first, the same text once. */
export const keptIn = (drafts: Iterable<SavedDraft>, workspaceId: string): SavedDraft[] =>
  [...drafts].filter(d => d.kept && d.workspaceId === workspaceId && !isEmpty(d)).sort((a, b) => b.at - a.at)
    .filter((d, i, all) => all.findIndex(o => o.text === d.text && o.files.join() === d.files.join()) === i)

/** At startup, once the open tabs are known: a draft whose tab is gone and has no session is
 *  offered with ↑, and those past their time or number go. An open tab's draft always stays. */
export function tidy(drafts: readonly SavedDraft[], tabs: ReadonlySet<string>, now: number): { keep: SavedDraft[], drop: SavedDraft[] } {
  const count = new Map<string, number>()
  const keep: SavedDraft[] = []
  const drop: SavedDraft[] = []
  for (const d of [...drafts].sort((a, b) => b.at - a.at)) {
    if (d.tab && tabs.has(d.tab) && !d.kept) {
      keep.push(d)
      continue
    }
    const n = (count.get(d.workspaceId) ?? 0) + 1
    if (now - d.at > KEEP_MS || n > KEEP_PER_PROJECT) {
      drop.push(d)
      continue
    }
    count.set(d.workspaceId, n)
    keep.push(d.kept || d.sessionId || d.file ? d : { ...d, kept: true })
  }
  return { keep, drop }
}
