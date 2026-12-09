// bun test app/utils/omp/comments.test.ts
import { describe, expect, test } from 'bun:test'
import { anchorAt, foldComments, locate, waitingForOmp } from './comments'

const line = (e: object) => JSON.stringify(e)

describe('the comments log', () => {
  test('threads, replies, resolving, reopening and deleting fold into what is left', () => {
    const log = [
      line({ type: 'thread', id: 'a', at: 1, by: 'user', quote: 'pears', prefix: '- ', suffix: '\n', text: 'Quince?' }),
      line({ type: 'thread', id: 'b', at: 2, by: 'user', quote: '', prefix: '', suffix: '', text: 'Shorter.' }),
      line({ type: 'reply', id: 'a', at: 3, by: 'omp', text: 'Changed to quince.' }),
      'not json',
      line({ type: 'resolve', id: 'a', at: 4 }),
      line({ type: 'thread', id: 'c', at: 5, by: 'omp', quote: 'plums', prefix: '', suffix: '', text: 'Damsons?' }),
      line({ type: 'delete', id: 'c', at: 6 }),
      // A reply to a deleted thread, as omp might send after the user deleted it, is dropped.
      line({ type: 'reply', id: 'c', at: 7, by: 'omp', text: 'late' }),
      '',
    ].join('\n')
    const threads = foldComments(log)
    expect(threads.map(t => [t.id, t.resolved, t.messages.map(m => m.by)])).toEqual([['a', true, ['user', 'omp']], ['b', false, ['user']]])
    // Only open threads whose last word is the user's wait for omp.
    expect(waitingForOmp(threads).map(t => t.id)).toEqual(['b'])
  })
})

describe('where a thread points', () => {
  const text = 'Day one in Lisbon.\n\nWalk the Alfama and eat well.\n\nDay two in Porto. Walk the river.\n'
  test('its words, exactly', () => {
    const a = anchorAt(text, text.indexOf('Alfama'), text.indexOf('Alfama') + 6)
    expect(locate(`# Trip\n\n${text}`, a)).toEqual({ from: 8 + text.indexOf('Alfama'), to: 8 + text.indexOf('Alfama') + 6 })
  })
  test('repeated words: the one whose surroundings fit', () => {
    const second = text.indexOf('Walk the', 30)
    const a = anchorAt(text, second, second + 8)
    expect(locate(text, a)?.from).toBe(second)
    // Still the second after text lands between the two.
    const moved = text.replace('Day two', 'Then, rested, day two')
    expect(locate(moved, a)?.from).toBe(moved.indexOf('Walk the', 30))
  })
  test('words edited a little are found near; words gone are not', () => {
    const from = text.indexOf('Walk the Alfama')
    const a = anchorAt(text, from, from + 'Walk the Alfama and eat well'.length)
    const edited = text.replace('eat well', 'eat welll')
    expect(locate(edited, a)?.from).toBe(edited.indexOf('Walk the Alfama'))
    expect(locate(text.replace('Walk the Alfama and eat well.', 'Rest.'), a)).toBeUndefined()
  })
  test('a thread on the whole document points nowhere', () => {
    expect(locate(text, { quote: '', prefix: '', suffix: '' })).toBeUndefined()
  })
})
