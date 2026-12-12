// The Markdown composer (QoL1 §3.5, P4.0): what the editor's document is sent as, and when typing
// turns into formatting. The editor's own `getMarkdown()` escapes and rewrites text meant
// literally (`src/\*\*/\*.ts`, `&lt;div&gt;`, `C:\\path`), and its stock input rules turn
// `__init__.py` bold: both are replaced here. Text goes out exactly as typed; only the marks and
// blocks the composer offers (bold, italic, strikethrough, inline code, code blocks, the two
// lists) gain their Markdown.
import { KEYWORD, LINK, MENTION } from './markdown-visuals'
import { mentionPieces } from './omp/mentions'
import { linkPieces } from './omp/mention-kinds'
import { keywordsIn } from './omp/composer-extras'

/** The parts of TipTap's JSON document this file reads. */
export interface PmNode {
  type: string
  text?: string
  attrs?: Record<string, unknown>
  marks?: { type: string }[]
  content?: PmNode[]
}

/** Marks in the order they open: code innermost, so `**`x`**` and never `` `**x**` ``. */
const MARKS: Record<string, string> = { bold: '**', italic: '*', strike: '~~', code: '`' }
const ORDER = ['bold', 'italic', 'strike', 'code']

function inline(nodes: readonly PmNode[] = []): string {
  let out = ''
  let open: string[] = []
  for (const n of nodes) {
    if (n.type === 'hardBreak') {
      out += open.toReversed().map(m => MARKS[m]).join('') + '\n'
      open = []
      continue
    }
    const want = ORDER.filter(m => n.marks?.some(k => k.type === m))
    let keep = 0
    while (keep < open.length && open[keep] === want[keep]) keep++
    out += open.slice(keep).toReversed().map(m => MARKS[m]).join('')
    out += want.slice(keep).map(m => MARKS[m]).join('')
    open = want
    out += n.text ?? ''
  }
  return out + open.toReversed().map(m => MARKS[m]).join('')
}

/** `node`'s blocks as lines, list items prefixed and their continuations indented. */
function blocks(nodes: readonly PmNode[] = []): string[] {
  const lines: string[] = []
  for (const n of nodes) {
    if (n.type === 'paragraph') lines.push(...inline(n.content).split('\n'))
    else if (n.type === 'codeBlock') {
      const lang = typeof n.attrs?.language === 'string' ? n.attrs.language : ''
      lines.push(`\`\`\`${lang}`, ...inline(n.content).split('\n'), '```')
    }
    else if (n.type === 'bulletList' || n.type === 'orderedList') {
      const start = typeof n.attrs?.start === 'number' ? n.attrs.start : 1
      ;(n.content ?? []).forEach((item, i) => {
        const marker = n.type === 'bulletList' ? '- ' : `${start + i}. `
        const inner = blocks(item.content)
        inner.forEach((l, k) => lines.push(k ? (l ? ' '.repeat(marker.length) + l : '') : marker + l))
      })
    }
    else lines.push(...blocks(n.content))
  }
  return lines
}

/** The message a composer document is sent as. */
export function promptText(doc: PmNode): string {
  return blocks(doc.content).join('\n')
}

/** A document holding `text` as written: a paragraph per line, nothing parsed. For text the app
 *  puts in the composer (a plan draft, "Ask omp to change it") and for every paste. */
export function plainDoc(text: string): PmNode {
  return { type: 'doc', content: plainParagraphs(text) }
}
export function plainParagraphs(text: string): PmNode[] {
  return text.replace(/\r\n?/g, '\n').split('\n').map(l => ({ type: 'paragraph', ...(l ? { content: [{ type: 'text', text: l }] } : {}) }))
}

// Input rules: a mark forms only around text that doesn't start or end with a space, after a
// space or at the start of a line, and only with stars, tildes and backticks. `a * b * c`,
// `2 * 3`, `__init__.py` and `snake_case` stay as typed.
export const INPUT_RULES = {
  bold: /(?:^|\s)(\*\*(?!\s)([^*]+?)(?<!\s)\*\*)$/,
  italic: /(?:^|[\s(])(\*(?![\s*])([^*]+?)(?<![\s*])\*)$/,
  strike: /(?:^|\s)(~~(?!\s)([^~]+?)(?<!\s)~~)$/,
  code: /(?:^|\s)(`(?!\s)([^`]+?)(?<!\s)`)$/,
} as const

/** A sent message as Markdown for its bubble: what the composer formats renders, everything else
 *  shows as typed. The message itself isn't escaped (omp and the model read it as written), so a
 *  literal `__init__.py`, `<div>`, `# note`, `> quote`, `[x](y)`, `1) one` or a line of `---` is
 *  escaped here, outside code. A mention `chip` accepts becomes inline code marked for its chip
 *  (`OmpCode`, plans/W15 §3.2); so do the links omp's other mentions write and omp's magic
 *  `keywords` (plans/W42 §3.1, §3.9). */
export function bubbleMarkdown(text: string, chip?: (path: string) => boolean, keywords: readonly { word: string }[] = []): string {
  let fenced = false
  // Brackets become entities, not `\[`: that is a LaTeX display-maths delimiter in replies'
  // Markdown (utils/markdown-visuals.ts), so `items: [{content}]` would render as a formula.
  const escape = (s: string) => s.replace(/[\\_<>#|]/g, '\\$&').replace(/\[/g, '&#91;').replace(/\]/g, '&#93;')
  const words = (s: string) => {
    const found = keywordsIn(s, keywords)
    if (!found.length) return escape(s)
    const re = new RegExp(`(?<![\\w-])(${found.map(k => k.word).join('|')})(?![\\w-])`)
    return s.split(re).map((t, i) => (i % 2 ? `\`${KEYWORD}${t}\`` : escape(t))).join('')
  }
  const links = (s: string) => linkPieces(s).map(q => (typeof q === 'string' ? words(q) : `\`${LINK}${q.link}\``)).join('')
  const prose = (s: string) => (chip
    ? mentionPieces(s).map(p => (typeof p === 'string' ? links(p) : chip(p.path) && !p.path.includes('`') ? `\`${MENTION}${p.path}\`` : escape(p.raw))).join('')
    : escape(s))
  return text.split('\n').map((line) => {
    if (line.startsWith('```')) {
      fenced = !fenced
      return line
    }
    if (fenced) return line
    const escaped = line.split(/(`[^`]*`)/).map((s, i) => (i % 2 ? s : prose(s))).join('')
    return escaped.replace(/^(\s*\d+)\)/, '$1\\)').replace(/^(\s*)([-=]{2,}\s*)$/, '$1\\$2')
  }).join('\n')
}
