// bun test app/utils/svg.test.ts
import { describe, expect, test } from 'bun:test'
import { createMarkdownParser } from 'comark'
import type { Palette } from './svg'
import { SVG_COLORS, drawingsPlugin, svgImage } from './svg'

const palette = Object.fromEntries(SVG_COLORS.map(c => [c, `#${c}`])) as Palette
const decode = (url: string | undefined) => decodeURIComponent(url!.replace(/^data:image\/svg\+xml;charset=utf-8,/, ''))

describe('drawings', () => {
  test('theme variables become colours; the root gets a namespace, a text colour and a size', () => {
    const out = decode(svgImage('<?xml version="1.0"?>\n<svg viewBox="0 0 760 250"><rect fill="var(--surface)" stroke="var( --border )"/><text fill="var(--c3)">a</text><path stroke="var(--other, #123)"/></svg>\n', palette))
    expect(out).toBe('<svg xmlns="http://www.w3.org/2000/svg" color="#fg" width="760" height="250" viewBox="0 0 760 250"><rect fill="#surface" stroke="#border"/><text fill="#c3">a</text><path stroke="#123"/></svg>')
  })

  test('a variable outside the list takes the colour its name points at', () => {
    const out = decode(svgImage('<svg><rect fill="var(--surface-1)" stroke="var(--grid-line)"/><text fill="var(--color-foreground)"/><path fill="var(--brand-primary)"/></svg>', palette))
    expect(out).toContain('<rect fill="#surface" stroke="#border"/><text fill="#fg"/><path fill="#accent"/>')
  })

  test('what the root already says is kept, and stroke-width is not taken for width', () => {
    const out = decode(svgImage('<svg xmlns="http://www.w3.org/2000/svg" stroke-width="2" color="red" width="10" viewBox="0 0 100 50"></svg>', palette))
    expect(out).toBe('<svg height="50" xmlns="http://www.w3.org/2000/svg" stroke-width="2" color="red" width="10" viewBox="0 0 100 50"></svg>')
  })

  test('half a drawing, or something else, stays code', () => {
    expect(svgImage('<svg viewBox="0 0 10 10"><rect/>', palette)).toBeUndefined()
    expect(svgImage('<div><svg></svg></div>', palette)).toBeUndefined()
  })

  test('the plugin marks svg fences, also inside lists, and nothing else', async () => {
    const parse = createMarkdownParser({ registerDefaultPlugins: false, plugins: [drawingsPlugin()] })
    const doc = await parse('```svg\n<svg></svg>\n```\n\n- item\n\n  ```svg\n  <svg><g/></svg>\n  ```\n\n```ts\nconst a = 1\n```\n')
    const drawings: unknown[] = []
    const walk = (n: unknown): void => {
      if (!Array.isArray(n)) return
      if (n[0] === 'pre') drawings.push((n[1] as { drawing?: string }).drawing)
      n.slice(2).forEach(walk)
    }
    doc.nodes.forEach(walk)
    expect(drawings).toEqual(['<svg></svg>', '<svg><g/></svg>', undefined])
  })
})
