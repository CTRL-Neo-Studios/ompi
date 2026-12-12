// Reading a terminal's screen for omp (plans/W41-terminal.md §3.2). Pure: takes the part of
// xterm.js's buffer it needs, so it is tested without a terminal.

export interface BufferLike {
  readonly baseY: number
  readonly cursorY: number
  getLine(y: number): { readonly isWrapped: boolean, translateToString(trimRight?: boolean): string } | undefined
}

/** The last command entered at the shell and what it printed so far, as a `console` block:
 *  from the newest line a command was entered on (`marks`, lines in the buffer) up to the
 *  cursor. The line under the cursor counts unless the command has finished (`running` false),
 *  when it is the next prompt. Empty when no command was entered yet.
 *  shortcut: a mark is any Enter at the shell's screen, a password prompt's too; shell
 *  integration (OSC 133) would know where commands start, if a shell ever needs it. */
export function lastCommand(buffer: BufferLike, marks: readonly number[], running = false): string {
  const cursor = buffer.baseY + buffer.cursorY
  const start = marks.filter(l => l >= 0 && l <= cursor).at(-1)
  if (start === undefined) return ''
  const end = running || start === cursor ? cursor : cursor - 1
  let text = ''
  for (let y = start; y <= end; y++) {
    const line = buffer.getLine(y)
    if (!line) continue
    // A long line wrapped on screen is one line of output.
    text += (y > start && !line.isWrapped ? '\n' : '') + line.translateToString(true)
  }
  text = text.replace(/\s+$/, '')
  return text ? `\`\`\`console\n${text}\n\`\`\`` : ''
}
