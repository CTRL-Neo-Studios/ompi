// Synthesise omp session files for performance measurement: `<dir>/<stamp>_<uuid>.jsonl`.
//   bun test/perf/gen-session.ts <turns> <sessions dir> <stamp> <cwd> <title>
// prints the file's path, line count and size. `generate` is what test/perf/run.ts calls; `small`
// sessions (one short exchange per turn) are for counts in the thousands, where only the
// sidebar's index of them matters.

const words = 'the session store reads each entry once and the transcript keeps its order while tools run in parallel and the composer waits for the reply so every frame is cheap to apply'.split(' ')
const para = (k: number) => Array.from({ length: k }, (_, i) => words[(i * 7 + k) % words.length]).join(' ')
const code = (lang: string, k: number) => '```' + lang + '\n' + Array.from({ length: k }, (_, i) => lang === 'rust' ? `    let v${i} = items.iter().map(|x| x.len() + ${i}).sum::<usize>(); // step ${i}` : `  const v${i} = items.filter(x => x.id !== ${i}).map(x => ({ ...x, n: ${i} })) // step ${i}`).join('\n') + '\n```'
const md = (k: number) => `## Step ${k}\n\n${para(40)}.\n\n- ${para(12)}\n- ${para(9)} with \`inline code\`\n- **${para(5)}**\n\n${code(k % 2 ? 'ts' : 'rust', 14)}\n\n${para(30)}.\n\n| file | change |\n| --- | --- |\n| a.ts | ${para(4)} |\n| b.rs | ${para(5)} |\n`
// The mixed history's extras (plans/W25-performance.md §3.3).
/** A 16×16 PNG, as an image in a message or a tool result carries it. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAKklEQVR4nGNgGAWjYBSMglEwCkbBKBgFo2AUjIJRMApGwSgYBaNgFIwCAgAH0AABmBC2RQAAAABJRU5ErkJggg=='
/** A table OmpTable draws a chart under: labels, then numbers in one unit. */
const chartTable = (k: number) => `| step | ms | hits |\n| --- | --- | --- |\n${['parse', 'layout', 'paint', 'commit', 'idle'].map((s, i) => `| ${s} | ${(k * 7 + i * 13) % 90 + 5} | ${(k + i * 11) % 60 + 1} |`).join('\n')}\n`
/** Past 30 rows: a table with no chart, every cell a component. */
const bigTable = (k: number) => `| file | owner | lines | change |\n| --- | --- | --- | --- |\n${Array.from({ length: 40 }, (_, i) => `| src/mod${k}/f${i}.ts | ${words[i % words.length]} | ${100 + i * 7} | ${para(6)} |`).join('\n')}\n`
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
  /** Every few turns also: an image, mentions, a review, an artifact, a commit, a chart and a
   *  40-row table. */
  mixed?: boolean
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
    const mention = spec.mixed && k % 5 === 0
    const text = `Turn ${k}: ${para(25)}${mention ? ` See @src/mod${k}/file0.ts and @src/mod${k}/` : ''}`
    push({ type: 'message', message: { role: 'user', content: [{ type: 'text', text }, ...(mention ? [{ type: 'image', data: PNG, mimeType: 'image/png' }] : [])], attribution: 'user', timestamp: t } })
    if (mention) push({ type: 'message', message: { role: 'fileMention', files: [{ path: `src/mod${k}/file0.ts`, content: `[file0.ts#0127]\n${Array.from({ length: 40 }, (_, i) => `${i + 1}:${para(6)}`).join('\n')}`, lineCount: 40 }, { path: `src/mod${k}/`, content: 'file0.ts\nfile1.ts\nfile2.ts', lineCount: 3 }] } })
    if (spec.small) {
      asst([{ type: 'text', text: `${para(40)}.` }])
      continue
    }
    const tool = (cid: string, name: string, args: Record<string, unknown>, content: { type: string, [k: string]: unknown }[], details: Record<string, unknown> = {}) => {
      asst([{ type: 'thinking', thinking: para(30), summary: true, duration: 1200 }, { type: 'toolCall', id: cid, name, arguments: args }])
      push({ type: 'custom', customType: 'tool_execution_start', data: { toolCallId: cid, toolName: name, startedAt: new Date(t).toISOString(), args } })
      push({ type: 'message', message: { role: 'toolResult', toolCallId: cid, toolName: name, content, details, isError: false, timestamp: t } })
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
    if (spec.mixed && k % 9 === 4) tool(`img_${k}`, 'read', { path: `docs/shot${k}.png` }, [{ type: 'text', text: `Read image docs/shot${k}.png` }, { type: 'image', data: PNG, mimeType: 'image/png' }])
    if (spec.mixed && k % 6 === 2) tool(`art_${k}`, 'write', { path: `local://artifacts/report-${k}.html`, content: `<h1>Report ${k}</h1><p>${para(30)}</p>` }, [{ type: 'text', text: `Wrote local://artifacts/report-${k}.html` }])
    if (spec.mixed && k % 7 === 3) {
      const cid = `review_${k}`
      tool(cid, 'task', { agent: 'reviewer', tasks: [{ id: 'r1', description: 'Review the change' }] }, [{ type: 'text', text: 'r1 completed' }])
      const finding = (i: number) => ({ title: `Finding ${i}: ${para(6)}`, body: para(30), priority: i % 4, confidence: 0.8, file_path: `src/mod${k}/file${i}.ts`, line_start: 4 + i, line_end: 9 + i })
      push({ type: 'custom', customType: 'job_result', data: { toolCallId: cid, toolName: 'task', result: { details: { progress: [{ id: 'r1', agent: 'reviewer', status: 'completed', extractedToolData: { yield: [{ type: null, status: 'success', data: { overall_correctness: 'incorrect', explanation: para(40), confidence: 0.9, findings: [0, 1, 2].map(finding) } }] } }] } } } })
    }
    if (spec.mixed && k % 8 === 5) tool(`commit_${k}`, 'eval', { code: `await commit.commit('Finish step ${k}')` }, [{ type: 'text', text: `[main ${(0x67EDE9AB + k).toString(16)}] Finish step ${k}\n2 path(s): src/mod${k}/file0.ts, src/mod${k}/file1.ts` }])
    const extra = spec.mixed && k % 4 === 1 ? `\n\n${chartTable(k)}\n\n${bigTable(k)}` : ''
    asst([{ type: 'thinking', thinking: para(40), summary: true, duration: 1500 }, { type: 'text', text: md(k * 10 + 9) + '\n\n' + md(k * 10 + 8) + extra }])
  }
  const path = `${spec.dir}/${spec.stamp}_${sid}.jsonl`
  const text = lines.join('\n') + '\n'
  await Bun.write(path, text)
  return { path, lines: lines.length, bytes: text.length }
}

if (import.meta.main) {
  if (process.argv.length < 7) throw new Error('usage: bun test/perf/gen-session.ts <turns> <sessions dir> <stamp> <cwd> <title> [mixed]')
  const [turns, dir, stamp, cwd, title] = [Number(process.argv[2]), process.argv[3]!, process.argv[4]!, process.argv[5]!, process.argv[6]!]
  const g = await generate({ turns, dir, stamp, cwd, title, mixed: process.argv[7] === 'mixed' })
  console.log(g.path, g.lines, 'lines', (g.bytes / 1e6).toFixed(1), 'MB')
}
