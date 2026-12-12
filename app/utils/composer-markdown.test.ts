// bun test app/utils
import { describe, expect, test } from 'bun:test'
import { INPUT_RULES, bubbleMarkdown, plainDoc, promptText } from './composer-markdown'
import type { PmNode } from './composer-markdown'

const t = (text: string, ...marks: string[]): PmNode => ({ type: 'text', text, ...(marks.length ? { marks: marks.map(type => ({ type })) } : {}) })
const p = (...content: PmNode[]): PmNode => ({ type: 'paragraph', content })
const doc = (...content: PmNode[]): PmNode => ({ type: 'doc', content })

describe('the composer sends what was typed', () => {
  // P4.0's corpus: everything the stock serialiser escaped or rewrote.
  const literal = ['src/**/*.ts', '__init__.py', 'a * b * c', '<div>', '#123', 'C:\\path\\to', '$HOME', '/plan fix it', 'local://artifacts/x.html', 'use _foo_ and *bar*', '2 * 3 = 6', 'snake_case_name', '1) one', '# not a title', '> not a quote', '[x](y)', 'Error: boom\n    at f (a.js:1:2)\n    at g (b.js:3:4)', 'line one\n\nline three', '  indented', 'trailing  ']
  test.each(literal)('%p comes back unchanged', (s) => {
    expect(promptText(plainDoc(s))).toBe(s)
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
  expect(bubbleMarkdown('# note\n> quote\n1) one\n- item\n2. two\n---')).toBe('\\# note\n\\> quote\n1\\) one\n- item\n2. two\n\\---')
  expect(bubbleMarkdown('```py\ndef __init__(self): # x\n```\na_b')).toBe('```py\ndef __init__(self): # x\n```\na\\_b')
  // A mention omp read becomes its chip's marked code; the rest stays escaped text, and code is left alone.
  const read = (p: string) => p === 'my_notes.txt'
  expect(bubbleMarkdown('see @my_notes.txt and @other_x.md, `@my_notes.txt`', read)).toBe('see `\u2064my_notes.txt` and @other\\_x.md, `@my_notes.txt`')
  // So do omp's other mention links and its magic keywords; a keyword inside a word stays text.
  expect(bubbleMarkdown('ultrathink pr://3 not_ultrathink', read, [{ word: 'ultrathink' }])).toBe('`\u2061ultrathink` `\u2062pr://3` not\\_ultrathink')
})
