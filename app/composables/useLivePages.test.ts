import { expect, test } from 'bun:test'
import { mockIPC } from '@tauri-apps/api/mocks'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { useLivePlace } from './useLivePages'

test('the sidebar keeps the live page across a late PiP snapshot and rapid tab switches', async () => {
  const scope = effectScope()
  const frames = new Map<number, () => void>()
  let id = 0
  let covered = true
  let hidden = false
  let sliding = false
  let edge = 480
  const sidebar = { classList: { contains: () => false }, getBoundingClientRect: () => ({ left: edge }) }
  const globals = {
    window: {},
    document: { querySelectorAll: () => covered ? [{ getAttribute: () => 'true', closest: () => hidden ? {} : null, getAnimations: () => sliding ? [{}] : [] }] : [] },
    getComputedStyle: () => ({ borderLeftWidth: '1px', borderTopLeftRadius: '8px' }),
    requestAnimationFrame: (callback: () => void) => {
      frames.set(++id, callback)
      return id
    },
    cancelAnimationFrame: (key: number) => frames.delete(key),
  }
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const box = (left: number) => shallowRef({
    closest: (selector: string) => selector === '.side.right' ? sidebar : null,
    getBoundingClientRect: () => ({ left, top: 10, width: 200, height: 120 }),
  } as unknown as HTMLElement)
  const snapshot = Promise.withResolvers<string>()
  const firstMove = Promise.withResolvers<undefined>()
  const moves: [number, number | null][] = []
  const clips: number[][] = []
  const turn = () => Bun.sleep(0)
  const frame = async () => {
    const callbacks = [...frames.values()]
    frames.clear()
    for (const callback of callbacks) callback()
    await turn()
  }
  const captured: unknown[] = []
  try {
    Object.assign(globalThis, globals)
    mockIPC((cmd, args) => {
      if (cmd === 'tern_picture') {
        captured.push(args)
        return snapshot.promise
      }
      const { block, place } = args as { block: number, place: { x: number, clip?: number[] } | null }
      moves.push([block, place?.x ?? null])
      if (place?.clip) clips.push(place.clip)
      if (moves.length === 1) return firstMove.promise
    })
    const block = ref(41)
    const side = ref(false)
    const pip = scope.run(() => useLivePlace(() => block.value, box(10), () => true, 'pip'))!
    const panel = scope.run(() => useLivePlace(() => 41, box(500), () => side.value, 'side'))!
    expect(captured).toEqual([{ block: 41 }])
    covered = false
    side.value = true
    await nextTick()
    snapshot.resolve('old page')
    await turn()
    expect(pip.picture.value).toBeUndefined()
    expect(moves).toEqual([[41, 501]])
    block.value = 42
    side.value = false
    await nextTick()
    side.value = true
    await nextTick()
    firstMove.resolve(undefined)
    await turn()
    expect(moves).toEqual([[41, 501], [42, 10], [41, 501]])
    // The page box never moves. Only the edge revealing it changes between frames.
    edge = 630
    await frame()
    edge = 540
    await frame()
    edge = 480
    await frame()
    expect(captured).toHaveLength(2)
    expect(panel.picture.value).toBe('old page')
    expect(moves.at(-1)).toEqual([41, null])
    await frame()
    expect(panel.picture.value).toBeUndefined()
    expect(moves.at(-1)).toEqual([41, 501])
    expect(clips.at(-1)).toEqual([501, 11, 699, 129])
    // An answered request's card is still in the page, inert. It covers neither page.
    covered = hidden = true
    await frame()
    expect(captured).toHaveLength(2)
    expect(moves.at(-1)).toEqual([41, 501])
    // One still sliding out of sight does.
    sliding = true
    await frame()
    expect(captured).toHaveLength(4)
    covered = false
    scope.stop()
    await turn()
    expect(frames.size).toBe(0)
    expect(moves.slice(-2).sort()).toEqual([[41, null], [42, null]])
  }
  finally {
    scope.stop()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
