// Slash commands typed in the composer: which ones omp runs over RPC, which ompi handles
// itself, and which only exist in omp's terminal UI.
import type { SlashCommand } from './schema'
import { isCollabCommand } from './collab'

/** Handled by ompi (the session tab), not sent to omp. */
export const OMPI_COMMANDS: readonly SlashCommand[] = [
  { name: 'plan', source: 'ompi', description: 'Toggle plan mode' },
  { name: 'new', source: 'ompi', description: 'New session in this workspace' },
  { name: 'fork', source: 'ompi', description: 'Fork this session' },
  { name: 'tree', source: 'ompi', description: 'Show the outline: each turn, its versions, and going to one' },
  { name: 'extensions', source: 'ompi', description: 'Show what this session loads' },
  { name: 'login', source: 'ompi', description: 'Sign in to a provider or add an API key (Settings › Accounts)' },
  { name: 'logout', source: 'ompi', description: 'Sign out of an account (Settings › Accounts)' },
  { name: 'memory', source: 'ompi', description: 'Show what omp remembers about this project' },
  { name: 'git', source: 'ompi', description: 'Show the repository: changes, diffs, staging and committing' },
  { name: 'join', source: 'ompi', description: 'Join a live session in your browser' },
  { name: 'collab', source: 'ompi', description: 'Show local Collab rooms and how to share' },
  { name: 'leave', source: 'ompi', description: 'How to leave a live session' },
]

/** Commands ompi does itself, with its own UI, even where omp also offers them over RPC. `ompi`
 *  is the bridge's command and is never typed by hand. */
const OMPI_HANDLED = new Set(['plan', 'new', 'fork', 'tree', 'branch', 'rewind', 'extensions', 'status', 'hub', 'subagents', 'queue', 'resume', 'settings', 'hotkeys', 'login', 'logout', 'memory', 'git', 'quit', 'exit', 'q', 'ompi'])

/** omp's `/wt` and `/move` (and their aliases) typed bare: ompi asks for the branch or the folder
 *  first (plans/W16-worktrees.md §3.2). `/plugins` bare opens Settings › Plugins (plans/W21),
 *  `/marketplace` its Find part (plans/W22). With arguments they go to omp as typed. */
const BARE_LOCAL = new Set(['wt', 'worktree', 'move', 'cd', 'plugins', 'plugin', 'marketplace'])

/** omp builtins that have run only in its terminal UI. Consulted only for a command omp's live
 *  list (`get_available_commands`, which holds just what runs over RPC) does not name, so a
 *  newer omp that adds one over RPC gets it sent. */
const TUI_ONLY = new Set([
  'agents', 'btw', 'cleanse', 'clear', 'copy', 'debug', 'delete', 'goal',
  'guided-goal', 'live', 'local', 'loop', 'omfg', 'open', 'pause', 'plan-review',
  'record', 'restart', 'schedule', 'setup', 'providers', 'skills', 'tan', 'vibe',
])

export type Routed = { kind: 'local', name: string, args: string } | { kind: 'send' }

/** Attachments go to omp except for Collab commands, which can carry an invite. */
export function routeSlash(text: string, hasAttachments: boolean, fromOmp: readonly SlashCommand[] = []): Routed {
  const m = /^\/(\S+)\s*([\s\S]*)$/.exec(text.trim())
  if (!m) return { kind: 'send' }
  const name = m[1]!
  const local = { kind: 'local' as const, name, args: m[2]!.trim() }
  if (isCollabCommand(name)) return local
  if (hasAttachments) return { kind: 'send' }
  if (OMPI_HANDLED.has(name) || (BARE_LOCAL.has(name) && !local.args)) return local
  if (fromOmp.some(c => c.name === name || c.aliases?.includes(name))) return { kind: 'send' }
  return TUI_ONLY.has(name) ? local : { kind: 'send' }
}

/** omp's `!cmd` (plans/W41-terminal.md §3.2): a shell command run through omp, its output in the
 *  conversation and the model's context; `!!cmd` keeps it out of the context. Undefined for any
 *  other message, and with attachments, which go to omp as a message. */
export function shellCommand(text: string, hasAttachments: boolean): { command: string, exclude: boolean } | undefined {
  const m = /^(!!?)(?!!)\s*(\S[\s\S]*)$/.exec(text.trim())
  return m && !hasAttachments ? { command: m[2]!.trim(), exclude: m[1] === '!!' } : undefined
}

/** Suggestions for a `/partial` the user is typing; undefined when the text is not one. */
export function slashSuggestions(text: string, fromOmp: readonly SlashCommand[], limit = 12): SlashCommand[] | undefined {
  const m = /^\/(\S*)$/.exec(text)
  if (!m) return undefined
  const q = m[1]!.toLowerCase()
  return [...OMPI_COMMANDS, ...fromOmp.filter(c => c.name !== 'ompi' && !isCollabCommand(c.name))]
    .filter(c => c.name.toLowerCase().startsWith(q) || c.aliases?.some(a => a.startsWith(q)))
    .slice(0, limit)
}

/** A command that needs more typing before it can run (arguments or a subcommand). */
export const needsArgs = (c: SlashCommand): boolean => !!c.input?.hint || !!c.subcommands?.length

/** The command a user message was expanded from, as typed: `/commit` writes a long "## Commit
 *  Request" with the draft for the model (omp's `prompts/commit-request.md`), and its bubble
 *  shows `/commit` and the instructions instead (plans/W10-git.md §3.3). */
export function typedCommand(text: string): string | undefined {
  const m = /^## Commit Request\n\nThe user ran `\/commit`(?: with: ([\s\S]*?))?\n\nCommit the changes /.exec(text)
  if (m) return `/commit${m[1] ? ` ${m[1]}` : ''}`
  // `/review`'s "## Code Review Request" (plans/W17-review.md §3.1).
  return /^## Code Review Request\n\n(?:### Mode\n|Mode: )/.test(text) ? '/review' : undefined
}
