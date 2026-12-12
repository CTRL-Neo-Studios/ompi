import { describe, expect, test } from 'bun:test'
import { SHORTCUTS, chordMap, kbds, shortcutGroups } from './shortcuts'

describe('the shortcut table', () => {
  test('chords are unique and show as keys', () => {
    const chords = Object.values(SHORTCUTS).map(s => s.chord)
    expect(new Set(chords).size).toBe(chords.length)
    expect(kbds('reopenView')).toEqual(['meta', 'shift', 't'])
    expect(kbds('details')).toEqual(['meta', '\\'])
    expect(kbds('recentView')).toEqual(['meta', '1–9'])
  })

  test('a group binds by chord', () => {
    expect(chordMap('Session', { model: 1, plan: 2, find: 3, prevPrompt: 4, nextPrompt: 5 })).toEqual({ meta_m: 1, meta_shift_p: 2, meta_f: 3, meta_alt_arrowup: 4, meta_alt_arrowdown: 5 })
  })

  test('every shortcut is listed once, in its group', () => {
    const listed: string[] = shortcutGroups().flatMap(g => g.items.map(i => i.id))
    expect(listed.sort()).toEqual(Object.keys(SHORTCUTS).sort())
  })
})
