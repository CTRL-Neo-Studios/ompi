import { describe, expect, test } from 'bun:test'
import { MAX_OPEN, openArtifact, shownAfterClose, stepTab } from './side-tabs'
import type { OpenArtifact } from './side-tabs'

const a = (name: string) => ({ name, path: `/s/${name}` })
const names = (list: OpenArtifact[]) => list.map(t => t.name)

describe('sidebar tabs', () => {
  test('opening adds at the end; opening again keeps the place', () => {
    let list = openArtifact([], a('a.md'), 1)
    list = openArtifact(list, a('b.html'), 2)
    list = openArtifact(list, a('a.md'), 3)
    expect(names(list)).toEqual(['a.md', 'b.html'])
    expect(list[0]!.shownAt).toBe(3)
  })

  test('past the cap, the tab shown longest ago closes, not the first opened', () => {
    let list: OpenArtifact[] = []
    for (let i = 0; i < MAX_OPEN; i++) list = openArtifact(list, a(`${i}.md`), i)
    list = openArtifact(list, a('0.md'), 10)
    list = openArtifact(list, a('new.md'), 11)
    expect(list).toHaveLength(MAX_OPEN)
    expect(names(list)).toEqual(['0.md', ...Array.from({ length: MAX_OPEN - 2 }, (_, i) => `${i + 2}.md`), 'new.md'])
  })

  test('a tab opened behind the one shown never closes the one shown', () => {
    let list: OpenArtifact[] = []
    for (let i = 0; i < MAX_OPEN; i++) list = openArtifact(list, a(`${i}.md`), i)
    list = openArtifact(list, a('new.md'), 10, '0.md')
    expect(names(list)).toEqual(['0.md', ...Array.from({ length: MAX_OPEN - 2 }, (_, i) => `${i + 2}.md`), 'new.md'])
  })

  test('opening a ninth file skips unsaved edits and the foreground tab, even while saving fails', () => {
    let list: OpenArtifact[] = []
    for (let i = 0; i < MAX_OPEN; i++) list = openArtifact(list, a(`${i}.md`), i)
    const pending = new Map(list.map(t => [t.name, true]))
    expect(openArtifact(list, a('new.md'), 10, undefined, pending)).toBe(list)
    pending.delete('0.md')
    pending.delete('3.md')
    const next = openArtifact(list, a('new.md'), 10, '0.md', pending)
    expect(names(next)).toEqual([...names(list).filter(n => n !== '3.md'), 'new.md'])
  })

  test('closing shows the next tab, else the previous, else the view', () => {
    const list = [a('x'), a('y'), a('z')].map((t, i) => ({ ...t, shownAt: i }))
    expect(shownAfterClose(list, 'y')).toBe('z')
    expect(shownAfterClose(list, 'z')).toBe('y')
    expect(shownAfterClose(list.slice(0, 1), 'x')).toBeUndefined()
  })

  test('stepping goes round the view and the tabs', () => {
    const keys = ['x', 'y']
    expect(stepTab(keys, undefined, 1)).toBe('x')
    expect(stepTab(keys, 'y', 1)).toBeUndefined()
    expect(stepTab(keys, undefined, -1)).toBe('y')
  })
})
