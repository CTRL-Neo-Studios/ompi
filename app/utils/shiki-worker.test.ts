// bun test app/utils/shiki-worker.test.ts
import { afterAll, describe, expect, test } from 'bun:test'
import shiki from '@comark/plugin-shiki'
import { createMarkdownParser } from 'comark'
import type { ComarkParsePostState, Node } from 'comark'
import { codeThemes, shikiPlugin, viaWorker } from './shiki-worker'

const SOURCE = `Inline \`const a = 1\`{lang="ts"} and a block:

\`\`\`ts
export const x: Map<string, number> = new Map()
\`\`\`

- a step

  \`\`\`bash
  for f in *.ts; do echo "$f"; done
  \`\`\`
`

const worker = new Worker(new URL('../workers/shiki.ts', import.meta.url), { type: 'module' })
afterAll(() => worker.terminate())

/** The plugin's `post` on a parse that came out as `nodes`, the first `reused` of them kept. */
async function post(highlight: (nodes: Node[]) => Promise<Node[]>, markdown: string, nodes: Node[], reused = 0) {
  const state = { markdown, tree: { nodes, frontmatter: {}, meta: {} }, reusableNodes: nodes.slice(0, reused) } as unknown as ComarkParsePostState
  await shikiPlugin(highlight).post!(state)
  return state.tree.nodes
}

describe('Shiki in a worker', () => {
  test('highlights through the worker exactly as the in-thread plugin does', async () => {
    const options = { registerDefaultPlugins: false } as const
    const inThread = createMarkdownParser({ ...options, plugins: [shiki()] })
    const viaThread = createMarkdownParser({ ...options, plugins: [shikiPlugin(viaWorker(worker))] })
    // Shiki gives up on a line after 500 ms and leaves the rest of it one colour. A cold first pass
    // compiles the grammar's regexes as it goes, which on a slow machine (CI) runs past that, so
    // each side highlights once before the passes that are compared.
    await Promise.all([inThread(SOURCE), viaThread(SOURCE)])
    const [expected, received] = await Promise.all([inThread(SOURCE), viaThread(SOURCE)])
    expect(JSON.stringify(expected.nodes)).toContain('shiki')
    expect(received.nodes).toEqual(expected.nodes)
  }, 30_000)

  test('highlights in the day and night palettes\' code themes when they are given', async () => {
    const parse = createMarkdownParser({ registerDefaultPlugins: false, plugins: [shikiPlugin(viaWorker(worker))] })
    codeThemes.value = { light: 'catppuccin-latte', dark: 'catppuccin-mocha' }
    try {
      const html = JSON.stringify((await parse('```ts\nconst a = 1\n```')).nodes)
      // Latte's mauve for `const` by day, Mocha's at night.
      expect(html).toContain('#8839EF')
      expect(html).toContain('--shiki-dark:#CBA6F7')
    }
    finally {
      codeThemes.value = undefined
    }
  }, 30_000)

  test('a source without code never leaves the thread; reused nodes are not sent again', async () => {
    const sent: Node[][] = []
    const spy = async (nodes: Node[]) => (sent.push(nodes), nodes)
    const nodes: Node[] = [['p', {}, 'one'], ['pre', { language: 'ts' }, ['code', {}, 'a']], ['p', {}, 'two']]
    await post(spy, 'just words', nodes)
    expect(sent).toEqual([])
    await post(spy, '```ts\na\n```', nodes, 2)
    expect(sent).toEqual([[['p', {}, 'two']]])
  })

  test('large nested fences show all source immediately without delaying the adjacent highlighted snippet', async () => {
    const large = 'const value = "<script>"\n'.repeat(2000)
    const parse = createMarkdownParser({ registerDefaultPlugins: false, plugins: [shikiPlugin(viaWorker(worker))] })
    const { nodes } = await parse(`> \`\`\`ts\n${large.trimEnd().split('\n').map(line => `> ${line}`).join('\n')}\n> \`\`\`\n\n\`\`\`ts\nconst n = 1\n\`\`\``)
    expect(nodes[0]).toMatchObject(['blockquote', {}, ['pre', { language: 'ts', deferredCode: large.trimEnd() }]])
    expect(JSON.stringify(nodes[1])).toContain('shiki')
  })

  test('a failed highlight leaves the code plain', async () => {
    const nodes: Node[] = [['pre', { language: 'ts' }, ['code', {}, 'a']]]
    const error = console.error
    console.error = () => {}
    try {
      expect(await post(() => Promise.reject(new Error('gone')), '```ts\na\n```', nodes)).toEqual(nodes)
    }
    finally {
      console.error = error
    }
  })
})
