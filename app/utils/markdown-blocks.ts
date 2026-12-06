// Splits streaming markdown into closed blocks and one open tail, so a growing reply re-parses only
// its tail. A block closes at the start of a non-blank line that follows a blank line outside a
// fenced code block. Each split depends only on the text before it and on a prefix of its own line
// that more text cannot change, so while the text grows by appending, a closed block's string never
// changes. Joining the blocks gives back the input.

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/
const MARKER = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/
// A last line that is still only this may yet become a list marker ("1" → "1. ").
const PARTIAL_MARKER = /^(?:[-*+]|\d{1,9}[.)]?)$/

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
      const close = FENCE_CLOSE.exec(line)
      if (close && close[1]![0] === fence[0] && close[1]!.length >= fence.length) fence = ''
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
      const open = FENCE.exec(line)
      // A backtick fence's info string cannot hold a backtick (that line is inline code).
      if (open && !(open[1]![0] === '`' && open[2]!.includes('`'))) fence = open[1]!
      blank = false
      filled = true
    }
    at = end + 1
  }
  blocks.push(text.slice(start))
  return blocks
}
