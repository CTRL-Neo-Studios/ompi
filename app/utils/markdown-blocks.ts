// Splits streaming markdown into closed blocks and one open tail, so a growing reply re-parses only
// its tail. A block closes at the start of a non-blank line that follows a blank line outside a
// fenced code block. Each split depends only on the text before it and on a prefix of its own line
// that more text cannot change, so while the text grows by appending, a closed block's string never
// changes. Joining the blocks gives back the input.

const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/
// An unfinished last line that is only fence characters may still become the closing fence.
const PARTIAL_CLOSE = /^ {0,3}(`+|~+)[ \t]*$/
const MARKER = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/
// A last line that is still only this may yet become a list marker ("1" → "1. ").
const PARTIAL_MARKER = /^(?:[-*+]|\d{1,9}[.)]?)$/

// The fence a line opens and its indent, if it opens one. A backtick fence's info string cannot
// hold a backtick (that line is inline code).
function opens(line: string): [fence: string, indent: number] | undefined {
  const open = FENCE.exec(line)
  if (open && !(open[2]![0] === '`' && open[3]!.includes('`'))) return [open[2]!, open[1]!.length]
}

function closes(line: string, fence: string) {
  const close = FENCE_CLOSE.exec(line)
  return !!close && close[1]![0] === fence[0] && close[1]!.length >= fence.length
}

// ponytail: rescans the whole text on every call (a fast line scan, far below one parse); resume from
// the last split point if it ever shows up in a profile.
export function splitBlocks(text: string): string[] {
  const blocks: string[] = []
  let start = 0
  let filled = false
  let fence = ''
  let blank = false
  let list = false
  for (let at = 0; at < text.length;) {
    const nl = text.indexOf('\n', at)
    const end = nl === -1 ? text.length : nl
    const line = text.slice(at, text[end - 1] === '\r' ? end - 1 : end)
    if (fence) {
      if (closes(line, fence)) fence = ''
    }
    else if (!line.trim()) {
      blank = true
    }
    else {
      const indented = line[0] === ' ' || line[0] === '\t'
      const marker = MARKER.test(line)
      if (blank && filled && !indented) {
        // A marker after a blank line inside a list continues that list (a loose list), so the
        // list stays one block; an indented line continues a list item or an indented code block.
        const pending = nl === -1 && PARTIAL_MARKER.test(line)
        if (!(list && (marker || pending))) {
          blocks.push(text.slice(start, at))
          start = at
        }
      }
      if (marker) list = true
      else if (blank && !indented) list = false
      fence = opens(line)?.[0] ?? ''
      blank = false
      filled = true
    }
    at = end + 1
  }
  blocks.push(text.slice(start))
  return blocks
}

export interface OpenFence {
  // The text up to the fence body: markdown before the fence and the finished opening line.
  head: string
  // The opening fence with its indent: appended to `head`, it closes the block in place (inside
  // a list item too).
  fence: string
  // The code so far as markdown would hold it: LF line ends, the fence's indent removed, no
  // trailing line break, and an unfinished last line held back while it may become the closer.
  body: string
}

// The fenced code block still open at the end of a streaming tail, if any. Its body can then be
// shown as plain text instead of parsed and highlighted on every delta. An opening line whose
// newline has not arrived does not count: its info string may still grow.
export function openFence(text: string): OpenFence | undefined {
  let fence = ''
  let indent = 0
  let bodyAt = 0
  let bodyEnd = text.length
  for (let at = 0; at < text.length;) {
    const nl = text.indexOf('\n', at)
    const end = nl === -1 ? text.length : nl
    const line = text.slice(at, text[end - 1] === '\r' ? end - 1 : end)
    if (nl === -1) {
      const close = fence && PARTIAL_CLOSE.exec(line)
      if (close && close[1]![0] === fence[0]) bodyEnd = at
      break
    }
    if (fence) {
      if (closes(line, fence)) fence = ''
    }
    else {
      [fence, indent] = opens(line) ?? ['', 0]
      bodyAt = nl + 1
    }
    at = nl + 1
  }
  if (!fence) return
  let body = text.slice(bodyAt, bodyEnd).replace(/\r?\n$/, '')
  if (body.includes('\r')) body = body.replace(/\r\n?/g, '\n')
  if (indent) body = body.replace(new RegExp(`^ {1,${indent}}`, 'gm'), '')
  return { head: text.slice(0, bodyAt), fence: ' '.repeat(indent) + fence, body }
}

// Splits streaming code into pieces of 64 lines (each with its line ends) plus the rest. While the
// code grows by appending, every piece but the last stays the same string, so only the last text
// node changes.
export function codePieces(code: string): string[] {
  const pieces: string[] = []
  let start = 0
  let lines = 0
  for (let nl = code.indexOf('\n'); nl !== -1; nl = code.indexOf('\n', nl + 1)) {
    if (++lines % 64) continue
    pieces.push(code.slice(start, nl + 1))
    start = nl + 1
  }
  pieces.push(code.slice(start))
  return pieces
}
