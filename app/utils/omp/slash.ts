// Slash commands typed in the composer: which ones omp runs over RPC, which ompi handles
// itself, and which only exist in omp's terminal UI.
import type { SlashCommand } from './schema'
import { hasCollabInvite, isCollabCommand } from './collab'

/** Handled by ompi (the session tab), not sent to omp. */
export const OMPI_COMMANDS: readonly SlashCommand[] = [
  { name: 'plan', source: 'ompi', description: 'Toggle Plan, set it on or off, or plan a task' },
  { name: 'new', source: 'ompi', description: 'New session in this workspace' },
  { name: 'fork', source: 'ompi', description: 'Fork this session' },
  { name: 'clear', source: 'ompi', description: 'Clear context… Earlier messages stay on disk' },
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

// Added after 19.4, or bundled but disabled: an unrecognized command becomes a model prompt.
const NEEDS_LIVE_COMMAND = /^(?:reload|refresh|cd|text-tools|sampling|dose|perf|review)$/

/** omp builtins that have run only in its terminal UI. Consulted only for a command omp's live
 *  list (`get_available_commands`, which holds just what runs over RPC) does not name, so a
 *  newer omp that adds one over RPC gets it sent. */
const TUI_ONLY = new Set([
  'agents', 'btw', 'cleanse', 'copy', 'debug', 'delete', 'goal',
  'guided-goal', 'live', 'local', 'loop', 'omfg', 'open', 'pause', 'plan-review',
  'record', 'restart', 'schedule', 'setup', 'providers', 'skills', 'tan', 'vibe',
])

export type Refusal = { kind: 'refuse', reason: string, reload?: boolean }
export type Routed = { kind: 'local', name: string, args: string } | { kind: 'send' } | Refusal

const refuse = (reason: string): Refusal => ({ kind: 'refuse', reason })
const secrets = refuse('Secrets aren\'t entered here. Use omp\'s protected input in the terminal.')
const collab = refuse('Not sent. Use Collab… from Home or the palette. Invites and Collab commands can’t go to an agent, be scheduled or include attachments.')
const restrictedCommand = refuse('Not sent. Run this command directly in the session, without attachments.')
const contextCommand = (name: string) => /^(?:clear|fresh)(?=[:\s]|$)/i.test(name)
const reserved = (name: string) => contextCommand(name) || /^(?:secrets|ompi|join|collab|leave|plan)(?=[:\s]|$)/i.test(name)
const fresh: SlashCommand = { name: 'fresh', source: 'ompi', description: 'Reconnect to provider without clearing context' }
export const noFresh = 'Reconnect unavailable. This omp session does not advertise an unambiguous built-in /fresh.'

/** Do not trust a same-named plugin or an alias, even alongside the built-in. */
export function canReconnect(commands: readonly SlashCommand[]): boolean {
  let found = false
  for (const c of commands) {
    if (c.aliases?.some(a => a.toLowerCase() === 'fresh')) return false
    if (c.name.toLowerCase() !== 'fresh') continue
    if (found || c.name !== 'fresh' || c.source !== 'builtin') return false
    found = true
  }
  return found
}

/** Both menus must exclude extensions that claim a private name, including via an alias. */
export function visibleCommand(c: SlashCommand): boolean {
  if (c.source !== 'builtin' && (c.name.toLowerCase() === 'handoff' || c.aliases?.some(a => a.toLowerCase() === 'handoff'))) return false
  return !reserved(c.name) && !c.aliases?.some(reserved) && !OMPI_HANDLED.has(c.name.toLowerCase())
}

export const canReloadKeep = (commands: readonly SlashCommand[]) =>
  commands.some(c => c.name === 'reload' && c.subcommands?.some(sc => sc.name === 'keep'))

/** Route expanded text, before adding file paths. Restricted destinations cannot run local
 *  commands. Inspect forwarded input without ever dispatching the stripped text on its own. */
export function routeSlash(text: string, restricted: boolean, fromOmp: readonly SlashCommand[] = [], busy = false): Routed {
  let input = text.trim()
  let local: Routed = { kind: 'send' }
  let nested = false
  while (input) {
    if ((restricted || nested) && input.startsWith('!!') && shellCommand(input, false)?.exclude) {
      return refuse('Run !! commands directly in the session without attachments. Nothing was sent.')
    }
    const marker = /^(?:<ATT id="\d+">|\[Image #\d+\]|\?{2,})\s*/i.exec(input)
    if (marker) {
      input = input.slice(marker[0].length)
      nested = true
      continue
    }
    const slash = /^\/([^\s:]+?)(?=[:\s]|<\/ATT>|$):?\s*/i.exec(input)
    if (!slash && !/^\?(?!\?)\s*\S/.test(input)) break
    const token = slash?.[1] ?? 'btw'
    const name = token.toLowerCase()
    const args = input.slice(slash ? slash[0].length : 1).trimStart()
    if (name === 'secrets') return secrets
    if (contextCommand(name)) {
      if (nested || restricted) return restrictedCommand
      if (args || input.includes(':')) return refuse(`Run /${name} on its own, without arguments.`)
      if (busy) return refuse(`Wait for the session to be idle before running /${name}.`)
      if (name === 'fresh' && !canReconnect(fromOmp)) return refuse(noFresh)
      return { kind: 'local', name, args }
    }
    if (isCollabCommand(name)) return restricted || nested ? collab : { kind: 'local', name, args }
    const forward = name === 'queue' || name === 'plan' || name === 'btw'
    if (!forward && !OMPI_HANDLED.has(name) && !(BARE_LOCAL.has(name) && !args)) {
      if (fromOmp.some(c => (contextCommand(c.name) || c.aliases?.some(contextCommand))
        && (c.name.toLowerCase() === name || c.aliases?.some(a => a.toLowerCase() === name)))) return restrictedCommand
      if (name === 'handoff' && !fromOmp.some(c => c.name === token && c.source === 'builtin')) {
        return refuse('This session does not offer /handoff. To save a local brief, use Save handoff in the menu of Session › Context.')
      }
      const command = fromOmp.find(c => c.name === token || c.aliases?.includes(token))
      const needsLive = NEEDS_LIVE_COMMAND.test(name)
      if (!command && (needsLive || fromOmp.some(c => c.name.toLowerCase() === name || c.aliases?.some(a => a.toLowerCase() === name)))) {
        return refuse(`Not sent. This session does not offer /${token} as typed. Choose a command from the / menu.`)
      }
      if (command && !text.startsWith('/')) return refuse('Not sent. Start the command with / at the beginning of the message.')
      if (needsLive && (nested || restricted)) return restrictedCommand
      if (busy && (name === 'reload' || name === 'refresh')) return refuse('Wait for the session to be idle before reloading.')
      if (!TUI_ONLY.has(name) && name !== 'precise' && name !== 'reload-plugins') break
      if (command) {
        if (busy && (name === 'precise' || name === 'reload-plugins')) return refuse('Wait for the session to be idle before running this command.')
        break
      }
      if (name === 'precise') return refuse('Precise requires the omp terminal.')
      if (name === 'reload-plugins') {
        return {
          kind: 'refuse',
          reason: '/reload-plugins was replaced by /reload. Use /reload keep to defer context changes and keep the cache.',
          reload: !nested && !restricted && !args && canReloadKeep(fromOmp),
        }
      }
    }
    if (nested || restricted) local = restrictedCommand
    else local = { kind: 'local', name, args }
    if (!forward) break
    nested = true
    input = args
  }
  return hasCollabInvite(text) ? collab : local
}

/** Enter Plan before sending a task. Re-check the live target after the bridge responds. */
export async function runPlan(args: string, session: {
  planning: { readonly value: boolean }
  setPlanning: (on: boolean) => Promise<void>
  prompt: (task: string) => Promise<void>
}, current: () => boolean): Promise<void> {
  const task = args && !/^(?:on|off)$/i.test(args)
  const on = args ? args.toLowerCase() !== 'off' : !session.planning.value
  if (on !== session.planning.value) await session.setPlanning(on)
  if (!current() || session.planning.value !== on) throw new Error('Plan mode could not be confirmed. Nothing was sent.')
  if (task) await session.prompt(args)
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
  if (q === 'secrets' || q === 'ompi' || /^(?:secrets|ompi|join|collab|leave|plan|precise|reload-plugins|clear|fresh):/.test(q)) return []
  const exact = isCollabCommand(q) || contextCommand(q) || q === 'plan' || q === 'precise' || q === 'reload-plugins'
  const matches = (name: string) => exact ? name.toLowerCase() === q : name.toLowerCase().startsWith(q)
  return [...OMPI_COMMANDS, ...(canReconnect(fromOmp) ? [fresh] : []), ...fromOmp.filter(visibleCommand)]
    .filter(c => matches(c.name) || c.aliases?.some(matches))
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
