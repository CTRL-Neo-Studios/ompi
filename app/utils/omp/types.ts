// Shapes produced by ompi's own Rust host (trusted, typed by serde) and by the bridge.
// Data that comes from omp itself is parsed in `schema.ts` / `frames.ts`.

export type Phase = 'starting' | 'idle' | 'streaming' | 'exited'
export type Scope = 'always-ask' | 'write' | 'yolo'

export interface OmpInfo {
  path: string
  version: string
  agentDir: string
  supported: boolean
  minVersion: string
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
}

export interface SessionsChanged {
  upserted: SessionMeta[]
  removed: string[]
}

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
}

export interface ContextBreakdown {
  contextWindow: number
  usedTokens: number
  autoCompactBufferTokens: number
  freeTokens: number
  categories: { label: string, tokens: number }[]
  unavailable?: string
}
