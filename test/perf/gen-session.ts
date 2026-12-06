// Synthesise omp session files for performance measurement: `<dir>/<stamp>_<uuid>.jsonl`.
//   bun test/perf/gen-session.ts <turns> <sessions dir> <stamp> <cwd> <title>
// prints the file's path, line count and size. `generate` is what test/perf/run.ts calls; `small`
// sessions (one short exchange per turn) are for counts in the thousands, where only the
// sidebar's index of them matters.

const words = 'the session store reads each entry once and the transcript keeps its order while tools run in parallel and the composer waits for the reply so every frame is cheap to apply'.split(' ')
const para = (k: number) => Array.from({ length: k }, (_, i) => words[(i * 7 + k) % words.length]).join(' ')
const code = (lang: string, k: number) => '```' + lang + '\n' + Array.from({ length: k }, (_, i) => lang === 'rust' ? `    let v${i} = items.iter().map(|x| x.len() + ${i}).sum::<usize>(); // step ${i}` : `  const v${i} = items.filter(x => x.id !== ${i}).map(x => ({ ...x, n: ${i} })) // step ${i}`).join('\n') + '\n```'
const md = (k: number) => `## Step ${k}\n\n${para(40)}.\n\n- ${para(12)}\n- ${para(9)} with \`inline code\`\n- **${para(5)}**\n\n${code(k % 2 ? 'ts' : 'rust', 14)}\n\n${para(30)}.\n\n| file | change |\n| --- | --- |\n| a.ts | ${para(4)} |\n| b.rs | ${para(5)} |\n`
const usage = { input: 1200, output: 400, cacheRead: 12000, cacheWrite: 0, totalTokens: 13600, cost: { input: 0.001, output: 0.002, cacheRead: 0, cacheWrite: 0, total: 0.003 } }
const rt = { version: '19.4.5' }

export interface SessionSpec {
  turns: number
  dir: string
  /** The file name's prefix, e.g. `2026-11-20T10-00-00-000Z`. */
  stamp: string
  cwd: string
  title: string
  small?: boolean
  /** The first entry's time; later entries follow 1.5 s apart. */
  start?: number
}

/** Write one session file; resolves with its path and size. */
export async function generate(spec: SessionSpec): Promise<{ path: string, lines: number, bytes: number }> {
  let n = 0
  const id = () => (++n).toString(16).padStart(8, '0')
  let t = spec.start ?? Date.parse('2026-11-20T10:00:00Z')
  const ts = () => new Date((t += 1500)).toISOString()
  const lines: string[] = []
  const sid = crypto.randomUUID()
  // omp refuses a session whose title record isn't padded to 255 bytes.
  const titleBase = { type: 'title', v: 1, title: spec.title, source: 'user', updatedAt: ts(), pad: '' }
  lines.push(JSON.stringify({ ...titleBase, pad: ' '.repeat(255 - JSON.stringify(titleBase).length) }))
  lines.push(JSON.stringify({ type: 'session', version: 3, id: sid, timestamp: ts(), cwd: spec.cwd }))
  let parent: string | null = null
  const push = (e: Record<string, unknown>) => {
    const i = id()
    lines.push(JSON.stringify({ ...e, id: i, parentId: parent, timestamp: ts(), runtime: rt }))
    parent = i
    return i
  }
  push({ type: 'model_change', model: 'ollama/gemma4:latest', resolvedModelIsFallback: false })
  const asst = (content: { type: string, [k: string]: unknown }[]) => push({ type: 'message', message: { role: 'assistant', content, api: 'openai-responses', provider: 'ollama', model: 'gemma4:latest', usage, stopReason: content.some(c => c.type === 'toolCall') ? 'toolUse' : 'stop', timestamp: t } })
  for (let k = 0; k < spec.turns; k++) {
    push({ type: 'message', message: { role: 'user', content: [{ type: 'text', text: `Turn ${k}: ${para(25)}` }], attribution: 'user', timestamp: t } })
    if (spec.small) {
      asst([{ type: 'text', text: `${para(40)}.` }])
      continue
    }
    for (let s = 0; s < 6; s++) {
      const cid = `call_${k}_${s}`
      const kind = ['read', 'bash', 'edit', 'grep', 'read', 'bash'][s]!
      const args = kind === 'read' ? { path: `src/mod${k}/file${s}.ts` } : kind === 'bash' ? { command: `bun test src/mod${k} --filter case${s}` } : kind === 'grep' ? { pattern: `useThing${s}`, path: 'app' } : { input: `[src/mod${k}/file${s}.ts]\n` + para(20) }
      asst([{ type: 'thinking', thinking: para(60), summary: true, duration: 2000 }, ...(s === 2 ? [{ type: 'text', text: md(k * 10 + s) }] : []), { type: 'toolCall', id: cid, name: kind, arguments: args }])
      push({ type: 'custom', customType: 'tool_execution_start', data: { toolCallId: cid, toolName: kind, startedAt: new Date(t).toISOString(), args } })
      const body = Array.from({ length: kind === 'read' ? 180 : 90 }, (_, i) => `${i + 1}: ${para(10)} ${i}`).join('\n')
      const details = kind === 'read' ? { totalLines: 180, displayContent: { text: body, startLine: 1 } } : kind === 'edit' ? { diff: Array.from({ length: 60 }, (_, i) => `${i % 3 ? ' ' : i % 2 ? '+' : '-'}${i + 1}| ${para(8)}`).join('\n') } : { wallTimeMs: 40 }
      push({ type: 'message', message: { role: 'toolResult', toolCallId: cid, toolName: kind, content: [{ type: 'text', text: body }], details, isError: false, timestamp: t } })
    }
    asst([{ type: 'thinking', thinking: para(40), summary: true, duration: 1500 }, { type: 'text', text: md(k * 10 + 9) + '\n\n' + md(k * 10 + 8) }])
  }
  const path = `${spec.dir}/${spec.stamp}_${sid}.jsonl`
  const text = lines.join('\n') + '\n'
  await Bun.write(path, text)
  return { path, lines: lines.length, bytes: text.length }
}

if (import.meta.main) {
  if (process.argv.length < 7) throw new Error('usage: bun test/perf/gen-session.ts <turns> <sessions dir> <stamp> <cwd> <title>')
  const [turns, dir, stamp, cwd, title] = [Number(process.argv[2]), process.argv[3]!, process.argv[4]!, process.argv[5]!, process.argv[6]!]
  const g = await generate({ turns, dir, stamp, cwd, title })
  console.log(g.path, g.lines, 'lines', (g.bytes / 1e6).toFixed(1), 'MB')
}
