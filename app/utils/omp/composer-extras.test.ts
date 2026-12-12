import { describe, expect, test } from 'bun:test'
import { collapses, dropImageMarker, expandPastes, keywordsIn, nextAt, pasteToken, sideQuestion } from './composer-extras'
import type { Paste } from './composer-extras'

describe('long pastes', () => {
  test('over 10 lines or 1000 characters a paste becomes a token', () => {
    expect(collapses('a\n'.repeat(10))).toBe(true)
    expect(collapses('a\n'.repeat(9))).toBe(false)
    expect(collapses('x'.repeat(1001))).toBe(true)
  })

  test('sent, a token is its paste: inline as typed, a block in omp\'s ATT tags; a deleted one is gone', () => {
    const pastes = new Map<number, Paste>([[1, { text: 'one\ntwo', wrapped: false }], [2, { text: 'log', wrapped: true }], [3, { text: 'gone', wrapped: false }]])
    const text = `look ${pasteToken(pastes.get(1)!, 1)} and ${pasteToken(pastes.get(2)!, 2)}`
    expect(text).toBe('look [Pasted 2 lines #1] and [Pasted 1 lines #2]')
    expect(expandPastes(text, pastes)).toBe('look one\ntwo and <ATT id="2">\nlog\n</ATT>')
    expect(expandPastes('[Pasted 3 lines #9]', pastes)).toBe('[Pasted 3 lines #9]')
  })
})

describe('picture markers', () => {
  test('removing a picture takes its marker and moves the later ones down', () => {
    expect(dropImageMarker('a [Image #1] b [Image #2] c [Image #3]', 1)).toBe('a [Image #1] b c [Image #2]')
    expect(dropImageMarker('[Image #1] first', 0)).toBe(' first')
  })
})

describe('side questions', () => {
  test('?question and /btw question ask on the side; bare /btw shows the earlier ones; ?? and a bare ? are messages', () => {
    expect(sideQuestion('? why is this slow')).toEqual({ question: 'why is this slow' })
    expect(sideQuestion('?why')).toEqual({ question: 'why' })
    expect(sideQuestion('/btw what changed')).toEqual({ question: 'what changed' })
    expect(sideQuestion('/btw')).toEqual({ earlier: true })
    for (const t of ['?', '??', 'why?', '/btwx']) expect(sideQuestion(t)).toBeUndefined()
  })
})

describe('send later', () => {
  test('a time of day is the next time the clock shows it', () => {
    const now = new Date(2026, 11, 12, 15, 0).getTime()
    expect(new Date(nextAt('16:30', now)!).toLocaleString('en-GB')).toBe('12/12/2026, 16:30:00')
    expect(new Date(nextAt('9:05', now)!).toLocaleString('en-GB')).toBe('13/12/2026, 09:05:00')
    expect(nextAt('25:00', now)).toBeUndefined()
  })
})

describe('magic keywords', () => {
  test('a standalone lowercase word, as omp finds it', () => {
    const k = [{ word: 'ultrathink' }, { word: 'chillax' }]
    expect(keywordsIn('ultrathink: why does it fail', k)).toEqual([{ word: 'ultrathink' }])
    expect(keywordsIn('no-ultrathink here, Chillax', k)).toEqual([])
  })
})
