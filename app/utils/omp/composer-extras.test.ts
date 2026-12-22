import { describe, expect, test } from 'bun:test'
import { collapses, dropImageMarker, expandPastes, keywordsIn, nextAt, pasteToken } from './composer-extras'
import type { Paste } from './composer-extras'
import { mentionPieces } from './mentions'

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

  test('chosen lines are named in the sentence and follow it, fenced past their own backticks', () => {
    const lines = { text: 'const a = `x`\n```', wrapped: false, source: { path: 'app/[id] #1.ts', from: 12, to: 13, stamp: 's' } }
    const token = pasteToken(lines, 4)
    expect(token).toBe('[_id_ _1.ts 12–13 #4]')
    expect(expandPastes(`Fix ${token} please`, new Map([[4, lines]]))).toBe('Fix `app/[id] #1.ts` lines 12–13 please\n\n`app/[id] #1.ts` lines 12–13:\n````ts\nconst a = `x`\n```\n````')
    expect(expandPastes(`Fix ${token}`, new Map())).toBe(`Fix ${token}`)
  })

  test('chosen lines bring no file they mention along; decorators and addresses stay as they are', () => {
    const sent = (text: string) => expandPastes('[a.ts 1–1 #1]', new Map([[1, { text, wrapped: false, source: { path: 'a.ts', from: 1, to: 1, stamp: 's' } }]])).split('\n').slice(4, -1).join('\n')
    for (const text of ['// @.env', '@src/b.ts', 'see (@"my notes.md")', 'x\n@./c']) {
      expect(mentionPieces(sent(text)).every(p => typeof p === 'string')).toBe(true)
      expect(sent(text).replaceAll('\u2060', '')).toBe(text)
    }
    for (const text of ['@Component()\nclass A {}', 'me@example.com']) expect(sent(text)).toBe(text)
  })
})

describe('picture markers', () => {
  test('removing a picture takes its marker and moves the later ones down', () => {
    expect(dropImageMarker('a [Image #1] b [Image #2] c [Image #3]', 1)).toBe('a [Image #1] b c [Image #2]')
    expect(dropImageMarker('[Image #1] first', 0)).toBe(' first')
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
