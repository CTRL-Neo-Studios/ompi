// TipTap's stock Markdown serializer escapes paths, globs and HTML snippets. Only formatting
// the user actually applied should add delimiters to a prompt.
import type { JSONContent } from '@tiptap/core'
import type { MarkdownManager } from '@tiptap/markdown'
import { KEYWORD, LINK, MENTION } from './markdown-visuals'
import { mentionPieces } from './omp/mentions'
import { linkPieces, mentionToken } from './omp/mention-kinds'
import { keywordsIn } from './omp/composer-extras'

/** Marks in the order they open: code innermost, so `**`x`**` and never `` `**x**` ``. */
const MARKS: Record<string, string> = { bold: '**', italic: '*', strike: '~~', code: '`' }
const ORDER = ['bold', 'italic', 'strike', 'code']

function inline(nodes: readonly JSONContent[] = []): string {
  let out = ''
  let open: string[] = []
  let href: string | undefined
  for (const n of nodes) {
    const link = n.marks?.find(m => m.type === 'link')?.attrs?.href
    if (link !== href) {
      out += open.reverse().map(m => MARKS[m]).join('')
      open = []
      if (href) out += `](${href})`
      if (link) out += '['
      href = link
    }
    if (n.marks || open.length) {
      const want = ORDER.filter(m => n.marks?.some(k => k.type === m))
      let keep = 0
      while (keep < open.length && open[keep] === want[keep]) keep++
      for (let i = open.length - 1; i >= keep; i--) out += MARKS[open[i]!]
      for (let i = keep; i < want.length; i++) out += MARKS[want[i]!]
      open = want
    }
    out += n.type === 'hardBreak' ? '\n' : n.type === 'attachment' || n.type === 'pathMention' ? n.attrs!.token : n.text ?? ''
  }
  return out + open.reverse().map(m => MARKS[m]).join('') + (href ? `](${href})` : '')
}

/** `node`'s blocks as lines, list items prefixed and their continuations indented. */
function blocks(nodes: readonly JSONContent[] = []): string[] {
  const lines: string[] = []
  for (const n of nodes) {
    if (n.type === 'paragraph') lines.push(...inline(n.content).split('\n'))
    else if (n.type === 'heading') lines.push(`${'#'.repeat(n.attrs!.level)} ${inline(n.content)}`)
    else if (n.type === 'blockquote') lines.push(...blocks(n.content).map(line => `> ${line}`))
    else if (n.type === 'horizontalRule') lines.push('---')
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
export function promptText(doc: JSONContent): string {
  return blocks(doc.content).join('\n')
}

/** Import on paste or recall, not on each key. Keep any block that wouldn't round-trip literal. */
export function promptDoc(text: string, markdown: MarkdownManager, attached: (token: string) => boolean): JSONContent {
  const lines = text.split(/\r\n?|\n/)
  const content: JSONContent[] = []
  // A soft break in Markdown is text. Here each Shift+Enter needs its own editable paragraph.
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const fence = /^```([\w-]*)$/.exec(line)
    if (fence) {
      const end = lines.indexOf('```', i + 1)
      if (end > i + 1) {
        const code = lines.slice(i + 1, end).join('\n')
        content.push({ type: 'codeBlock', attrs: { language: fence[1] || null }, content: code ? [{ type: 'text', text: code }] : [] })
        i = end
        continue
      }
    }
    let part = line
    if (/^(?:- |\d+\. )/.test(line)) {
      while (i + 1 < lines.length && /^(?:- |\d+\. | {2})/.test(lines[i + 1]!)) part += `\n${lines[++i]}`
    }
    // Never give markup from the clipboard to the editor's HTML parser.
    const parsed = !part.includes('<') && /[*~`#[>]|^(?:-|\d+\.)/.test(part) ? markdown.parse(part) : undefined
    if (parsed?.content && promptText(parsed) === part) content.push(...parsed.content)
    else for (const literal of part.split('\n')) content.push({ type: 'paragraph', content: literal ? [{ type: 'text', text: literal }] : [] })
  }
  if (text.includes('@') || text.includes('[Pasted ') || text.includes('[Image #')) replaceChips(content, attached)
  return { type: 'doc', content }
}

/** Preserve omp's exact spelling for the clipboard and the outgoing message. */
export function pathMention(token: string): JSONContent | undefined {
  if (!token.startsWith('@') || mentionToken(token)?.scope) return
  const quote = token[1]
  const quoted = quote === '"' || quote === '\''
  if (quoted && !token.endsWith(quote)) return
  const path = quoted ? token.slice(2, -1) : token.slice(1)
  if (path) return { type: 'pathMention', attrs: { token, path } }
}

function replaceChips(nodes: JSONContent[], attached: (token: string) => boolean) {
  for (const node of nodes) {
    if (!node.content || node.type === 'codeBlock') continue
    if (node.type !== 'paragraph' && node.type !== 'heading') {
      replaceChips(node.content, attached)
      continue
    }
    node.content = node.content.flatMap((n) => {
      if (!n.text || n.marks?.some(m => m.type === 'code')) return n
      // A line that didn't round-trip through Markdown still has literal code spans.
      return n.text.split(/(`[^`\n]*`|\[(?:Pasted \d+ lines|Image) #\d+\])/).flatMap<JSONContent>((text, i) => {
        if (!text) return []
        if (i % 2) return text.startsWith('[') && attached(text) ? { type: 'attachment', attrs: { token: text }, marks: n.marks } : { ...n, text }
        if (!text.includes('@') || n.marks?.some(m => m.type === 'link')) return [{ ...n, text }]
        return mentionPieces(text).map((piece) => {
          if (typeof piece === 'string') return { ...n, text: piece }
          const chip = pathMention(piece.raw)
          return chip ? { ...chip, marks: n.marks } : { ...n, text: piece.raw }
        })
      })
    })
  }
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

/** A sent message as Markdown for its bubble. Keep literal code, HTML and identifiers intact.
 *  A mention `chip` accepts becomes inline code marked for its chip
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
    if (line === '---') return line
    const prefix = /^(?:> )*(?:#{1,6} )?/.exec(line)![0]
    const escaped = line.slice(prefix.length).split(/(`[^`]*`|(?<!!)\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/).map((s, i) => (i % 2 ? s : prose(s))).join('')
    return prefix + escaped.replace(/^(\s*\d+)\)/, '$1\\)').replace(/^(\s*)([-=]{2,}\s*)$/, '$1\\$2')
  }).join('\n')
}
