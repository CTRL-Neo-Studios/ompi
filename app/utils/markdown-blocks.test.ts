import { describe, expect, test } from 'bun:test'
import { splitBlocks } from './markdown-blocks'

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
      for (let n = 0; n <= text.length; n++) {
        const blocks = splitBlocks(text.slice(0, n))
        expect(blocks.join('')).toBe(text.slice(0, n))
        expect(blocks.slice(0, -1)).toEqual(full.slice(0, blocks.length - 1))
      }
    }
  })
})
