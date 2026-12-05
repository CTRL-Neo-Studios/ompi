// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import { needsArgs, routeSlash, slashSuggestions } from './slash'

describe('slash commands', () => {
  test('TUI-only and ompi commands stay local; everything else goes to omp', () => {
    expect(routeSlash('/plan add caching', false)).toEqual({ kind: 'local', name: 'plan', args: 'add caching' })
    expect(routeSlash('/ompi abc', false)).toMatchObject({ kind: 'local', name: 'ompi' })
    expect(routeSlash('/compact', false)).toEqual({ kind: 'send' })
    expect(routeSlash('fix the /plan file', false)).toEqual({ kind: 'send' })
    expect(routeSlash('/plan', true)).toEqual({ kind: 'send' })
  })

  test('suggestions mix ompi\'s commands with omp\'s, hide the bridge, and match aliases', () => {
    const fromOmp = [
      { name: 'compact', source: 'builtin' },
      { name: 'ompi', source: 'extension' },
      { name: 'model', source: 'builtin', aliases: ['m'] },
    ]
    expect(slashSuggestions('/', fromOmp)?.map(c => c.name)).toEqual(['plan', 'new', 'fork', 'tree', 'compact', 'model'])
    expect(slashSuggestions('/m', fromOmp)?.map(c => c.name)).toEqual(['model'])
    expect(slashSuggestions('/plan x', fromOmp)).toBeUndefined()
    expect(needsArgs({ name: 'x', source: 's', input: { hint: '<n>' } })).toBe(true)
    expect(needsArgs({ name: 'x', source: 's' })).toBe(false)
  })
})
