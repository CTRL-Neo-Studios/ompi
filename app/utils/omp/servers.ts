// The project's services and language servers as the Session view shows them (plans/W44 §3.3,
// §3.5). omp has no RPC for either: the bridge reads `proc://` and runs the `lsp` tool's status.

/** A service omp runs for the project (`bash` with a `name`). */
export interface Service { name: string, state: string, pids: number[], startedAt?: number, readyAt?: number, restarts: number, command?: string }

/** States in which a service is no longer running. */
const ENDED = new Set(['exited', 'failed', 'stopped', 'crashed', 'killed'])
export const isRunning = (s: Service): boolean => !ENDED.has(s.state)

/** One language server and its state as omp words it (`ready`, `connecting`, `indexing: 40%`,
 *  `configured, not started`, `unusable: …`). */
export interface LanguageServer { name: string, state: string }

/** omp's `lsp status` report as servers: `Language servers: a (ready), b (configured, not
 *  started)`; none when it says none are configured. */
export function parseLspStatus(text: string): LanguageServer[] {
  const line = text.split('\n').find(l => l.startsWith('Language servers:'))
  if (!line) return []
  return [...line.slice('Language servers:'.length).matchAll(/\s*([^,()]+?) \(([^)]*)\)/g)].map(m => ({ name: m[1]!.trim(), state: m[2]!.trim() }))
}

/** How a server's state looks: working, getting there, or not working. */
export function serverLook(state: string): 'ok' | 'busy' | 'off' | 'bad' {
  if (state === 'ready') return 'ok'
  if (state.startsWith('indexing') || state === 'connecting' || state === 'available') return 'busy'
  if (state.startsWith('configured')) return 'off'
  return 'bad'
}
