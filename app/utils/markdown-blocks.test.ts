import { describe, expect, test } from 'bun:test'
import { CATCH_UP_MS, PACE_CPS, codePieces, openFence, paceArrived, paceStep, splitBlocks } from './markdown-blocks'
import type { Pace } from './markdown-blocks'

describe('splitBlocks', () => {
  test('splits paragraphs once the next block has started', () => {
    expect(splitBlocks('a\n\nb\n\nc')).toEqual(['a\n\n', 'b\n\n', 'c'])
    expect(splitBlocks('a\n\n')).toEqual(['a\n\n'])
    expect(splitBlocks('\n\na')).toEqual(['\n\na'])
    expect(splitBlocks('')).toEqual([''])
  })

  test('never splits inside a fence', () => {
    expect(splitBlocks('```js\nx\n\ny')).toEqual(['```js\nx\n\ny'])
    expect(splitBlocks('```js\nx\n\ny\n```\n\nz')).toEqual(['```js\nx\n\ny\n```\n\n', 'z'])
    expect(splitBlocks('p\n```\nx\n\ny\n```\n\nz')).toEqual(['p\n```\nx\n\ny\n```\n\n', 'z'])
  })

  test('a fence closes only with the same character and at least its length', () => {
    expect(splitBlocks('````\n```\n\nx')).toEqual(['````\n```\n\nx'])
    expect(splitBlocks('````\n```\n\nx\n`````\n\ny')).toEqual(['````\n```\n\nx\n`````\n\n', 'y'])
    expect(splitBlocks('~~~\n```\n\nx')).toEqual(['~~~\n```\n\nx'])
    expect(splitBlocks('~~~ py\nx\n\n~~~\n\ny')).toEqual(['~~~ py\nx\n\n~~~\n\n', 'y'])
    // A closing fence takes no info string.
    expect(splitBlocks('```\nx\n```js\n\ny')).toEqual(['```\nx\n```js\n\ny'])
  })

  test('a backtick in the info string makes inline code, not a fence; a tilde fence allows it', () => {
    expect(splitBlocks('``` a`b\n\nc')).toEqual(['``` a`b\n\n', 'c'])
    expect(splitBlocks('~~~ a`b\n\nc')).toEqual(['~~~ a`b\n\nc'])
  })

  test('keeps a table whole', () => {
    const table = '| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n\n'
    expect(splitBlocks(`${table}after`)).toEqual([table, 'after'])
  })

  test('keeps a loose list and indented continuations together', () => {
    expect(splitBlocks('- a\n\n- b\n\n- c')).toEqual(['- a\n\n- b\n\n- c'])
    expect(splitBlocks('1. a\n\n   more\n\n2. b')).toEqual(['1. a\n\n   more\n\n2. b'])
    expect(splitBlocks('p\n\n    code\n\n    more')).toEqual(['p\n\n    code\n\n    more'])
    // A paragraph after a blank line ends the list; a list after a paragraph starts a block.
    expect(splitBlocks('- a\n\nPara\n\n- c')).toEqual(['- a\n\n', 'Para\n\n', '- c'])
  })

  test('waits on a last line that may still become a list marker', () => {
    expect(splitBlocks('1. a\n\n2')).toEqual(['1. a\n\n2'])
    expect(splitBlocks('1. a\n\n2.')).toEqual(['1. a\n\n2.'])
    expect(splitBlocks('1. a\n\n2 apples')).toEqual(['1. a\n\n', '2 apples'])
    expect(splitBlocks('p\n\n-')).toEqual(['p\n\n', '-'])
  })

  test('handles CRLF', () => {
    expect(splitBlocks('a\r\n\r\nb')).toEqual(['a\r\n\r\n', 'b'])
    expect(splitBlocks('```\r\nx\r\n\r\ny\r\n```\r\n\r\nz')).toEqual(['```\r\nx\r\n\r\ny\r\n```\r\n\r\n', 'z'])
  })

  test('a closed block never changes as the text grows', () => {
    const doc = [
      '# Title', '', 'Intro with `code`.', '', '- one', '', '- two', '  continued', '', '1. first', '2. second', '',
      'After the list.', '', '````md', '```js', 'inner', '', '```', '````', '', '~~~', 'tilde', '', '~~~', '',
      '| a | b |', '|---|---|', '| 1 | 2 |', '', '    indented', '', '    code', '', '> quote', '', 'End.',
    ].join('\n')
    for (const eol of ['\n', '\r\n']) {
      const text = doc.replaceAll('\n', eol)
      const full = splitBlocks(text)
      expect(full.join('')).toBe(text)
      const closed: string[] = []
      let start = 0
      for (let n = 0; n <= text.length; n++) {
        const blocks = splitBlocks(text.slice(0, n))
        expect(blocks.join('')).toBe(text.slice(0, n))
        expect(blocks.slice(0, -1)).toEqual(full.slice(0, blocks.length - 1))
        const tail = splitBlocks(text.slice(start, n))
        expect([...closed, ...tail]).toEqual(blocks)
        closed.push(...tail.slice(0, -1))
        start = n - tail.at(-1)!.length
      }
    }
  })
})

describe('openFence', () => {
  test('finds a backtick or tilde fence still open at the end, with the text before it', () => {
    expect(openFence('Some code:\n```ts\nconst a = 1\nconst b')).toEqual({ head: 'Some code:\n```ts\n', fence: '```', body: 'const a = 1\nconst b' })
    expect(openFence('~~~\nx\n')).toEqual({ head: '~~~\n', fence: '~~~', body: 'x' })
    expect(openFence('```js\n')).toEqual({ head: '```js\n', fence: '```', body: '' })
  })

  test('nothing while the opening line is unfinished, outside a fence, or once it closed', () => {
    expect(openFence('```ts [file')).toBeUndefined()
    expect(openFence('plain text')).toBeUndefined()
    expect(openFence('```js\nx\n```\n\nafter')).toBeUndefined()
    expect(openFence('```js\nx\n```\n')).toBeUndefined()
    // The last of several fences counts.
    expect(openFence('```\na\n```\ntext\n~~~py\nb')).toEqual({ head: '```\na\n```\ntext\n~~~py\n', fence: '~~~', body: 'b' })
  })

  test('a longer fence holds shorter fences and inline backticks as code', () => {
    const text = '````md\n```js\nlet s = `t`\n```\n'
    expect(openFence(text)).toEqual({ head: '````md\n', fence: '````', body: '```js\nlet s = `t`\n```' })
    expect(openFence(`${text}\`\`\`\`\n`)).toBeUndefined()
    expect(openFence('~~~\n```\n')).toEqual({ head: '~~~\n', fence: '~~~', body: '```' })
  })

  test('holds back an unfinished last line that may become the closer', () => {
    expect(openFence('```\na\n``')!.body).toBe('a')
    // Closed only once its newline arrives: it could still become "```js", a line of code.
    expect(openFence('```\na\n```')!.body).toBe('a')
    expect(openFence('```\na\n```\n')).toBeUndefined()
    expect(openFence('~~~\na\n``')!.body).toBe('a\n``')
    expect(openFence('```\na\n`x')!.body).toBe('a\n`x')
  })

  test('takes an info string with spaces and a backtick only on tilde fences', () => {
    expect(openFence('```ts [a.ts] {1,2} meta\nx')!.head).toBe('```ts [a.ts] {1,2} meta\n')
    expect(openFence('~~~ a`b\nx')!.body).toBe('x')
    expect(openFence('``` a`b\nx')).toBeUndefined()
  })

  test('an indent of up to 3 spaces opens a fence and is removed from the body', () => {
    expect(openFence('  ```\n  a\n    b\nc')).toEqual({ head: '  ```\n', fence: '  ```', body: 'a\n  b\nc' })
    expect(openFence('    ```\nx')).toBeUndefined()
  })

  test('handles CRLF', () => {
    expect(openFence('p\r\n```js\r\na\r\nb\r\n')).toEqual({ head: 'p\r\n```js\r\n', fence: '```', body: 'a\nb' })
    expect(openFence('```\r\na\r\n```\r\n')).toBeUndefined()
  })
})

describe('codePieces', () => {
  test('cuts every 64 lines, and earlier pieces never change as the code grows', () => {
    const code = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n')
    const full = codePieces(code)
    expect(full).toHaveLength(4)
    expect(full[0]!.split('\n')).toHaveLength(65)
    expect(full.join('')).toBe(code)
    for (let n = 0; n <= code.length; n += 7) {
      const pieces = codePieces(code.slice(0, n))
      expect(pieces.join('')).toBe(code.slice(0, n))
      expect(pieces.slice(0, -1)).toEqual(full.slice(0, pieces.length - 1))
    }
    expect(codePieces('')).toEqual([''])
  })
})

describe('pacing a streaming reply', () => {
  // Frames of 16 ms from `from` to `to`, recording the most shown at each.
  const frames = (p: Pace, total: number, from: number, to: number) => {
    const out: number[] = []
    for (let t = from + 16; t <= to; t += 16) {
      paceStep(p, total, t, 16)
      out.push(p.shown)
    }
    return out
  }

  test('a burst comes out evenly and is all shown within the catch-up time', () => {
    const p: Pace = { shown: 0, due: [] }
    paceArrived(p, 400, 0)
    const shown = frames(p, 400, 0, CATCH_UP_MS)
    expect(shown.at(-1)).toBe(400)
    // Even: no frame releases much more than an even share of the burst.
    const steps = shown.map((s, i) => s - (shown[i - 1] ?? 0))
    expect(Math.max(...steps)).toBeLessThan((400 / (CATCH_UP_MS / 16)) * 1.5)
  })

  test('a trickle slower than the floor is shown as it comes', () => {
    const p: Pace = { shown: 0, due: [] }
    paceArrived(p, 1, 0)
    frames(p, 1, 0, 1000 / PACE_CPS + 16)
    expect(p.shown).toBe(1)
  })

  test('arrivals queue: each meets its own deadline', () => {
    const p: Pace = { shown: 0, due: [] }
    paceArrived(p, 100, 0)
    frames(p, 100, 0, 200)
    paceArrived(p, 600, 200)
    frames(p, 600, 200, 200 + CATCH_UP_MS)
    expect(p.shown).toBe(600)
    expect(p.due).toEqual([])
  })
})
