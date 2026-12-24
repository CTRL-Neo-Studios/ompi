// Reading a terminal's screen for omp (plans/W41-terminal.md §3.2). Pure: takes the part of
// xterm.js's buffer it needs, so it is tested without a terminal.

import { z } from 'zod'
import type { Dialog } from './omp/schema'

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
  const text = linesOf(buffer, start, running || start === cursor ? cursor : cursor - 1)
  return text ? `\`\`\`console\n${text}\n\`\`\`` : ''
}

/** The most of a command's output omp gets, from its end. */
const TAIL = 8000

/** What the terminal shows, for omp: a prompt redrawn in place counts as it was left. */
export function screenTail(buffer: BufferLike): string {
  const text = linesOf(buffer, 0, buffer.baseY + buffer.cursorY)
  return text.length > TAIL ? `…${text.slice(text.indexOf('\n', text.length - TAIL))}` : text
}

function linesOf(buffer: BufferLike, start: number, end: number): string {
  let text = ''
  for (let y = start; y <= end; y++) {
    const line = buffer.getLine(y)
    if (!line) continue
    // A long line wrapped on screen is one line of output.
    text += (y > start && !line.isWrapped ? '\n' : '') + line.translateToString(true)
  }
  return text.replace(/\s+$/, '')
}

// ── omp's commands that ask (plans/W81-faults-from-use.md §4) ──────────────────────────────────

/** The bridge's question behind `ask_in_terminal` (src-tauri/resources/ompi-bridge.ts): its title
 *  carries the command, its answer how that ended. */
export const TERMINAL_PREFIX = 'ompi-terminal:'
const Ask = z.object({ id: z.string(), command: z.string(), reason: z.string().catch(''), cwd: z.string() })
export type TerminalAsk = z.infer<typeof Ask> & { dialog: Dialog }

/** How a command omp asked for ended, as the bridge reads it. */
export type TerminalEnd = { exit: number, output: string } | { ended: 'stopped' | 'closed' | 'reloaded' } | { error: string }

export function terminalAsk(d: Dialog): TerminalAsk | undefined {
  if (d.method !== 'input' || !d.title.startsWith(TERMINAL_PREFIX)) return undefined
  try {
    return { ...Ask.parse(JSON.parse(d.title.slice(TERMINAL_PREFIX.length))), dialog: d }
  }
  catch {
    return undefined
  }
}
