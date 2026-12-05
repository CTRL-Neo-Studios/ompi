// Slash commands typed in the composer: which ones omp runs over RPC, which ompi handles
// itself, and which only exist in omp's terminal UI.
import type { SlashCommand } from './schema'

/** Handled by ompi (the session tab), not sent to omp. */
export const OMPI_COMMANDS: readonly SlashCommand[] = [
  { name: 'plan', source: 'ompi', description: 'Toggle plan mode' },
  { name: 'new', source: 'ompi', description: 'New session in this workspace' },
  { name: 'fork', source: 'ompi', description: 'Fork this session' },
  { name: 'tree', source: 'ompi', description: 'Show the context graph' },
]

/** TUI-only builtins: these never run over RPC, so ompi handles or refuses them. `ompi` is the
 *  bridge's own command and is never typed by hand. */
const TUI_ONLY = new Set([
  'agents', 'branch', 'rewind', 'btw', 'cleanse', 'clear', 'collab', 'copy', 'debug', 'delete', 'exit', 'extensions', 'fork', 'git', 'goal',
  'guided-goal', 'hotkeys', 'hub', 'join', 'leave', 'live', 'login', 'logout', 'loop', 'new', 'omfg', 'open', 'pause', 'plan', 'plan-review',
  'queue', 'quit', 'q', 'record', 'restart', 'resume', 'settings', 'setup', 'providers', 'skills', 'tan', 'tree', 'vibe', 'status', 'ompi',
])

export type Routed = { kind: 'local', name: string, args: string } | { kind: 'send' }

/** Where a composer message goes. Messages with attachments always go to omp. */
export function routeSlash(text: string, hasAttachments: boolean): Routed {
  const m = /^\/(\S+)\s*([\s\S]*)$/.exec(text.trim())
  if (!m || hasAttachments || !TUI_ONLY.has(m[1]!)) return { kind: 'send' }
  return { kind: 'local', name: m[1]!, args: m[2]!.trim() }
}

/** Suggestions for a `/partial` the user is typing; undefined when the text is not one. */
export function slashSuggestions(text: string, fromOmp: readonly SlashCommand[], limit = 12): SlashCommand[] | undefined {
  const m = /^\/(\S*)$/.exec(text)
  if (!m) return undefined
  const q = m[1]!.toLowerCase()
  return [...OMPI_COMMANDS, ...fromOmp.filter(c => c.name !== 'ompi')]
    .filter(c => c.name.toLowerCase().startsWith(q) || c.aliases?.some(a => a.startsWith(q)))
    .slice(0, limit)
}

/** A command that needs more typing before it can run (arguments or a subcommand). */
export const needsArgs = (c: SlashCommand): boolean => !!c.input?.hint || !!c.subcommands?.length
