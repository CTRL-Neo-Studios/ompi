#!/usr/bin/env bun
/**
 * Record a session with real omp into a scenario file the fake can play back.
 *
 *   bun test/record.ts --model ollama/gemma4:latest --out test/recordings/omp-19.4.4-turn.jsonl
 *
 * omp runs in an empty temporary directory with extensions, skills, rules and context files
 * off. Paths, the user name and the host name are replaced with placeholders. The recording
 * still holds whatever omp reports about itself (models, settings), so read it before
 * committing it: the repository is public.
 */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, hostname, tmpdir, userInfo } from 'node:os'
import { basename, join } from 'node:path'
import { parseArgs } from 'node:util'
import type { Frame, Step } from './recording'

const { values: opt } = parseArgs({
  options: {
    model: { type: 'string', default: 'ollama/gemma4:latest' },
    out: { type: 'string' },
    omp: { type: 'string', default: 'omp' },
    prompt: { type: 'string', default: 'Reply with exactly these words and nothing else: hello from omp' },
  },
})
if (!opt.out) throw new Error('--out is required')

const work = realpathSync(mkdtempSync(join(tmpdir(), 'ompi-rec-cwd-')))
const sessions = realpathSync(mkdtempSync(join(tmpdir(), 'ompi-rec-sessions-')))
const version = (await Bun.$`${opt.omp} --version`.text()).trim().replace(/^omp\//, '')

const proc = Bun.spawn([
  opt.omp, '--mode', 'rpc-ui', '--model', opt.model!, '--session-dir', sessions,
  '--no-extensions', '--no-skills', '--no-rules', '--no-context-files', '--no-title', '--no-lsp', '--offline',
], { cwd: work, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })

const steps: Step[] = []
const waiting = new Map<string, (f: Frame) => void>()
const listeners: ((f: Frame) => void)[] = []
let seq = 0
let lastId: string | undefined

function send(frame: Frame) {
  const { id: _, ...pattern } = frame
  steps.push({ expect: pattern })
  proc.stdin.write(`${JSON.stringify(frame)}\n`)
  proc.stdin.flush()
}

function request(frame: Frame): Promise<Frame> {
  const id = `r${++seq}`
  lastId = id
  const p = new Promise<Frame>(resolve => waiting.set(id, resolve))
  send({ ...frame, id })
  return p
}

function until(pred: (f: Frame) => boolean, ms = 180_000): Promise<Frame> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timed out waiting (${ms} ms)`)), ms)
    listeners.push((f) => {
      if (pred(f)) {
        clearTimeout(t)
        resolve(f)
      }
    })
  })
}

function receive(f: Frame) {
  const resolve = f.type === 'response' && typeof f.id === 'string' ? waiting.get(f.id) : undefined
  if (resolve) {
    waiting.delete(f.id as string)
    steps.push({ reply: { ...f, id: '$id' } })
    resolve(f)
  }
  else {
    // Events that echo the last request's id (prompt_result) replay with the fake's id.
    steps.push({ out: lastId ? JSON.parse(JSON.stringify(f).split(`"${lastId}"`).join('"$id"')) as Frame : f })
  }
  for (const l of listeners) l(f)
}

// stdout: lines, with rpc_chunk sequences reassembled into the frame they carry.
void (async () => {
  const decoder = new TextDecoder()
  let buf = ''
  let parts: string[] = []
  for await (const chunk of proc.stdout) {
    buf += decoder.decode(chunk, { stream: true })
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line) continue
      const f = JSON.parse(line) as Frame
      if (f.type === 'rpc_chunk') {
        parts.push(f.data as string)
        if (parts.length === f.count) {
          receive(JSON.parse(Buffer.from(parts.join(''), 'base64').toString('utf8')) as Frame)
          parts = []
        }
        continue
      }
      receive(f)
    }
  }
})()
const stderr = new Response(proc.stderr).text()

await until(f => f.type === 'ready', 60_000)
for (const cmd of [
  { type: 'negotiate_protocol', protocolVersion: 2 },
  { type: 'set_event_filter', events: null, messageUpdates: 'delta' },
  { type: 'set_ask_dialog', enabled: true },
  { type: 'get_state' },
]) {
  const r = await request(cmd)
  if (r.success !== true) throw new Error(`${cmd.type} failed: ${JSON.stringify(r)}`)
}
const settled = until(f => f.type === 'agent_end' && f.isTerminal !== false)
await request({ type: 'prompt', message: opt.prompt })
await settled
await Bun.sleep(500)
await request({ type: 'get_entries' })
proc.stdin.end()
const code = await proc.exited

// ---- scrub ----------------------------------------------------------------------------

const user = userInfo().username
const swaps: [string, string][] = [
  [work, '/work/project'],
  [join(tmpdir(), basename(work)), '/work/project'],
  [sessions, '/work/sessions'],
  [join(tmpdir(), basename(sessions)), '/work/sessions'],
  [realpathSync(tmpdir()), '/tmp'],
  [tmpdir(), '/tmp'],
  [homedir(), '/home/user'],
  [hostname(), 'host'],
]
// The system prompt and tool dump describe the machine omp runs on; tests never read them.
function blank(step: Step): Step {
  if (!('reply' in step) || step.reply.command !== 'get_state') return step
  const data = { ...(step.reply.data as Frame) }
  for (const k of ['systemPrompt', 'dumpTools']) if (k in data) data[k] = `<removed by test/record.ts>`
  return { reply: { ...step.reply, data } }
}

function scrub(text: string): string {
  for (const [from, to] of swaps) text = text.split(from).join(to)
  return text.replace(new RegExp(`\\b${user}\\b`, 'g'), 'user')
}

const meta = {
  omp: version,
  recorded: new Date().toISOString().slice(0, 10),
  description: `handshake, get_state, one prompt (${opt.model}), get_entries, clean exit (code ${code})`,
}
const body = [{ meta }, ...steps.map(blank)].map(s => scrub(JSON.stringify(s))).join('\n')
writeFileSync(opt.out, `${body}\n`)
rmSync(work, { recursive: true, force: true })
rmSync(sessions, { recursive: true, force: true })
console.log(`wrote ${steps.length} steps to ${opt.out} (omp exited ${code})`)
const err = (await stderr).trim()
if (err) console.log(`omp stderr:\n${scrub(err)}`)
