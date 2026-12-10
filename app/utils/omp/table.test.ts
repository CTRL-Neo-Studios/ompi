// bun test app/utils/omp/table.test.ts
import { describe, expect, test } from 'bun:test'
import { columnKind, rangeText, readTable, writeTable } from './table'

describe('reading a table', () => {
  test('CSV and TSV: quoted delimiters, line breaks and quotes, CRLF, ragged rows', () => {
    expect(readTable('code,text\r\n200,OK\r\n418,"I\'m a ""teapot"", short"\r\n"multi\nline",x\n', ',').rows).toEqual([
      ['code', 'text'],
      ['200', 'OK'],
      ['418', 'I\'m a "teapot", short'],
      ['multi\nline', 'x'],
    ])
    expect(readTable('a\tb\tc\n1\t\n2', '\t').rows).toEqual([['a', 'b', 'c'], ['1', ''], ['2']])
    expect(readTable('', ',').rows).toEqual([])
  })
})

describe('saving keeps the file\'s form', () => {
  const files = [
    'code,text\r\n200,OK\r\n418,"I\'m a ""teapot"", short"\r\n"multi\nline",x\r\n',
    '"a","b"\n"1","2"',
    'a\tb\n1\t "spaced" \n',
    'x, y ,"z"\n\n1,2,3\n',
  ]
  test.each(files)('unchanged, byte for byte: %j', (text) => {
    expect(writeTable(readTable(text, text.includes('\t') ? '\t' : ','))).toBe(text)
  })
  test('a changed row is written in the file\'s form; the others as they were', () => {
    const t = readTable('name, note\r\n"Ann","a, b"\r\nBo, x\r\n', ',')
    t.rows[2] = ['Bo', 'said "hi"']
    t.raws[2] = undefined
    expect(writeTable(t)).toBe('name, note\r\n"Ann","a, b"\r\nBo,"said ""hi"""\r\n')
    const quoted = readTable('"a","b"\n"1","2"\n', ',')
    quoted.rows.push(['3', '4'])
    quoted.raws.push(undefined)
    expect(writeTable(quoted)).toBe('"a","b"\n"1","2"\n"3","4"\n')
  })
})

test('a range copies as a spreadsheet pastes it', () => {
  const text = rangeText([['a', 'tab\there'], ['say "x"', 'two\nlines']])
  expect(text).toBe('a\t"tab\there"\n"say ""x"""\t"two\nlines"')
  expect(readTable(text, '\t').rows).toEqual([['a', 'tab\there'], ['say "x"', 'two\nlines']])
})

test('columns of numbers in one unit, dates, or text', () => {
  const rows = [['1,200', '2026-12-09', '40 ms', 'x'], ['', '12/9/2026', '4 s', '3'], ['-3.5', '9 Dec 2026', '5 ms', '4']]
  expect([0, 1, 2, 3].map(c => columnKind(rows, c))).toEqual(['number', 'date', 'text', 'text'])
  expect(columnKind([[''], ['']], 0)).toBe('text')
})
