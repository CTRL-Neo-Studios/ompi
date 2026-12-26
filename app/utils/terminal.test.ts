import { describe, expect, test } from 'bun:test'
import { lastCommand, screenTail, terminalAsk } from './terminal'
import type { BufferLike } from './terminal'

/** A screen of lines; `wrapped` holds the lines that continue the one before. */
const screen = (lines: string[], cursorY: number, wrapped: number[] = []): BufferLike => ({
  baseY: 0,
  cursorY,
  getLine: y => (y < lines.length ? { isWrapped: wrapped.includes(y), translateToString: () => lines[y]! } : undefined),
})

test('omp gets the end of a long output, from a whole line, and all of a short one', () => {
  expect(screenTail(screen(['Is it new?', '❯ yes', ''], 2))).toBe('Is it new?\n❯ yes')
  const long = Array.from({ length: 300 }, (_, i) => `line ${i} ${'x'.repeat(40)}`)
  const tail = screenTail(screen(long, 299))
  expect(tail.length).toBeLessThan(8010)
  expect(tail).toMatch(/^…\nline \d+ x/)
  expect(tail).toEndWith(long[299]!)
})

test('only the bridge\'s own question is a command to run', () => {
  const title = `ompi-terminal:${JSON.stringify({ id: 'c1', command: 'bunx drizzle-kit generate', cwd: '/p' })}`
  expect(terminalAsk({ id: 'd', method: 'input', title })).toMatchObject({ id: 'c1', command: 'bunx drizzle-kit generate', reason: '', cwd: '/p' })
  expect(terminalAsk({ id: 'd', method: 'input', title: 'Your name' })).toBeUndefined()
  expect(terminalAsk({ id: 'd', method: 'input', title: 'ompi-terminal:{' })).toBeUndefined()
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
