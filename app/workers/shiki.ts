// Shiki on its own thread (plans/PERFORMANCE-2.md §3.1). The main thread's `shiki` plugin
// (`utils/shiki-worker.ts`) sends the nodes of a parse that hold code; they are highlighted here by
// `@comark/plugin-shiki`'s own function with its default themes and languages, so they come back
// as the in-thread plugin made them.
import { highlightCodeBlocks } from '@comark/plugin-shiki'
import type { Node } from 'comark'
import type { ShikiReply, ShikiRequest } from '../utils/shiki-worker'

const highlight = async (nodes: Node[]) => (await highlightCodeBlocks({ nodes, frontmatter: {}, meta: {} })).nodes
const reply = (r: ShikiReply) => postMessage(r)

addEventListener('message', async ({ data }: MessageEvent<ShikiRequest>) => {
  const start = performance.now()
  try {
    reply({ id: data.id, nodes: await highlight(data.nodes), ms: performance.now() - start })
  }
  catch (e) {
    reply({ id: data.id, error: e instanceof Error ? e.message : String(e) })
  }
})

// Loading the themes and compiling each grammar costs most on first use, so the languages models
// write most are compiled from launch, one at a time, letting a waiting request in between.
const WARM: [language: string, code: string][] = [
  ['ts', 'import { a } from \'b\'\nexport const x: Map<string, number> = new Map()\nasync function f(y?: number) { return `${y}` } // c'],
  ['js', 'const { a, b } = require(\'c\')\nexport default async (x) => { await a(x, [1, "2"], /re/g) } // d'],
  ['tsx', 'export const A = ({ b }: { b: string }) => <div className="c">{b}</div>'],
  ['vue', '<template>\n  <div :a="b" @click="c(1)">{{ d }}</div>\n</template>'],
  ['bash', 'for f in *.ts; do echo "$f" | grep -q x && rm -rf "$HOME/tmp"; done # c'],
  ['json', '{ "a": [1, true, null], "b": { "c": "d" } }'],
  ['yaml', 'a:\n  - b: 1\n    c: "d" # e'],
]
// Not awaited at the top level, so the module finishes loading and takes requests while it warms.
void (async () => {
  for (const [language, code] of WARM) {
    await highlight([['pre', { language }, ['code', {}, code]]])
    await new Promise(resolve => setTimeout(resolve))
  }
})()
