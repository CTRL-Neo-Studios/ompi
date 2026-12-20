// Pure helpers for Settings › Models, MCP servers and omp settings: how omp writes a role's model
// (`provider/id` or `provider/id:level`), how an MCP server's command line and KEY=value lines
// are typed and stored, and how a config value becomes the one argument `omp config set` takes.
import type { McpServer, OmpConfigType } from './types'
import type { SessionState } from './schema'

/** The saved policy alone doesn't say what a running session can use. */
export function contextStatus(saved?: boolean, live?: SessionState, before?: SessionState): string {
  if (!live?.model) return ''
  const { model, extendedContextEnabled: active } = live
  const limit = live.contextUsage?.contextWindow ?? model.contextWindow
  const here = `${model.provider}/${model.id} · ${limit ? `${limit.toLocaleString()} input tokens` : 'input limit unknown'}.`
  if (active === undefined) return `${here} This session doesn’t report its context policy.`
  if (active !== saved) return `${here} This session still reports ${active ? 'On' : 'Off'}. Refresh to check again.`
  if (active && limit && before?.sessionId === live.sessionId && before.model?.id === model.id && before.model.provider === model.provider
    && limit <= (before.contextUsage?.contextWindow ?? before.model.contextWindow ?? 0)) {
    return `${here} This route hasn’t reported a larger window. A model override can pin it.`
  }
  return here
}

/** `defaultThinkingLevel` accepts these. */
export const DEFAULT_THINKING_LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'auto'] as const
/** A role's own thinking, written after the model as `:level`. */
export const ROLE_THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
const LEVELS = new Set<string>([...ROLE_THINKING_LEVELS, 'auto'])

/** Roles omp knows, in the order its `/model` lists them, with what each is for. */
export const KNOWN_ROLES: { role: string, description: string }[] = [
  { role: 'default', description: 'The model a new session starts on.' },
  { role: 'smol', description: 'Fast and cheap, for light work and hand-offs.' },
  { role: 'slow', description: 'The strongest reasoning, for thorough analysis.' },
  { role: 'vision', description: 'Reads images when the active model can\'t.' },
  { role: 'plan', description: 'Plans in plan mode.' },
  { role: 'commit', description: 'Writes commit messages.' },
  { role: 'tiny', description: 'Titles and other one-line jobs.' },
  { role: 'memory', description: 'Builds and recalls memories.' },
  { role: 'task', description: 'Runs subagents started by the task tool.' },
  { role: 'advisor', description: 'A second model that reviews each turn.' },
  { role: 'widget', description: 'Draws live widgets for background jobs.' },
  { role: 'web', description: 'Reads and summarises web pages.' },
  { role: 'judge', description: 'Answers small yes-or-no questions for other features.' },
]

export interface RoleChoice { model?: string, level?: string }

/** Split a stored role value. Model ids contain colons themselves (`ollama/gemma4:latest`), so
 *  only a trailing `:level` that is a known level counts as thinking. */
export function splitSelector(value: string | undefined | null): RoleChoice {
  const v = (value ?? '').trim()
  if (!v) return {}
  const at = v.lastIndexOf(':')
  if (at > 0 && LEVELS.has(v.slice(at + 1))) return { model: v.slice(0, at), level: v.slice(at + 1) }
  return { model: v }
}

export function joinSelector({ model, level }: RoleChoice): string | undefined {
  if (!model) return undefined
  return level ? `${model}:${level}` : model
}

/** The role record with one role changed; no model removes the key. Other roles keep their place. */
export function withRole(roles: Record<string, string>, role: string, choice: RoleChoice): Record<string, string> {
  const value = joinSelector(choice)
  if (value) return { ...roles, [role]: value }
  const { [role]: _, ...rest } = roles
  return rest
}

/** Known roles first, then any others the record holds. */
export function roleRows(roles: Record<string, unknown>): { role: string, description?: string }[] {
  const known = new Set(KNOWN_ROLES.map(r => r.role))
  return [...KNOWN_ROLES, ...Object.keys(roles).filter(r => !known.has(r)).map(role => ({ role }))]
}

/** A record of strings from whatever omp returned; other values are dropped. */
export function stringRecord(v: unknown): Record<string, string> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string'))
}

export interface ModelPreset { modelRoles: Record<string, string>, defaultThinkingLevel?: string }

/** `modelPresets` as omp stores it, tolerating entries without roles. */
export function presetsOf(v: unknown): Record<string, ModelPreset> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([name, p]) => {
    const o = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
    const level = typeof o.defaultThinkingLevel === 'string' ? o.defaultThinkingLevel : undefined
    return [name, { modelRoles: stringRecord(o.modelRoles), ...(level ? { defaultThinkingLevel: level } : {}) }]
  }))
}

/** Split a command line on whitespace; double quotes keep a part together (`\"` is a quote). */
export function splitArgs(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let quoted = false
  let any = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (c === '\\' && line[i + 1] === '"') {
      cur += '"'
      any = true
      i++
    }
    else if (c === '"') {
      quoted = !quoted
      any = true
    }
    else if (!quoted && /\s/.test(c)) {
      if (any) out.push(cur)
      cur = ''
      any = false
    }
    else {
      cur += c
      any = true
    }
  }
  if (any) out.push(cur)
  return out
}

/** The reverse of `splitArgs`: parts with spaces or quotes are quoted. */
export function joinArgs(args: readonly string[]): string {
  return args.map(a => (a === '' || /[\s"]/.test(a) ? `"${a.replaceAll('"', '\\"')}"` : a)).join(' ')
}

/** `KEY=value` lines to a record. Blank lines and `#` comments are skipped; a line without `=`
 *  or without a key is reported by its number. */
export function parseKeyValues(text: string): { values: Record<string, string>, bad: number[] } {
  const values: Record<string, string> = {}
  const bad: number[] = []
  text.split('\n').forEach((raw, i) => {
    const line = raw.trim()
    if (!line || line.startsWith('#')) return
    const at = line.indexOf('=')
    const key = at > 0 ? line.slice(0, at).trim() : ''
    if (!key) return void bad.push(i + 1)
    values[key] = line.slice(at + 1).trim()
  })
  return { values, bad }
}

export function formatKeyValues(values: unknown): string {
  if (!values || typeof values !== 'object') return ''
  return Object.entries(values).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n')
}

export type McpKind = 'stdio' | 'http' | 'sse'

/** A server's transport: its `type`, or what its fields imply. */
export function mcpKind(server: McpServer): McpKind {
  if (server.type === 'http' || server.type === 'sse' || server.type === 'stdio') return server.type
  return typeof server.command === 'string' || typeof server.url !== 'string' ? 'stdio' : 'http'
}

/** The one line that says where a server lives: its URL, or its command and arguments. Never
 *  its headers or environment, which can hold secrets. */
export function mcpSummary(server: McpServer): string {
  if (mcpKind(server) !== 'stdio') return typeof server.url === 'string' ? server.url : ''
  const args = Array.isArray(server.args) ? server.args.map(String) : []
  return joinArgs([typeof server.command === 'string' ? server.command : '', ...args].filter((a, i) => i > 0 || a))
}

export interface McpForm { name: string, kind: McpKind, url: string, command: string, pairs: string }

export function mcpForm(name: string, server: McpServer): McpForm {
  const kind = mcpKind(server)
  return {
    name,
    kind,
    url: typeof server.url === 'string' ? server.url : '',
    command: kind === 'stdio' ? mcpSummary(server) : '',
    pairs: formatKeyValues(kind === 'stdio' ? server.env : server.headers),
  }
}

/** The definition to store for an edited form, laid over `base` so fields ompi doesn't show
 *  (timeouts, OAuth settings, …) survive. Fields of the other transport are dropped. Throws
 *  with what is missing. */
export function mcpFromForm(form: McpForm, base: McpServer = {}): McpServer {
  const { values, bad } = parseKeyValues(form.pairs)
  if (bad.length) throw new Error(`Line ${bad[0]} isn't KEY=value.`)
  const has = Object.keys(values).length > 0
  const { type: _t, url: _u, headers: _h, command: _c, args: _a, env: _e, ...rest } = base
  if (form.kind === 'stdio') {
    const [command, ...args] = splitArgs(form.command)
    if (!command) throw new Error('Enter the command that starts the server.')
    // omp writes stdio servers without a type; keep one only if the file had it.
    return { ...(base.type === 'stdio' ? { type: 'stdio' } : {}), command, ...(args.length ? { args } : {}), ...(has ? { env: values } : {}), ...rest }
  }
  const url = form.url.trim()
  if (!/^https?:\/\/\S+$/.test(url)) throw new Error('Enter the server\'s address, starting with http:// or https://.')
  return { type: form.kind, url, ...(has ? { headers: values } : {}), ...rest }
}

/** The single argument `omp config set` takes for a value of this type. */
export function configArg(type: OmpConfigType, value: unknown): string {
  if (type === 'array' || type === 'record') return typeof value === 'string' ? value : JSON.stringify(value)
  return String(value)
}

/** A key's group in the list: everything before its first dot. */
export function configGroup(key: string): string {
  const at = key.indexOf('.')
  return at > 0 ? key.slice(0, at) : 'general'
}
