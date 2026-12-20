import { describe, expect, test } from 'bun:test'
import { interruptedTurn } from './recovery'
import { parseEntries } from './schema'
import { buildTree } from './transcript'

const model = { type: 'model_change', id: 'm', parentId: null, model: 'p/original' }
const user = { type: 'message', id: 'u', parentId: 'm', message: { role: 'user', content: 'read both files' } }
const assistant = (stopReason: string, content: unknown[] = []) => ({
  type: 'message', id: 'a', parentId: 'u', message: { role: 'assistant', model: 'original', provider: 'p', content, stopReason },
})
const activation = { type: 'custom', customType: 'session_activation', parentId: 'u', id: 'open' }
const result = (id: string, parentId: string) => ({
  type: 'message', id, parentId, message: { role: 'toolResult', toolCallId: id, toolName: 'task', content: [] },
})
const tree = (...entries: unknown[]) => buildTree(parseEntries([model, user, ...entries]))

describe('interrupted turns', () => {
  test('an activation is not an answer, and a model selected after the prompt cannot silently replace its model', () => {
    const t = tree(activation, { ...model, id: 'fallback', parentId: 'open', model: 'p/replacement' })
    expect(interruptedTurn(t, 'fallback')).toMatchObject({ kind: 'pending', model: 'p/original', entry: 'u', leaf: 'fallback' })
  })

  test('only the chosen branch can qualify; reset, stopped, failed and completed turns cannot', () => {
    for (const reason of ['stop', 'aborted', 'error']) {
      const t = tree(assistant(reason), activation, { type: 'reset_boundary', parentId: 'open', id: 'clear' })
      expect(interruptedTurn(t, 'a')).toBeUndefined()
      expect(interruptedTurn(t, 'open')?.kind).toBe('pending')
      expect(interruptedTurn(t, 'clear')).toBeUndefined()
    }
    expect(interruptedTurn(tree(assistant('length')), 'a')?.kind).toBe('length')
  })

  test('an exit marker is not a user Stop or proof that a tool finished', () => {
    const stop = assistant('aborted')
    const marker = { ...stop, message: { ...stop.message, errorMessage: 'Previous OMP process exited before completing the turn.' } }
    expect(interruptedTurn(tree(marker), 'a')?.kind).toBe('pending')
    expect(interruptedTurn(tree(result('tool', 'u'), { ...marker, parentId: 'tool' }), 'a')?.kind).toBe('tools')
  })

  test('the first prompt after Clear can use the retained model, not an earlier prompt', () => {
    const t = tree({ type: 'reset_boundary', id: 'clear', parentId: 'u' }, { ...user, id: 'new', parentId: 'clear', message: { role: 'user', content: 'after' } })
    expect(interruptedTurn(t, 'new')).toMatchObject({ prompt: 'after', model: 'p/original' })
  })

  test('a partly recorded task batch cannot be repaired by main-turn continuation', () => {
    const calls = ['left', 'right'].map(id => ({ type: 'toolCall', id, name: 'task', arguments: { id } }))
    const t = tree(assistant('toolUse', calls), result('left', 'a'), result('right', 'left'))
    expect(interruptedTurn(t, 'a')?.kind).toBe('tools')
    expect(interruptedTurn(t, 'left')?.kind).toBe('tools')
    expect(interruptedTurn(t, 'right')?.kind).toBe('results')
    expect(interruptedTurn(tree(assistant('aborted', calls), result('left', 'a')), 'left')).toBeUndefined()
  })
})
