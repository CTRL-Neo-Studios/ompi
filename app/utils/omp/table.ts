// A CSV or TSV artifact as the grid edits it (plans/W14-artifacts.md §3.4). Rows the user didn't
// change are written back as they were read, so saving keeps the file's own form: its delimiter,
// quotes, spacing and line ends.
import { numberOf } from '~/utils/markdown-visuals'

export interface TableFile {
  rows: string[][]
  /** Each row's text as read, until the row changes. */
  raws: (string | undefined)[]
  delimiter: ',' | '\t'
  eol: '\n' | '\r\n'
  /** The file ends with a line end. */
  finalEol: boolean
  /** The file quotes every field (its first row's are all quoted), so a changed row does too. */
  quoteAll: boolean
}

/** A CSV (`,`) or TSV (`\t`) text. A quoted field may hold the delimiter, line breaks and doubled
 *  quotes; CRLF line ends and a final line break are allowed. */
export function readTable(text: string, delimiter: ',' | '\t'): TableFile {
  const rows: string[][] = []
  const raws: string[] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let start = 0
  const firstQuoted: boolean[] = []
  let fieldQuoted = false
  const end = (to: number) => {
    row.push(field)
    if (!rows.length) firstQuoted.push(fieldQuoted)
    rows.push(row)
    raws.push(text.slice(start, to))
    row = []
    field = ''
    fieldQuoted = false
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c !== '"') field += c
      else if (text[i + 1] === '"') field += text[++i]
      else quoted = false
    }
    else if (c === '"' && field === '') quoted = fieldQuoted = true
    else if (c === delimiter) {
      row.push(field)
      if (!rows.length) firstQuoted.push(fieldQuoted)
      field = ''
      fieldQuoted = false
    }
    else if (c === '\n' || c === '\r') {
      end(i)
      if (c === '\r' && text[i + 1] === '\n') i++
      start = i + 1
    }
    else field += c
  }
  if (field || row.length || fieldQuoted) end(text.length)
  return {
    rows,
    raws,
    delimiter,
    eol: /\r\n/.test(text.slice(0, text.indexOf('\n') + 1)) ? '\r\n' : '\n',
    finalEol: /\n$/.test(text),
    quoteAll: firstQuoted.length > 0 && firstQuoted.every(Boolean),
  }
}

/** One field as the file writes it: quoted when it must be, or when the file quotes them all. */
export function fieldText(value: string, delimiter: string, quoteAll = false): string {
  return quoteAll || value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/** The file's text: unchanged rows as read, changed ones in its form. */
export function writeTable(t: TableFile): string {
  const lines = t.rows.map((r, i) => t.raws[i] ?? r.map(v => fieldText(v, t.delimiter, t.quoteAll)).join(t.delimiter))
  return lines.join(t.eol) + (t.finalEol && lines.length ? t.eol : '')
}

/** A range as a spreadsheet pastes it: tab-separated, quoted where a cell holds a tab, quote or line. */
export function rangeText(rows: string[][]): string {
  return rows.map(r => r.map(v => fieldText(v, '\t')).join('\t')).join('\n')
}

/** What a column holds, read from its cells (empty ones aside). */
export type ColumnKind = 'number' | 'date' | 'text'

/** A cell's number: `1,200`, `$5`, `12%`, `40 ms` (the unit dropped). */
export const valueOf = (text: string): number | undefined => numberOf(text)?.n

/** A date written with a year: `2026-12-09`, `12/9/2026`, `9 Dec 2026`. */
const DATE = /\d{4}|\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2}\b/
export function dateOf(text: string): number | undefined {
  const t = text.trim()
  if (!DATE.test(t) || numberOf(t)) return undefined
  const ms = Date.parse(t)
  return Number.isNaN(ms) ? undefined : ms
}

/** How many cells a column's kind is read from. */
const SAMPLE = 1000

// ponytail: the kind comes from the first SAMPLE filled cells, so a text cell further down still
// sorts as a number would; read every cell if that shows.
export function columnKind(rows: readonly string[][], col: number): ColumnKind {
  let numbers = 0
  let dates = 0
  let seen = 0
  let unit: string | undefined
  for (const r of rows) {
    const v = r[col]?.trim()
    if (!v) continue
    const n = numberOf(v)
    // 1,200 ms and 4.5 s don't add up as written: a column of numbers has one unit.
    if (n && (unit ??= n.unit) === n.unit) numbers++
    else if (dateOf(v) !== undefined) dates++
    else return 'text'
    if (++seen >= SAMPLE) break
  }
  if (!seen) return 'text'
  return numbers === seen ? 'number' : dates === seen ? 'date' : 'text'
}
