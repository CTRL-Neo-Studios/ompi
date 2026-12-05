import { describe, expect, test } from 'bun:test'
import { background } from './background'

describe('background', () => {
  test('reports a rejected task, a thrown task, and stays quiet on success', async () => {
    const seen: string[] = []
    background(async () => {
      throw new Error('fork failed')
    }, m => seen.push(m))
    background(() => {
      throw new Error('no session')
    }, m => seen.push(m))
    background(async () => 'ok', m => seen.push(m))
    background(() => undefined, m => seen.push(m))
    await Bun.sleep(0)
    expect(seen.sort()).toEqual(['fork failed', 'no session'])
  })
})
