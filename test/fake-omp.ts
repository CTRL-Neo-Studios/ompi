#!/usr/bin/env bun
/**
 * A fake `omp` for tests. It answers discovery (`--version`, `config path`) and, under
 * `--mode rpc-ui`, plays a scenario file over stdin/stdout the way real omp would.
 *
 * Environment:
 *   FAKE_OMP_SCENARIO  path to a scenario (.jsonl); required for `--mode rpc-ui`
 *   FAKE_OMP_LOG       optional; appends {"argv"}, {"in"} and {"out"} JSON lines for assertions
 *   FAKE_OMP_VERSION   optional; what `--version` reports (default 19.4.4)
 *   FAKE_OMP_EXIT_DELAY_MS optional; how long to take to exit once stdin closes
 *
 * The scenario format is described in test/recording.ts.
 */
import { appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Frame, type Step, loadScenario, matches, substitute } from './recording'

const argv = process.argv.slice(2)
const log = process.env.FAKE_OMP_LOG
const note = (entry: object) => {
  if (log) appendFileSync(log, `${JSON.stringify(entry)}\n`)
}
note({ argv })

const stdout = Bun.stdout.writer()
const stderr = Bun.stderr.writer()

async function quit(code: number, message?: string): Promise<never> {
  if (message) stderr.write(`${message}\n`)
  await stdout.flush()
  await stderr.flush()
  process.exit(code)
}

if (argv[0] === '--version') {
  stdout.write(`omp/${process.env.FAKE_OMP_VERSION ?? '19.4.4'}\n`)
  await quit(0)
}
if (argv[0] === 'config' && argv[1] === 'path') {
  stdout.write(`${join(tmpdir(), 'fake-omp-agent')}\n`)
  await quit(0)
}
if (argv[0] !== '--mode' || argv[1] !== 'rpc-ui') {
  await quit(2, `fake-omp: unsupported arguments: ${argv.join(' ')}`)
}

const file = process.env.FAKE_OMP_SCENARIO
if (!file) await quit(2, 'fake-omp: FAKE_OMP_SCENARIO is not set')
const scenario = loadScenario(await Bun.file(file!).text())
const defaults = scenario.meta.defaults ?? {}

// ---- output ---------------------------------------------------------------------------

let maxFrameBytes = Number.POSITIVE_INFINITY
let chunked = false
let chunkSeq = 0

function emit(frame: Frame, forceChunks?: number) {
  if (frame.type === 'ready' && typeof frame.maxFrameBytes === 'number') maxFrameBytes = frame.maxFrameBytes
  note({ out: frame })
  const text = JSON.stringify(frame)
  const bytes = Buffer.from(text)
  if (!forceChunks && (!chunked || bytes.length <= maxFrameBytes)) {
    stdout.write(`${text}\n`)
    void stdout.flush()
    return
  }
  // Base64 grows by 4/3; leave room for the envelope so every chunk line fits.
  const room = Number.isFinite(maxFrameBytes) ? Math.floor(((maxFrameBytes - 256) * 3) / 4) : bytes.length
  const count = Math.max(forceChunks ?? 1, Math.ceil(bytes.length / room))
  const size = Math.ceil(bytes.length / count)
  const chunkId = `fake-${++chunkSeq}`
  for (let index = 0; index < count; index++) {
    const data = bytes.subarray(index * size, (index + 1) * size).toString('base64')
    stdout.write(`${JSON.stringify({ type: 'rpc_chunk', chunkId, index, count, byteLength: bytes.length, data })}\n`)
  }
  void stdout.flush()
}

function respond(input: Frame, template: Frame) {
  const reply = substitute(template, String(input.id ?? ''))
  if (input.type === 'negotiate_protocol' && reply.success === true && input.protocolVersion === 2) chunked = true
  emit(reply)
}

// ---- input ----------------------------------------------------------------------------

const queue: Frame[] = []
let wake: (() => void) | undefined
let closed = false
let scriptDone = false

function unscripted(f: Frame) {
  if (f.id === undefined || f.type === 'extension_ui_response') return
  emit({ type: 'response', id: f.id, command: f.type, success: false, error: `fake-omp: unscripted command ${String(f.type)}` })
}

function accept(f: Frame) {
  note({ in: f })
  const template = typeof f.type === 'string' ? defaults[f.type] : undefined
  if (template) return respond(f, template)
  if (scriptDone) return unscripted(f)
  queue.push(f)
  wake?.()
}

void (async () => {
  const decoder = new TextDecoder()
  let buf = ''
  for await (const chunk of Bun.stdin.stream()) {
    buf += decoder.decode(chunk, { stream: true })
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line) continue
      try {
        accept(JSON.parse(line) as Frame)
      }
      catch {
        stderr.write(`fake-omp: ignoring a line that is not JSON: ${line.slice(0, 120)}\n`)
      }
    }
  }
  closed = true
  wake?.()
})()

async function next(timeout: number): Promise<Frame | undefined> {
  const deadline = Date.now() + timeout
  while (!queue.length) {
    if (closed) return undefined
    const left = deadline - Date.now()
    if (left <= 0) await quit(4, `fake-omp: timed out after ${timeout} ms waiting for input`)
    await new Promise<void>((resolve) => {
      wake = resolve
      setTimeout(resolve, left)
    })
    wake = undefined
  }
  return queue.shift()
}

// ---- script ---------------------------------------------------------------------------

let hang = false
let last: Frame | undefined

async function run(step: Step) {
  if ('out' in step) return emit(last ? substitute(step.out, String(last.id ?? '')) : step.out, step.chunks)
  if ('raw' in step) return void stdout.write(`${step.raw}\n`)
  if ('stderr' in step) return void stderr.write(`${step.stderr}\n`)
  if ('sleep' in step) {
    await stdout.flush()
    return void (await Bun.sleep(step.sleep))
  }
  if ('hang' in step) return void (hang = step.hang)
  if ('exit' in step) return quit(step.exit)
  if ('expect' in step) {
    await stdout.flush()
    const got = await next(step.timeout ?? 10_000)
    if (!got) await quit(0)
    if (!matches(got, step.expect)) {
      await quit(3, `fake-omp: expected ${JSON.stringify(step.expect)}\n          got ${JSON.stringify(got)}`)
    }
    last = got
    return
  }
  if ('reply' in step) {
    if (!last) await quit(2, 'fake-omp: reply without a preceding expect')
    return respond(last!, step.reply)
  }
}

for (const step of scenario.steps) await run(step)
await stdout.flush()
scriptDone = true
for (const f of queue.splice(0)) unscripted(f)

// Like omp: stay up until stdin closes, then exit 0 (unless the scenario hangs).
while (!closed || hang) {
  await new Promise<void>((resolve) => {
    wake = resolve
    setTimeout(resolve, 1000)
  })
  await stdout.flush()
}
// FAKE_OMP_EXIT_DELAY_MS: take this long to shut down, as omp does while it flushes a session.
const delay = Number(process.env.FAKE_OMP_EXIT_DELAY_MS ?? 0)
if (delay > 0) await Bun.sleep(delay)
await quit(0)
