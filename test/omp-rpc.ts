// A minimal rpc-ui client for tests that drive a real omp (contract tests, recordings).
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Frame } from './recording'

export interface OmpProcess {
  ready: Frame
  /** The folder omp runs in, a fresh temporary one. */
  cwd: string
  frames: Frame[]
  /** Dialog answers carry omp's own id and have no response frame. */
  send(frame: Frame): void
  request(command: Frame, timeoutMs?: number): Promise<Frame>
  waitFor(pred: (f: Frame) => boolean, timeoutMs?: number): Promise<Frame>
  /** Run a bridge op (`/ompi …`) and return its parsed reply. */
  bridge(op: string, args?: object): Promise<Frame>
  close(): Promise<number>
}

export const BRIDGE = join(import.meta.dir, '../src-tauri/resources/ompi-bridge.ts')

export async function startOmp(opts: { omp?: string, model?: string, extensions?: string[], args?: string[], cwd?: string, env?: Record<string, string>, isolatedHome?: string } = {}): Promise<OmpProcess> {
  // `.native`: Windows' temp folder can come in its short form (RUNNER~1), and omp answers the long one.
  const work = opts.cwd ?? realpathSync.native(mkdtempSync(join(tmpdir(), 'ompi-contract-cwd-')))
  // With a disposable home, keep the default session root so `omp session lease` sees the same writers.
  const sessions = opts.isolatedHome ? null : realpathSync.native(mkdtempSync(join(tmpdir(), 'ompi-contract-sessions-')))
  const env = opts.isolatedHome
    ? { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: opts.isolatedHome, USERPROFILE: opts.isolatedHome, PI_CODING_AGENT_DIR: join(opts.isolatedHome, 'agent') }
    : process.env
  const proc = Bun.spawn([
    opts.omp ?? 'omp', '--mode', 'rpc-ui', ...(sessions ? ['--session-dir', sessions] : []),
    ...(opts.model ? ['--model', opts.model] : []),
    '--no-extensions', '--no-skills', '--no-rules', '--no-context-files', '--no-title', '--no-lsp', '--offline',
    ...(opts.extensions ?? []).flatMap(e => ['-e', e]),
    ...(opts.args ?? []),
  ], { cwd: work, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe', env: opts.env ? { ...env, ...opts.env } : env })

  const frames: Frame[] = []
  const listeners = new Set<(f: Frame) => void>()
  let seq = 0

  const receive = (f: Frame) => {
    frames.push(f)
    for (const l of listeners) l(f)
  }

  void (async () => {
    const decoder = new TextDecoder()
    let buf = ''
    const parts: Buffer[] = []
    for await (const chunk of proc.stdout) {
      buf += decoder.decode(chunk, { stream: true })
      let nl: number
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (!line) continue
        const f = JSON.parse(line) as Frame
        if (f.type !== 'rpc_chunk') {
          receive(f)
          continue
        }
        // Each chunk has its own base64 padding and can end mid-codepoint.
        parts.push(Buffer.from(f.data as string, 'base64'))
        if (parts.length === f.count) {
          receive(JSON.parse(Buffer.concat(parts).toString('utf8')) as Frame)
          parts.length = 0
        }
      }
    }
  })()

  function waitFor(pred: (f: Frame) => boolean, timeoutMs = 30_000): Promise<Frame> {
    const seen = frames.find(pred)
    if (seen) return Promise.resolve(seen)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        listeners.delete(check)
        reject(new Error(`timed out after ${timeoutMs} ms`))
      }, timeoutMs)
      const check = (f: Frame) => {
        if (!pred(f)) return
        clearTimeout(timer)
        listeners.delete(check)
        resolve(f)
      }
      listeners.add(check)
    })
  }

  function send(frame: Frame) {
    proc.stdin.write(`${JSON.stringify(frame)}\n`)
    proc.stdin.flush()
  }

  function request(command: Frame, timeoutMs?: number): Promise<Frame> {
    const id = `c${++seq}`
    const reply = waitFor(f => f.type === 'response' && f.id === id, timeoutMs)
    send({ ...command, id })
    return reply
  }

  const errors = new Response(proc.stderr).text()
  const ready = await Promise.race([
    waitFor(f => f.type === 'ready', 60_000),
    proc.exited.then(async (code) => {
      throw new Error(`omp ended (${code}) before it was ready:\n${(await errors).slice(0, 2000)}`)
    }),
  ])
  let bridgeSeq = 0

  return {
    ready,
    cwd: work,
    frames,
    send,
    request,
    waitFor,
    async bridge(op, args = {}) {
      const req = `b${++bridgeSeq}`
      const payload = Buffer.from(JSON.stringify({ req, op, ...args }), 'utf8').toString('base64url')
      const reply = waitFor(f => f.method === 'notify' && typeof f.message === 'string' && (f.message.startsWith(`ompi:{"req":"${req}"`) || f.message.startsWith(`ompi-files:{"req":"${req}"`)))
      const sent = await request({ type: 'prompt', message: `/ompi ${payload}` })
      if (sent.success !== true) throw new Error(`bridge prompt refused: ${JSON.stringify(sent)}`)
      const body = String((await reply).message)
      return JSON.parse(body.slice(body.indexOf(':') + 1)) as Frame
    },
    async close() {
      proc.stdin.end()
      const code = await Promise.race([proc.exited, Bun.sleep(15_000).then(() => {
        proc.kill()
        return -1
      })])
      if (!opts.cwd) rmSync(work, { recursive: true, force: true })
      if (sessions) rmSync(sessions, { recursive: true, force: true })
      return code
    },
  }
}
