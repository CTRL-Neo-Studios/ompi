// Shapes produced by ompi's own Rust host (trusted, typed by serde) and by the bridge.
// Data that comes from omp itself is parsed in `schema.ts` / `frames.ts`.

export type Phase = 'starting' | 'idle' | 'streaming' | 'exited'
export type Scope = 'always-ask' | 'always-ask-cached' | 'write' | 'yolo'

export interface OmpInfo {
  path: string
  version: string
  agentDir: string
  supported: boolean
  minVersion: string
  /** How this omp was picked: OMPI_OMP_PATH, the choice in Settings, or found on PATH or where omp is usually installed. */
  pickedBy: 'env' | 'chosen' | 'path'
  /** The line that makes `omp` work in the user's terminal, when it doesn't yet. */
  terminalLine: string | null
}

/** Installing or updating omp, as the host keeps it (`omp_setup.rs`). */
export type OmpSetupState
  = | { phase: 'idle' }
    | { phase: 'running', kind: 'install' | 'update', got: number }
    | { phase: 'failed', kind: 'install' | 'update', text: string }

/** An omp install found on this computer (Settings › About). */
export interface OmpCandidate {
  path: string
  /** What installed it, from where it lives: bun, Homebrew, npm, Cargo, or the folder. */
  source: string
  version: string | null
  /** What runs when none is chosen: the first on PATH, else in the usual places. */
  automatic: boolean
}

export type OmpConfigType = 'boolean' | 'number' | 'enum' | 'string' | 'array' | 'record'

/** What macOS lets ompi, which starts omp, do for computer use (plans/W36 §3.5); `null` off
 *  macOS, which has no such switches. */
export interface ComputerPermissions {
  platform: 'macos' | 'windows' | 'linux'
  screen: boolean | null
  accessibility: boolean | null
}

/** One key of omp's own config (`omp config list --json`). No `value`: unset, omp has no default. */
export interface OmpConfigEntry {
  value?: unknown
  type: OmpConfigType
  description: string
  /** omp won't print the value (credentials). */
  redacted?: boolean
}

/** A server in omp's `mcp.json`. Fields ompi doesn't know are carried through untouched. */
export interface McpServer {
  type?: string
  url?: unknown
  headers?: unknown
  command?: unknown
  args?: unknown
  env?: unknown
  [field: string]: unknown
}

/** What testing an MCP server found (Settings › MCP servers). */
export interface McpProbe {
  ok: boolean
  serverName: string | null
  serverVersion: string | null
  tools: string[]
  error: string | null
  ms: number
}

/** One memory in a project's file, as the Rust reader lists it (`memory.rs`). */
export interface MemoryRow {
  id: string
  /** `working`: as kept. `episodic`: omp's summary of older ones. */
  store: 'working' | 'episodic'
  content: string
  source: string | null
  timestamp: string | null
  /** The omp session it came from. */
  session: string | null
}

export interface SessionMeta {
  file: string
  id: string
  cwd: string
  title: string | null
  created: string
  modifiedMs: number
  /** When the last message was written (else `modifiedMs`). Lists sort by this: opening a
   *  session touches its file without adding to it. */
  lastActivityMs: number
  /** The last thing the user asked, one line. */
  lastPrompt: string | null
  /** A fork's parent file, or the session id this file was copied from. */
  parentSession: string | null
  /** Set on a copy omp wrote because the session was open in another process. */
  continuationOf: string | null
  /** What made this session from `parentSession`, when omp recorded it (`edit`, `fork`, …). */
  forkTrigger?: string | null
  /** The file's size in bytes. */
  bytes?: number
  /** The main checkout when `cwd` is a git worktree (a `/wt` session), and its branch. */
  checkout?: string | null
  branch?: string | null
  /** How it ended, when it didn't finish (plans/W50-sessions.md §3.5): its last answer failed
   *  (`error`), was stopped (`aborted`), was cut off mid-call (`interrupted`), or the last
   *  message has no answer (`pending`). */
  ended?: 'error' | 'aborted' | 'interrupted' | 'pending' | null
  /** In omp's pins (`/pin`, W50 §3.3): first in its project. */
  pinned?: boolean
}

/** A session where what was said matches a search (W50 §3.1). */
export interface SearchHit { file: string, entryId: string, role: 'user' | 'assistant', snippet: string, atMs: number }
/** What omp's store takes, and what `omp gc` would do or did (W50 §3.6). */
export interface StorageReport { sessionsBytes: number, blobsBytes: number, archiveBytes: number, archiveDir: string, gc: unknown }

/** Where another file of a conversation leaves the one open (plans/W29-conversations.md §3.2). */
export interface Version {
  file: string
  /** The last entry it shares with the open file; null when it went back to the start. */
  branchAt: string | null
  /** Its first entry of its own. */
  first: string
  /** Its first prompt of its own, one line. */
  prompt: string | null
  /** Prompts of its own. */
  turns: number
  /** Its last answer finished. */
  answered: boolean
  lastActivityMs: number
  bytes: number
}

export interface SessionsChanged {
  upserted: SessionMeta[]
  removed: string[]
}

/** Why the saved file could only be opened for reading. */
export type OwnershipBlock
  = | { reason: 'here', tab: string, message: string }
    | { reason: 'elsewhere' | 'unknown' | 'interrupted', message: string }

export interface HostStatus {
  handle: number
  phase: Phase
  needsInput: boolean
  sessionFile: string | null
  exit: string | null
}

/** What the session can do. `plan`, `editAssistant` and `context` are probed by the bridge;
 *  `goto` and `label` are native RPC (`navigate_tree`, `set_label`) on every supported omp. */
export interface BridgeCapabilities {
  plan: boolean
  goto: boolean
  editAssistant: boolean
  label: boolean
  context: boolean
  /** The bridge can join a mode's instructions to the system prompt. */
  modes: boolean
  /** The bridge can list the browser tabs omp manages. */
  browser: boolean
  /** The bridge can list and stop background jobs. */
  jobs: boolean
  /** The bridge can list what the session loads (omp's `/extensions`). */
  inventory: boolean
  /** The bridge can list the providers omp takes an API key for. */
  keyProviders: boolean
  /** The bridge can report and apply omp's memory settings (plans/W9). */
  memory: boolean
  /** The bridge can read the repository with omp's git engine (plans/W10). */
  git: boolean
  /** The bridge can search the session's folder with omp's file search (plans/W15). */
  files: boolean
  /** The bridge can reload the session's plugins as `/reload keep` does (plans/W21). */
  plugins: boolean
  /** The bridge has Creator Mode: the offer tool, plugin views' relay, telling omp a plugin loaded (plans/W24). */
  creator: boolean
  /** The bridge can start omp's suggestion of the next message (plans/W35 §3.1). */
  predict: boolean
  /** The bridge can turn on omp's recap after a pause (plans/W35 §3.3). */
  recap: boolean
  /** The bridge can read omp's prompt history (plans/W35 §3.2). */
  history: boolean
  /** The bridge can read omp's record of the agents and bring a finished one back (plans/W39). */
  agents: boolean
  /** The bridge started omp's scheduler: messages can be sent later (plans/W42 §3.8). */
  schedule: boolean
  /** The bridge can list omp's magic keywords (plans/W42 §3.9). */
  keywords: boolean
  /** A goal's budget can change through the bridge (plans/W43 §3.2). */
  goal: boolean
  /** The bridge can say what the Advisor is doing (plans/W43 §3.4). */
  advisor: boolean
  /** The bridge can say whether Prewalk is armed (plans/W43 §3.5). */
  prewalk: boolean
  /** The bridge can list the role models a plan can be carried out with (plans/W43 §3.6). */
  tiers: boolean
  /** The bridge can run the agent's own tools: services and language servers (plans/W44). */
  tools: boolean
}

export interface ContextBreakdown {
  contextWindow: number
  usedTokens: number
  autoCompactBufferTokens: number
  freeTokens: number
  categories: { label: string, tokens: number }[]
  /** Tool output by tool, largest first, when asked for. omp's estimates. */
  tools?: { name: string, tokens: number, calls: number }[]
  /** The scaled Tool Output category from get_context_breakdown. */
  toolOutput?: number
}
