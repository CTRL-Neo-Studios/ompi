import { describe, expect, test } from 'bun:test'
import { parseSuggestion, recallStep, sideReplies } from './composer-side'
import { parseEntries } from './schema'

describe('parseSuggestion (omp\'s own cases)', () => {
  test('a reply becomes one line, without the quotes around it', () => {
    expect(parseSuggestion('  "commit it"\n')).toBe('commit it')
    expect(parseSuggestion('`run the tests`')).toBe('run the tests')
    expect(parseSuggestion('go with\n the proposed   defaults')).toBe('go with the proposed defaults')
  })
  test('the skip word, rambling, a secret\'s placeholder and nothing are no suggestion', () => {
    expect(parseSuggestion('NO_PREDICTION')).toBeUndefined()
    expect(parseSuggestion('x'.repeat(501))).toBeUndefined()
    expect(parseSuggestion('use $$SEC1$$ for it')).toBeUndefined()
    expect(parseSuggestion('""')).toBeUndefined()
  })
})

const entry = (id: string, parentId: string | null, rest: object) => ({ id, parentId, timestamp: '', ...rest })
const message = (id: string, parentId: string | null, role: 'user' | 'assistant') => entry(id, parentId, { type: 'message', message: { role, content: [{ type: 'text', text: id }] } })
const usage = (id: string, parentId: string, purpose: string, reply: string, stopReason = 'stop') => entry(id, parentId, { type: 'model_usage', purpose, stopReason, completion: { reply } })

describe('sideReplies', () => {
  test('an interrupted response is not a completed answer to predict from', () => {
    for (const stopReason of ['aborted', 'error', 'toolUse', 'length']) {
      const last = entry('a', null, { type: 'message', message: { role: 'assistant', stopReason, content: [{ type: 'text', text: 'Partial' }] } })
      expect(sideReplies(parseEntries([last])).waiting).toBe(false)
    }
  })
  test('the newest suggestion and recap after the model\'s last answer stand', () => {
    const path = parseEntries([
      message('u1', null, 'user'),
      message('a1', 'u1', 'assistant'),
      usage('p1', 'a1', 'composer-prediction', 'old guess'),
      entry('c1', 'p1', { type: 'credential_pin' }),
      usage('r1', 'c1', 'recap', 'You were renaming the loader.'),
      usage('p2', 'r1', 'composer-prediction', '"commit it"'),
    ])
    expect(sideReplies(path)).toEqual({ anchor: 'a1', waiting: true, asked: true, suggestion: 'commit it', recap: 'You were renaming the loader.' })
  })
  test('a new message retires them; a declined suggestion counts as asked, an unfinished one doesn\'t', () => {
    const asked = parseEntries([message('a1', null, 'assistant'), usage('p1', 'a1', 'composer-prediction', 'NO_PREDICTION')])
    expect(sideReplies(asked)).toEqual({ anchor: 'a1', waiting: true, asked: true, suggestion: undefined })
    const cut = parseEntries([message('a1', null, 'assistant'), usage('p1', 'a1', 'composer-prediction', 'commit it', 'aborted')])
    expect(sideReplies(cut).asked).toBe(false)
    const moved = parseEntries([message('a1', null, 'assistant'), usage('r1', 'a1', 'recap', 'Where it stood.'), message('u2', 'r1', 'user')])
    expect(sideReplies(moved)).toEqual({ anchor: 'u2', waiting: false, asked: false })
  })
})

describe('recallStep', () => {
  const prompts = ['newest', 'older', 'oldest']
  test('↑ goes back from empty, ↓ comes forward and empties the composer past the newest', () => {
    expect(recallStep(prompts, -1, 'ArrowUp')).toEqual({ at: 0, text: 'newest' })
    expect(recallStep(prompts, 0, 'ArrowUp')).toEqual({ at: 1, text: 'older' })
    expect(recallStep(prompts, 1, 'ArrowDown')).toEqual({ at: 0, text: 'newest' })
    expect(recallStep(prompts, 0, 'ArrowDown')).toEqual({ at: -1, text: '' })
  })
  test('past the oldest and down from empty go nowhere', () => {
    expect(recallStep(prompts, 2, 'ArrowUp')).toBeUndefined()
    expect(recallStep(prompts, -1, 'ArrowDown')).toBeUndefined()
    expect(recallStep([], -1, 'ArrowUp')).toBeUndefined()
  })
})
