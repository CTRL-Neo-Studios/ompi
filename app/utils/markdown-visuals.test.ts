// bun test app/utils/markdown-visuals.test.ts
import { describe, expect, test } from 'bun:test'
import { createMarkdownParser } from 'comark'
import { mathToCode, tableChart, visualsPlugin } from './markdown-visuals'

const parse = createMarkdownParser({ registerDefaultPlugins: false, plugins: [visualsPlugin()] })
/** Each element with any of `keys` among its props, as `[tag, those props]`. */
async function marked(md: string, keys: string[]): Promise<[string, Record<string, unknown>][]> {
  const out: [string, Record<string, unknown>][] = []
  const walk = (n: unknown): void => {
    if (!Array.isArray(n)) return
    const props = n[1] as Record<string, unknown>
    const hit = Object.fromEntries(keys.filter(k => k in props).map(k => [k, props[k]]))
    if (Object.keys(hit).length) out.push([n[0] as string, hit])
    n.slice(2).forEach(walk)
  }
  ;(await parse(md)).nodes.forEach(walk)
  return out
}

describe('markdown visuals', () => {
  test('maths in four notations, kept as written; prices, shell variables and code stay text', async () => {
    const md = 'Plan $\\to$ Build, $$\\sum_{i=1}^n x_i$$ and \\(a_b * c_d\\), \\[E = mc^2\\].\n\nIt costs $5 and $10; set $ HOME $ too. Use `$x$` here.\n\n```sh\necho $a$b\n```\n'
    expect(await marked(md, ['math', 'display'])).toEqual([
      ['code', { math: '\\to', display: false }],
      ['code', { math: '\\sum_{i=1}^n x_i', display: true }],
      ['code', { math: 'a_b * c_d', display: false }],
      ['code', { math: 'E = mc^2', display: true }],
    ])
    expect(mathToCode('No maths here: $5 and $10.')).toBe('No maths here: $5 and $10.')
    // An escaped backslash before a bracket or parenthesis is a literal one, not a delimiter.
    expect(mathToCode('C:\\\\[dir\\\\] and f\\\\(x\\\\)')).toBe('C:\\\\[dir\\\\] and f\\\\(x\\\\)')
  })

  test('svg and mermaid fences, also in lists, are marked with their source; other fences not', async () => {
    const md = '```svg\n<svg></svg>\n```\n\n- item\n\n  ```mermaid\n  flowchart LR\n    A --> B\n  ```\n\n```ts\nconst a = 1\n```\n'
    expect(await marked(md, ['drawing', 'diagram'])).toEqual([
      ['pre', { drawing: '<svg></svg>' }],
      ['pre', { diagram: 'flowchart LR\n  A --> B' }],
    ])
  })

  test('names of files and commits are marked, a link to a file too; web links, words and fences are not', async () => {
    const md = 'See `src/a.ts:42`, [the store](src/my%20store.ts#L3), `fb2a07e`, [docs](https://x.dev/a.ts), [here](#top) and `npm`.\n\n```\nsrc/b.ts\n```\n'
    expect(await marked(md, ['names', 'href'])).toEqual([
      ['code', { names: 'src/a.ts:42' }],
      ['code', { names: 'src/my store.ts#L3', href: 'src/my%20store.ts#L3' }],
      ['code', { names: 'fb2a07e' }],
      ['a', { href: 'https://x.dev/a.ts' }],
      ['a', { href: '#top' }],
    ])
  })

  test('inline code that may name an artifact is marked with the name; paths, words and fences are not', async () => {
    const md = 'See `local://artifacts/sales.csv`, `trip-plan.md`, `src/app.vue`, `local://artifacts/a/b.md` and `npm`.\n\n```\nnotes.md\n```\n'
    expect(await marked(md, ['artifact'])).toEqual([
      ['code', { artifact: 'sales.csv' }],
      ['code', { artifact: 'trip-plan.md' }],
      ['code', { artifact: 'a/b.md' }],
    ])
  })

  test('a table of numbers gets a chart of its number columns; labels, text, mixed units and negatives do not', async () => {
    const md = '| Build | Cold | Warm | Note |\n|---|---|---|---|\n| Vite | 1,200 ms | 300 ms | fast |\n| Webpack | 4.5 s | 900 ms | slow |\n'
    expect(await marked(md, ['chart'])).toEqual([['table', { chart: { labels: ['Vite', 'Webpack'], series: [{ name: 'Warm', values: [300, 900] }] } }]])
    expect(tableChart(['Year', 'Sales'], [['2023', '5'], ['2024', '7']])).toBeUndefined()
    expect(tableChart(['Item', 'Delta'], [['a', '-3'], ['b', '4']])).toBeUndefined()
    expect(tableChart(['Item', 'Count'], [['only', '3']])).toBeUndefined()
  })
})
