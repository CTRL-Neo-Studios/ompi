import { describe, expect, test } from 'bun:test'
import { lastCommand } from './terminal'
import type { BufferLike } from './terminal'

/** A screen of lines; `wrapped` holds the lines that continue the one before. */
const screen = (lines: string[], cursorY: number, wrapped: number[] = []): BufferLike => ({
  baseY: 0,
  cursorY,
  getLine: y => (y < lines.length ? { isWrapped: wrapped.includes(y), translateToString: () => lines[y]! } : undefined),
})

describe('lastCommand', () => {
  const lines = ['~ $ ls', 'a.txt', 'b.txt', '~ $ git status', 'On branch dev', 'nothing to commit', '~ $ ']

  test('the newest command and what it printed, without the next prompt', () => {
    expect(lastCommand(screen(lines, 6), [0, 3])).toBe('```console\n~ $ git status\nOn branch dev\nnothing to commit\n```')
  })

  test('a command still running keeps the line under the cursor; a long line wrapped on screen is one line', () => {
    expect(lastCommand(screen(['~ $ bun run dev', 'ready on http://local', 'host:3000', 'Continue? [y/N]'], 3, [2]), [0], true)).toBe('```console\n~ $ bun run dev\nready on http://localhost:3000\nContinue? [y/N]\n```')
  })

  test('nothing entered yet, nothing to send', () => {
    expect(lastCommand(screen(['~ $ '], 0), [])).toBe('')
  })
})
