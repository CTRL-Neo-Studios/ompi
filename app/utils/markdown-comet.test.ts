import { describe, expect, test } from 'bun:test'
import type { Node } from 'comark'
import { createStreamRenderer, getStreamKey } from 'comark/effects'
import { cometEffects, releaseEnd } from './markdown-comet'

function stream() {
  let time = 0
  const renderer = createStreamRenderer({ now: () => time })
  return (now: number, nodes: Node[], streaming = true) => {
    time = now
    const out = renderer.render(nodes, { streaming, effects: cometEffects })
    expect(renderer.pending()).toBe(false)
    return out
  }
}

const paragraph = (text: string): Node[] => [['p', {}, text]]
function textOf(node: Node): string {
  return typeof node === 'string' ? node : (node.slice(2) as Node[]).map(textOf).join('')
}

describe('streaming text reveal', () => {
  test('a paced release keeps both halves of a supplementary character together', () => {
    const text = 'a𠀀b'
    expect(text.slice(0, releaseEnd(text, 2.5))).toBe('a')
    expect(text.slice(0, releaseEnd(text, 3))).toBe('a𠀀')
  })

  test('a snapshot, a pause and Stop leave settled text alone', () => {
    const show = stream()
    const snapshot = paragraph('Already here')
    expect(show(0, snapshot, false)).toEqual(snapshot)
    const next = show(30, paragraph('Already here and more'))
    expect(next).toMatchObject([['p', {}, 'Already here', ['span', {}, ' and more']]])
    const last = paragraph('Already here and more text')
    expect(show(500, last)).toMatchObject([['p', {}, 'Already here and more', ['span', {}, ' text']]])
    expect(show(510, last, false)).toEqual(last)
    expect(show(520, last)).toEqual(last)
  })

  test('reformatting a paragraph does not replay its settled words', () => {
    const show = stream()
    show(0, paragraph('Earlier'))
    const formatted: Node = ['strong', {}, 'Earlier']
    expect(show(400, [['p', {}, formatted, ' words']])).toMatchObject([['p', {}, formatted, ['span', {}, ' words']]])
  })

  test('one release keeps its identity; a long paragraph only carries its recent batches', () => {
    const show = stream()
    let text = ''
    let previousKey: string | undefined
    for (let i = 0; i < 160; i++) {
      text += `word ${i} `
      const [p] = show(i * 16, paragraph(text))
      if (!Array.isArray(p)) throw new Error('Missing paragraph')
      expect(textOf(p)).toBe(text)
      const spans = (p.slice(2) as Node[]).filter(Array.isArray)
      expect(spans.length).toBeLessThanOrEqual(15)
      if (i) expect(getStreamKey(spans.at(-2)!)).toBe(previousKey)
      previousKey = getStreamKey(spans.at(-1)!)
      expect(previousKey).toBeDefined()
    }
  })

  test('a burst does not split every word or decorate code, tables or embedded output', () => {
    const show = stream()
    const burst = 'multi word release '.repeat(200)
    const stable: Node[] = [
      ['pre', { diagram: 'graph' }, ['code', {}, 'source']],
      ['table', {}, ['tr', {}, ['td', {}, 'value']]],
      ['p', {}, ['code', { math: 'x' }, 'x'], ['img', { src: 'image.png' }]],
    ]
    const [p, ...rest] = show(0, [...paragraph(burst), ...stable])
    expect(p).toMatchObject(['p', {}, ['span', {}, burst]])
    expect(rest).toEqual(stable)
  })
})
