import { describe, expect, test } from 'bun:test'
import { nothingToDo, roomCommand, roomDrops, roomMethods } from './room'

describe('making room', () => {
  test('what to keep is never read as a method', () => {
    expect(roomCommand({ how: 'summary' })).toEqual({ type: 'compact' })
    expect(roomCommand({ how: 'summary', keep: ' handoff notes\n and the plan ' })).toEqual({ type: 'compact', customInstructions: 'handoff notes and the plan' })
    expect(roomCommand({ how: 'summary', method: 'soft', keep: 'handoff notes' })).toEqual({ type: 'prompt', message: '/compact soft handoff notes' })
    expect(roomCommand({ how: 'summary', method: 'snapcompact', keep: ' ' })).toEqual({ type: 'prompt', message: '/compact snapcompact' })
    expect(roomCommand({ how: 'drop', what: 'images' })).toEqual({ type: 'prompt', message: '/shake images' })
  })

  test('offers what this omp has, one it adds later in its own words, and nothing of a plugin’s command', () => {
    const compact = { name: 'compact', source: 'builtin', subcommands: [{ name: 'soft', usage: '[focus]' }, { name: 'shake' }, { name: 'newer', description: 'Something new' }] }
    expect(roomMethods([compact])).toMatchObject([{ value: 'soft', label: 'Summary', note: true }, { value: 'shake', note: false }, { value: 'newer', label: 'newer', description: 'Something new' }])
    expect(roomDrops([compact])).toEqual([])
    expect(roomDrops([{ name: 'shake', source: 'extension', subcommands: [{ name: 'elide' }] }])).toEqual([])
  })

  test('tells nothing to do from a failure', () => {
    expect(nothingToDo('Nothing to compact (session too small)')).toBeTruthy()
    expect(nothingToDo('Nothing to shake.')).toBeTruthy()
    expect(nothingToDo('Handoff failed: Handoff generation produced an invalid document')).toBeUndefined()
  })
})
