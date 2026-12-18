// bun test app/utils
import { describe, expect, test } from 'bun:test'
import type { JSONContent as PmNode } from '@tiptap/core'
import { MarkdownManager } from '@tiptap/markdown'
import StarterKit from '@tiptap/starter-kit'
import { INPUT_RULES, bubbleMarkdown, promptDoc, promptText } from './composer-markdown'
import { expandPastes } from './omp/composer-extras'

const markdown = new MarkdownManager({ extensions: [StarterKit] })
const readDraft = (text: string) => promptDoc(text, markdown, () => false)

const t = (text: string, ...marks: string[]): PmNode => ({ type: 'text', text, ...(marks.length ? { marks: marks.map(type => ({ type })) } : {}) })
const p = (...content: PmNode[]): PmNode => ({ type: 'paragraph', content })
const doc = (...content: PmNode[]): PmNode => ({ type: 'doc', content })

describe('the composer sends what was typed', () => {
  // P4.0's corpus: everything the stock serialiser escaped or rewrote.
  const literal = ['src/**/*.ts', '__init__.py', 'a * b * c', '<div>', '#123', 'C:\\path\\to', '$HOME', '/plan fix it', 'local://artifacts/x.html', 'use _foo_ and *bar*', '2 * 3 = 6', 'snake_case_name', '1) one', '# not a title', '> not a quote', '[x](y)', 'Error: boom\n    at f (a.js:1:2)\n    at g (b.js:3:4)', 'line one\n\nline three', '  indented', 'trailing  ']
  test.each(literal)('%p comes back unchanged', (s) => {
    expect(promptText(readDraft(s))).toBe(s)
  })

  test('pasted headings, links, quotes and lists are editable Markdown without rewriting blank lines', () => {
    const text = '## Review **this**\n\n> A [link](https://example.com)\n\n- one\n- two'
    const draft = readDraft(text)
    expect(draft.content?.map(n => n.type)).toEqual(['heading', 'paragraph', 'blockquote', 'paragraph', 'bulletList'])
    expect(draft.content?.[0]?.content?.[1]?.marks?.[0]?.type).toBe('bold')
    expect(promptText(draft)).toBe(text)
    expect(bubbleMarkdown(text)).toBe(text)
  })

  test('folder chips keep their slash, quoting and full path across recall and copy', () => {
    const text = 'Compare @"/WebStorm Projects/tessera/" with @references/ and @references/a.png.\n`@raw/` @git:topic/one me@site.com'
    const draft = readDraft(text)
    const chips = draft.content!.flatMap(p => p.content!.filter(n => n.type === 'pathMention'))
    expect(chips.map(n => n.attrs?.path)).toEqual(['/WebStorm Projects/tessera/', 'references/', 'references/a.png'])
    expect(promptText(draft)).toBe(text)
    expect(promptText(doc(p(chips[0]!)))).toBe('@"/WebStorm Projects/tessera/"')
  })

  test('only real attachments become single chips, never code or an unmatched label', () => {
    const text = 'Check [Pasted 68 lines #2] [Image #1] `[Image #1]` [Image #3]'
    const draft = promptDoc(text, markdown, token => token !== '[Image #3]')
    const chips = draft.content![0]!.content!.filter(n => n.type === 'attachment')
    expect(chips.map(n => n.attrs?.token)).toEqual(['[Pasted 68 lines #2]', '[Image #1]'])
    expect(expandPastes(promptText(draft), new Map([[2, { text: 'actual content', wrapped: false }]]))).toBe('Check actual content [Image #1] `[Image #1]` [Image #3]')
  })

  test('prose around a fenced block stays rich, code stays literal and lines remain editable', () => {
    const text = '## Why\nLook at the **difference**.\nSecond line.\n\n```ts\nconst glob = `src/**/*.ts`\n\n// **literal** <div>\n```\n'
    const draft = readDraft(text)
    expect(draft.content?.map(n => n.type)).toEqual(['heading', 'paragraph', 'paragraph', 'paragraph', 'codeBlock', 'paragraph'])
    expect(draft.content![1]?.content?.[1]?.marks?.[0]?.type).toBe('bold')
    expect(promptText(draft)).toBe(text)
  })

  test('marks wrap their text, nested ones without reopening', () => {
    expect(promptText(doc(p(t('a '), t('bold', 'bold'), t(' and '), t('it', 'italic'), t(' '), t('gone', 'strike'), t(' '), t('x()', 'code'))))).toBe('a **bold** and *it* ~~gone~~ `x()`')
    expect(promptText(doc(p(t('bold ', 'bold'), t('both', 'bold', 'italic'), t(' bold', 'bold'))))).toBe('**bold *both* bold**')
    // Code innermost, whatever order the marks come in.
    expect(promptText(doc(p(t('x', 'code', 'bold'))))).toBe('**`x`**')
  })

  test('lists, nested lists and code blocks', () => {
    const li = (...content: PmNode[]): PmNode => ({ type: 'listItem', content })
    const ul = (...items: PmNode[]): PmNode => ({ type: 'bulletList', content: items })
    const ol = (start: number, ...items: PmNode[]): PmNode => ({ type: 'orderedList', attrs: { start }, content: items })
    expect(promptText(doc(p(t('Steps:')), ol(1, li(p(t('one'))), li(p(t('two')), ul(li(p(t('sub')))))), p(t('done'))))).toBe('Steps:\n1. one\n2. two\n   - sub\ndone')
    expect(promptText(doc(ol(3, li(p(t('three'))))))).toBe('3. three')
    expect(promptText(doc({ type: 'codeBlock', attrs: { language: 'ts' }, content: [t('const a = 1\n\nconst b = **2**')] }))).toBe('```ts\nconst a = 1\n\nconst b = **2**\n```')
  })
})

describe('typing forms marks only around words', () => {
  const fires = (rule: RegExp, typed: string) => rule.test(typed)
  test('stars, tildes and backticks around text with no space just inside', () => {
    expect(fires(INPUT_RULES.bold, 'make it **bold**')).toBe(true)
    expect(fires(INPUT_RULES.italic, 'make it *so*')).toBe(true)
    expect(fires(INPUT_RULES.strike, 'not ~~this~~')).toBe(true)
    expect(fires(INPUT_RULES.code, 'run `bun test`')).toBe(true)
  })
  test('arithmetic, globs and half-typed bold stay as typed', () => {
    expect(fires(INPUT_RULES.italic, 'a * b *')).toBe(false)
    expect(fires(INPUT_RULES.italic, '2 * 3 *')).toBe(false)
    expect(fires(INPUT_RULES.italic, 'src/**/*')).toBe(false)
    expect(fires(INPUT_RULES.italic, '**bold*')).toBe(false)
    expect(fires(INPUT_RULES.bold, '** spaced **')).toBe(false)
    expect(fires(INPUT_RULES.code, 'x` not code`')).toBe(false)
  })
})

test('a sent message shows only the composer\'s formatting as formatting', () => {
  expect(bubbleMarkdown('**bold** *it* ~~x~~ `a_b` __init__.py <div> [x](y) C:\\p')).toBe('**bold** *it* ~~x~~ `a_b` \\_\\_init\\_\\_.py \\<div\\> &#91;x&#93;(y) C:\\\\p')
  expect(bubbleMarkdown('# note\n> quote\n1) one\n- item\n2. two\n---')).toBe('# note\n> quote\n1\\) one\n- item\n2. two\n---')
  expect(bubbleMarkdown('#123 ![alt](https://example.com/image)')).toBe('\\#123 !&#91;alt&#93;(https://example.com/image)')
  expect(bubbleMarkdown('```py\ndef __init__(self): # x\n```\na_b')).toBe('```py\ndef __init__(self): # x\n```\na\\_b')
  // A mention omp read becomes its chip's marked code; the rest stays escaped text, and code is left alone.
  const read = (p: string) => p === 'my_notes.txt'
  expect(bubbleMarkdown('see @my_notes.txt and @other_x.md, `@my_notes.txt`', read)).toBe('see `\u2064my_notes.txt` and @other\\_x.md, `@my_notes.txt`')
  // So do omp's other mention links and its magic keywords; a keyword inside a word stays text.
  expect(bubbleMarkdown('ultrathink pr://3 not_ultrathink', read, [{ word: 'ultrathink' }])).toBe('`\u2061ultrathink` `\u2062pr://3` not\\_ultrathink')
})
