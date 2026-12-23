// What a reply draws besides its text (plans/W13 §2, W13.1 and W13.5), as omp's terminal shows it:
// ```svg drawings and ```mermaid diagrams as pictures (`OmpPre`), maths in `$…$`, `$$…$$`,
// `\(…\)` and `\[…\]` (`OmpCode`), and a chart under a table of numbers (`OmpTable`). Also the
// artifacts a reply names in code, which open them (plans/W19-artifact-fold.md §3.3).
import type { ComarkPlugin, Node } from 'comark'
import { artifactOfUrl } from '~/utils/omp/artifacts'
import { commitName, fileName } from '~/utils/omp/file-names'

/** Starts the text of an inline code span that holds maths, then `i` (inline) or `d` (display). */
const MATH = '\u2063'
/** Starts the text of an inline code span that is a mention in a user's bubble (plans/W15 §3.2,
 *  `bubbleMarkdown`): the path follows. */
export const MENTION = '\u2064'
/** Starts one that is a link omp's other mentions write (`pr://3`, `session://…`), and one that
 *  is a magic keyword, in a user's bubble (plans/W42 §3.1, §3.9). */
export const LINK = '\u2062'
export const KEYWORD = '\u2061'

// In order: a fenced code block (left alone), an inline code span (left alone), display maths,
// then inline maths. Inline `$…$` follows pandoc: no space just inside the dollars and no digit
// after the closing one, so prices ("$5 and $10") stay text.
const TOKEN = /(^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\2[^\S\n]*(?=\n|$)|$(?![\s\S])))|(`+)[\s\S]*?\3|\$\$([\s\S]+?)\$\$|(?<!\\)\\\[([\s\S]+?)\\\]|(?<!\\)\\\(([\s\S]+?)\\\)|\$(?=[^\s$])([^$\n]*?[^\s$\\])\$(?!\d)/gm

/** `markdown` with its maths as marked inline code, which the parser keeps as written: no
 *  emphasis from `_` or `*`, no escapes eaten. */
export function mathToCode(markdown: string): string {
  if (!/[$\\]/.test(markdown)) return markdown
  return markdown.replace(TOKEN, (all, fence?: string, _f?: string, ticks?: string, dd?: string, sq?: string, par?: string, d?: string) => {
    if (fence || ticks) return all
    const display = dd ?? sq
    const latex = (display ?? par ?? d ?? '').trim()
    if (!latex || latex.endsWith('`')) return all
    const run = '`'.repeat(Math.max(0, ...[...latex.matchAll(/`+/g)].map(m => m[0].length)) + 1)
    return `${run}${MATH}${display === undefined ? 'i' : 'd'}${latex.replace(/\n/g, ' ')}${run}`
  })
}

export interface Chart {
  labels: string[]
  series: { name: string, values: number[] }[]
}

const MAX_ROWS = 30
const MAX_SERIES = 4
const NUMBER = /^([-+]?)[$€£¥]?\s*(\d[\d,]*(?:\.\d+)?|\.\d+)\s*(%|×|x|[a-zA-Zµ/]{1,4})?$/
/** A cell's number and its unit ("" for none). */
export const numberOf = (text: string): { n: number, unit: string } | undefined => {
  const m = NUMBER.exec(text.trim())
  return m ? { n: Number(m[2]!.replace(/,/g, '')) * (m[1] === '-' ? -1 : 1), unit: m[3] ?? '' } : undefined
}
/** A table worth charting: a column of labels, then up to four columns where every row holds
 *  a number in one unit (1,200 ms and 4.5 s don't compare as written). Negative values, one
 *  row, or more than MAX_ROWS rows get no chart. */
export function tableChart(head: string[], rows: string[][]): Chart | undefined {
  if (rows.length < 2 || rows.length > MAX_ROWS || head.length < 2) return
  const labels = rows.map(r => r[0]?.trim() ?? '')
  if (labels.every(l => numberOf(l) !== undefined)) return
  const series: Chart['series'] = []
  for (let c = 1; c < head.length && series.length < MAX_SERIES; c++) {
    const cells = rows.map(r => numberOf(r[c] ?? ''))
    if (cells.every(v => v && v.n >= 0 && v.unit === cells[0]!.unit)) series.push({ name: head[c]!.trim(), values: cells.map(v => v!.n) })
  }
  return series.length && series.some(s => s.values.some(v => v > 0)) ? { labels, series } : undefined
}

const textOf = (node: Node): string => (typeof node === 'string' ? node : node.slice(2).map(n => textOf(n as Node)).join(''))
const elements = (nodes: Node[]): Node[][] => nodes.filter((n): n is Node[] & Node => Array.isArray(n)) as Node[][]
const rowsOf = (section: Node[] | undefined): string[][] =>
  elements((section?.slice(2) ?? []) as Node[]).filter(r => r[0] === 'tr').map(r => elements(r.slice(2) as Node[]).map(c => textOf(c as unknown as Node)))

/** A plain file name with an extension: an artifact's, if the session made one by that name. */
const FILE = /^[^\s/\\]+\.[A-Za-z0-9]{1,5}$/

/** Marks what `OmpPre`, `OmpCode` and `OmpTable` draw: a fence's source as `drawing`
 *  (```svg) or `diagram` (```mermaid), maths as `math` with `display`, a table's numbers as
 *  `chart`, inline code that may name an artifact as `artifact` (`OmpCode` links it if the
 *  session has one by that name), or a file or commit as `names`, a link to a file too (it would
 *  go nowhere: `linkAction` blocks it). Runs after highlighting and the security pass, so "Show
 *  code" stays highlighted. */
export function visualsPlugin(): ComarkPlugin {
  const mark = (nodes: Node[], inPre = false): void => {
    for (const n of nodes) {
      if (typeof n === 'string' || !Array.isArray(n)) continue
      const props = n[1] as Record<string, unknown>
      if (n[0] === 'pre' && props.language === 'svg') props.drawing = textOf(n).trim()
      else if (n[0] === 'pre' && props.language === 'mermaid') props.diagram = textOf(n).trim()
      else if (n[0] === 'code' && !inPre) {
        const text = textOf(n)
        if (text.startsWith(MATH)) {
          props.math = text.slice(2)
          props.display = text[1] === 'd'
        }
        else if (text.startsWith(MENTION)) props.mention = text.slice(1)
        else if (text.startsWith(LINK)) props.link = text.slice(1)
        else if (text.startsWith(KEYWORD)) props.keyword = text.slice(1)
        else {
          const name = artifactOfUrl(text) ?? (FILE.test(text) ? text : undefined)
          if (name) props.artifact = name
          if (fileName(text) || commitName(text)) props.names = text
        }
      }
      else if (n[0] === 'a' && typeof props.href === 'string' && !/^(?:[a-z][\w+.-]+:|#|\/\/)/i.test(props.href)) {
        let text = props.href
        try {
          text = decodeURIComponent(text)
        }
        catch { /* a % of its own */ }
        if (fileName(text)) {
          n[0] = 'code'
          n[1] = { names: text, href: props.href }
        }
      }
      else if (n[0] === 'table') {
        const parts = elements(n.slice(2) as Node[])
        const head = rowsOf(parts.find(p => p[0] === 'thead'))[0]
        const chart = head && tableChart(head, rowsOf(parts.find(p => p[0] === 'tbody')))
        if (chart) props.chart = chart
      }
      mark(n.slice(2) as Node[], inPre || n[0] === 'pre')
    }
  }
  return {
    name: 'visuals',
    pre(state) {
      state.markdown = mathToCode(state.markdown)
    },
    post(state) {
      mark(state.tree.nodes)
    },
  }
}
