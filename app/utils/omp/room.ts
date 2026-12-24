// Making room in the context (plans/W82-keys-and-context.md §4): summarising it, by one of the
// methods this omp offers, or dropping heavy content without a summary.
import type { SlashCommand } from './schema'

export type Room = { how: 'summary', method?: string, keep?: string } | { how: 'drop', what: string }

export interface RoomChoice {
  value: string
  label: string
  description: string
  /** Takes what to keep. */
  note?: boolean
}

/** omp's compaction methods, in its own order. */
export const METHODS: Record<string, { label: string, description: string }> = {
  remote: { label: 'Provider', description: 'The model’s provider does it, where it can.' },
  snapcompact: { label: 'Text as pictures', description: 'Older messages become pictures the model can still read. No model call.' },
  handoff: { label: 'Handoff', description: 'The model writes a handoff, and works on from that.' },
  spotlight: { label: 'Spotlight', description: 'Keeps what matters most to the latest request.' },
  shake: { label: 'Trim', description: 'Cuts long tool output and blocks short. No model call.' },
  smolscan: { label: 'Key turns', description: 'A small model picks the turns to keep word for word.' },
  soft: { label: 'Summary', description: 'The model you use writes a summary.' },
}
const DROPS: Record<string, { label: string, description: string }> = {
  elide: { label: 'Old tool output', description: 'And the thinking around it. omp can look the output up again.' },
  images: { label: 'Pictures', description: 'omp can’t get them back.' },
  thinking: { label: 'Thinking', description: 'omp can’t get it back.' },
}

const offered = (commands: readonly SlashCommand[], name: string, words: Record<string, { label: string, description: string }>): RoomChoice[] =>
  (commands.find(c => c.name === name && c.source === 'builtin')?.subcommands ?? []).map(s => ({
    value: s.name,
    label: words[s.name]?.label ?? s.name,
    description: words[s.name]?.description ?? s.description ?? '',
    note: !!s.usage,
  }))
export const roomMethods = (commands: readonly SlashCommand[]) => offered(commands, 'compact', METHODS)
export const roomDrops = (commands: readonly SlashCommand[]) => offered(commands, 'shake', DROPS)

export function roomCommand(room: Room): { type: string } & Record<string, unknown> {
  if (room.how === 'drop') return { type: 'prompt', message: `/shake ${room.what}` }
  const keep = room.keep?.replace(/\s+/g, ' ').trim()
  // Not `/compact <keep>`: omp takes a first word such as “handoff” for the method.
  if (!room.method) return { type: 'compact', ...(keep && { customInstructions: keep }) }
  return { type: 'prompt', message: `/compact ${room.method}${keep ? ` ${keep}` : ''}` }
}

/** omp's answer when there was nothing to do, in ompi's words. */
export function nothingToDo(text: string): string | undefined {
  if (/^Nothing to shake/.test(text)) return 'There was nothing heavy to drop.'
  if (/^No images in the model context/.test(text)) return 'There are no pictures in the context.'
  if (/^No thinking blocks in the model context/.test(text)) return 'There is no thinking in the context.'
  if (/^(?:Nothing to compact|Already compacted)/.test(text)) return 'There is nothing to summarise yet: the recent messages are kept as they are.'
  return undefined
}
