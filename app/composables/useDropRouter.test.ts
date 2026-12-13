import { expect, test } from 'bun:test'
import { useDropRouter } from './useDropRouter'

test('a drag from Finder lands on the zone under the cursor, at its own coordinates', () => {
  const r = useDropRouter()
  const box = (left: number, top: number, right: number, bottom: number) => ({ getBoundingClientRect: () => ({ left, top, right, bottom }) }) as unknown as HTMLElement
  const dropped: string[][] = []
  const composer = { el: () => box(300, 600, 1000, 720), priority: 10, onDrop: (p: string[]) => void dropped.push(p) }
  const window = { el: () => box(0, 0, 1360, 760), priority: 1, onDrop: () => {} }
  const off = [r.register(composer), r.register(window)]
  // macOS reports CSS pixels though Tauri calls them physical; halving them missed the composer.
  r.dispatch({ type: 'over', position: { x: 650, y: 690 } } as never)
  expect(r.hovered.value?.priority).toBe(10)
  expect(r.dragging.value).toBe(true)
  r.dispatch({ type: 'drop', paths: ['/a'], position: { x: 650, y: 690 } } as never)
  expect(dropped).toEqual([['/a']])
  expect(r.dragging.value).toBe(false)
  off.forEach(f => f())
})
