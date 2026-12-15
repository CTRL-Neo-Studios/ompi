import { describe, expect, test } from 'bun:test'
import { parseFrame } from '../omp/frames'
import { pasteText, streamOf } from './streams'

const STREAMS = ['prose-50', 'prose-200', 'thinking', 'long-reply', 'code-5000', 'table-200', 'tools-200', 'bash-1mb', 'agents-8']

describe('synthetic streams', () => {
  test.each(STREAMS)('%s: every frame is one the app routes on, inside one whole turn', (name) => {
    const frames = [...streamOf(name, 2)!.frames]
    const types = frames.map(f => parseFrame(f).type)
    expect(types).not.toContain('ignored')
    expect(types[0]).toBe('agent_start')
    expect(types.slice(-3)).toEqual(['turn_end', 'agent_end', 'session_settled'])
  })

  test('prose-N sends N deltas a second, plus the turn\'s start and end', () => {
    const s = streamOf('prose-200', 3)!
    expect(s.rate).toBe(200)
    expect([...s.frames].filter(f => f.type === 'message_update')).toHaveLength(200 * 3)
  })

  test('fixed-size replies are spread over the requested seconds', () => {
    const s = streamOf('long-reply', 10)!
    const frames = [...s.frames]
    const text = frames.map(f => parseFrame(f)).map(f => (f.type === 'message_update' ? f.assistantMessageEvent.delta : '')).join('')
    expect(text.length).toBeGreaterThanOrEqual(99_000)
    expect(text.match(/^```ts$/gm)).toHaveLength(40)
    expect(s.rate * 10).toBeGreaterThanOrEqual(frames.length)
  })

  test('other workloads have no stream', () => {
    expect(streamOf('scroll', 5)).toBeUndefined()
  })

  test('paste text is exactly the size asked for, with many lines', () => {
    const text = pasteText(50_000)
    expect(text).toHaveLength(50_000)
    expect(text.split('\n').length).toBeGreaterThan(500)
  })
})
