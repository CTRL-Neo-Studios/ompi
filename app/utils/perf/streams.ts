// Synthetic omp frames for the perf workloads (plans/PERFORMANCE.md M1). They are the frames omp
// sends, fed into a session's own frame callback, so the reducer and the render do exactly the
// work a model's reply causes. Pure: the probe paces them at `rate` frames per second.

export type Raw = Record<string, unknown>
export interface Stream {
  rate: number
  frames: Iterable<Raw>
}

// Realistic markdown, so the renderer parses and highlights what a real reply contains.
const TEXT = `## Where the time goes

The reducer runs once per frame and the transcript re-renders **every** message, so a long session pays for its whole history on each token. \`cloneLive\` copies the turn, and \`messages\` rebuilds each group's metadata on every delta.

- Batch frames per animation frame and assign \`core\` once.
- Keep settled groups *referentially equal* between frames.
- Render the live turn as its own component, after the list.

1. Measure first: frame times, input latency and update counts.
2. Then fix in the order the numbers give.

| Workload | Before | After |
| --- | ---: | ---: |
| prose-200 into 40 turns | 7.8 fps | 120 fps |
| typing while streaming | 64 ms | 9 ms |

> Judged on WKWebView, production build; Chromium numbers are for attribution only.

`
const CODE = `\`\`\`ts
export function flush(queue: Frame[], core: SessionCore): SessionCore {
  let next = core
  for (const f of queue) next = reduce(next, f).state
  return next
}
\`\`\`

`
const PROSE = TEXT + CODE
const MESSAGE = 'perf-reply'

const words = (text: string): string[] => text.match(/\S+\s*/g) ?? []

function* cycle<T>(items: T[]): Generator<T> {
  for (;;) yield* items
}

const delta = (delta: string, kind: 'text_delta' | 'thinking_delta', messageId = MESSAGE): Raw =>
  ({ type: 'message_update', messageId, assistantMessageEvent: { type: kind, contentIndex: 0, delta } })

/** Deltas of one to four words, as models stream them, until `source` runs out or `limit`. */
function* deltas(source: Iterator<string>, kind: 'text_delta' | 'thinking_delta', limit = Infinity, messageId = MESSAGE): Generator<Raw> {
  for (let i = 0; i < limit; i++) {
    let d = ''
    for (let k = 0; k <= i % 4; k++) {
      const n = source.next()
      if (n.done) break
      d += n.value
    }
    if (!d) return
    yield delta(d, kind, messageId)
  }
}

/** A whole turn: the app starts streaming, then syncs and settles after `turn_end`/`agent_end`. */
function* turn(body: Iterable<Raw>): Generator<Raw> {
  yield { type: 'agent_start' }
  yield* body
  yield { type: 'turn_end' }
  yield { type: 'agent_end' }
  yield { type: 'session_settled' }
}

/** A finite turn spread evenly over `seconds`. */
function over(seconds: number, body: Iterable<Raw>): Stream {
  const frames = [...turn(body)]
  return { rate: Math.ceil(frames.length / seconds), frames }
}

const textOf = (text: string): Raw[] => [{ type: 'text', text }]

function longReply(): string {
  let out = ''
  for (let i = 1; i <= 40; i++) {
    out += `### Part ${i}\n\n`
    while (out.length < i * 2500 - CODE.length) out += TEXT
    out += CODE
  }
  return out
}

function codeLines(): string[] {
  const lines = ['```ts\n']
  for (let i = 0; i < 5000; i++) lines.push(`const value${i} = compute(${i}, 'perf', { retries: ${i % 7} }) // line ${i}\n`)
  lines.push('```\n')
  return lines
}

function table(): string {
  let out = '| # | Agent | Status | Cost | Notes |\n| ---: | --- | --- | ---: | --- |\n'
  for (let i = 1; i <= 200; i++) out += `| ${i} | agent-${i} | ${i % 9 ? 'done' : 'failed'} | $0.${String(i % 100).padStart(2, '0')} | read \`src/file-${i}.ts\` |\n`
  return out
}

function* tools(count: number): Generator<Raw> {
  for (let i = 0; i < count; i++) {
    const toolCallId = `perf-tool-${i}`
    const [toolName, args] = i % 2 ? ['bash', { command: `rg -n "flush" src/part-${i}` }] : ['read', { path: `src/file-${i}.ts` }]
    yield { type: 'tool_execution_start', toolCallId, toolName, args }
    yield { type: 'tool_execution_update', toolCallId, toolName, partialResult: { content: textOf(`partial output ${i}\n`) } }
    yield { type: 'tool_execution_end', toolCallId, toolName, result: { content: textOf(`${CODE}line ${i}\n`) } }
  }
}

/** A turn of several steps, as an agent works: each step thinks, runs a tool and ends (`turn_end`,
 *  which syncs the session), then the last thinks and writes a reply. Between steps thoughts fold
 *  and the live turn becomes saved messages: what the transcript must hold its end through. */
function* steps(count: number): Generator<Raw> {
  const thought = cycle(words(TEXT))
  for (let i = 0; i < count; i++) {
    const messageId = `perf-step-${i}`
    yield* deltas(thought, 'thinking_delta', 40, messageId)
    const toolCallId = `perf-step-tool-${i}`
    yield { type: 'tool_execution_start', toolCallId, toolName: 'read', args: { path: `src/file-${i}.ts` } }
    yield { type: 'tool_execution_end', toolCallId, toolName: 'read', result: { content: textOf(`line ${i}\n`) } }
    yield { type: 'turn_end' }
  }
  const messageId = `perf-step-${count}`
  yield* deltas(thought, 'thinking_delta', 40, messageId)
  yield* deltas(cycle(words(PROSE)), 'text_delta', 200, messageId)
}

/** One bash call whose output grows by 1 KB per update to 1 MB, sent whole each time like omp. */
function* bash(): Generator<Raw> {
  const line = `${'perf output '.repeat(5).padEnd(63, '.')}\n`
  const out = line.repeat(16 * 1024)
  const toolCallId = 'perf-bash'
  const toolName = 'bash'
  yield { type: 'tool_execution_start', toolCallId, toolName, args: { command: 'yes "perf output" | head -c 1048576' } }
  for (let n = 1024; n <= out.length; n += 1024) yield { type: 'tool_execution_update', toolCallId, toolName, partialResult: { content: textOf(out.slice(0, n)) } }
  yield { type: 'tool_execution_end', toolCallId, toolName, result: { content: textOf(out) } }
}

/** The page `artifact-stream` writes, and where. */
export const STREAM_PAGE = 'stream-page.html'

/** A `write` of a `lines`-line page into the artifacts folder, streamed as omp streams a tool
 *  call the model writes: `toolcall_delta`s of a few tokens' worth of the arguments' JSON, each
 *  frame carrying the message so far, then the call running and ending. */
function* pageWrite(lines: number): Generator<Raw> {
  const toolCallId = 'perf-write'
  const partial = { role: 'assistant', content: [{ type: 'toolCall', id: toolCallId, name: 'write', arguments: {} }] }
  const ev = (type: string, delta?: string): Raw => ({ type: 'message_update', messageId: MESSAGE, assistantMessageEvent: { type, contentIndex: 0, delta, partial } })
  const page = ['<!doctype html>', '<html lang="en">', '<head>', '<style>', '  .row { display: flex; gap: 8px; padding: 2px 0; }', '</style>', '</head>', '<body>']
  while (page.length < lines - 2) page.push(`  <div class="row"><span>${page.length}</span><span>Row ${page.length} of the streamed page, with a little text.</span></div>`)
  page.push('</body>', '</html>')
  const path = `local://artifacts/${STREAM_PAGE}`
  const json = JSON.stringify({ path, content: page.join('\n') })
  yield ev('toolcall_start')
  // About four tokens a delta.
  for (let i = 0; i < json.length; i += 16) yield ev('toolcall_delta', json.slice(i, i + 16))
  yield ev('toolcall_end')
  yield { type: 'tool_execution_start', toolCallId, toolName: 'write', args: { path, content: page.join('\n') } }
  yield { type: 'tool_execution_end', toolCallId, toolName: 'write', result: { content: textOf(`Wrote ${lines} lines to ${path}`) } }
}

/** `count` agents under one task call, each reporting progress `perSecond` times a second. */
function* agents(count: number, seconds: number, perSecond: number): Generator<Raw> {
  const parentToolCallId = 'perf-task'
  const ids = Array.from({ length: count }, (_, i) => `perf-agent-${i}`)
  yield { type: 'tool_execution_start', toolCallId: parentToolCallId, toolName: 'task', args: { agent: 'task', tasks: ids.map(id => ({ id, description: `Audit ${id}` })) } }
  for (const [index, id] of ids.entries()) yield { type: 'subagent_lifecycle', payload: { id, index, agent: 'task', status: 'started', description: `Audit ${id}`, parentToolCallId } }
  const ticks = seconds * perSecond
  for (let t = 0; t < ticks; t++) {
    for (const [index, id] of ids.entries()) {
      yield {
        type: 'subagent_progress',
        payload: {
          parentToolCallId,
          progress: {
            id,
            index,
            agent: 'task',
            status: 'running',
            description: `Audit ${id}`,
            assignment: 'Read the reducer and report every derived value that changes identity per frame.',
            recentTools: [{ tool: 'read', args: `src/file-${t}.ts`, isError: false, endMs: t * 100 }],
            recentOutput: [`step ${t}: checked src/file-${t}.ts`],
            streaming: { kind: 'text' },
            toolCount: t,
            requests: t,
            cost: t / 1000,
            durationMs: t * 100,
          },
        },
      }
    }
  }
  for (const [index, id] of ids.entries()) yield { type: 'subagent_lifecycle', payload: { id, index, agent: 'task', status: 'completed', parentToolCallId } }
  yield { type: 'tool_execution_end', toolCallId: parentToolCallId, toolName: 'task', result: { content: textOf(`${count} agents done`) } }
}

/** The stream behind a workload name, lasting about `seconds`; undefined for other workloads. */
export function streamOf(workload: string, seconds: number): Stream | undefined {
  const prose = /^prose-(\d+)$/.exec(workload)
  if (prose) {
    const rate = Number(prose[1])
    return { rate, frames: turn(deltas(cycle(words(PROSE)), 'text_delta', rate * seconds)) }
  }
  const crew = /^agents-(\d+)$/.exec(workload)
  if (crew) return { rate: Number(crew[1]) * 10, frames: turn(agents(Number(crew[1]), seconds, 10)) }
  switch (workload) {
    case 'thinking':
      return { rate: 200, frames: turn(deltas(cycle(words(TEXT)), 'thinking_delta', 200 * seconds)) }
    case 'long-reply':
      return over(seconds, deltas(words(longReply())[Symbol.iterator](), 'text_delta'))
    case 'code-5000':
      return over(seconds, codeLines().map(l => delta(l, 'text_delta')))
    case 'table-200':
      return over(seconds, deltas(words(table())[Symbol.iterator](), 'text_delta'))
    case 'tools-200':
      return over(seconds, tools(200))
    case 'bash-1mb':
      return over(seconds, bash())
    case 'artifact-stream':
      return over(seconds, pageWrite(2000))
    case 'steps':
      return over(seconds, steps(6))
  }
}

/** `chars` characters of a reply's markdown, for pasting into the composer. */
export const pasteText = (chars: number): string => PROSE.repeat(Math.ceil(chars / PROSE.length)).slice(0, chars)
