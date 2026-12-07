// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import type { InventoryItem } from './inventory'
import { inventoryGroups, itemName, sourceText, stateText } from './inventory'

const item = (kind: string, name: string, extra: Partial<InventoryItem> = {}): InventoryItem => ({
  id: `${kind}:${name}`,
  kind,
  name,
  path: `/home/u/.omp/agent/${kind}s/${name}`,
  source: { provider: 'native', providerName: 'OMP', level: 'user' },
  state: 'active',
  ...extra,
})

describe('what a session loads', () => {
  test('groups by kind in a fixed order, active first, unknown kinds last', () => {
    const groups = inventoryGroups([
      item('skill', 'zeta'),
      item('skill', 'alpha', { state: 'disabled' }),
      item('rule', 'greet'),
      item('telepathy', 'new-kind'),
      item('skill', 'beta'),
      item('context-file', 'project:AGENTS.md', { path: '/w/AGENTS.md' }),
    ])
    expect(groups.map(g => [g.label, g.items.map(itemName)])).toEqual([
      ['Context files', ['AGENTS.md']],
      ['Skills', ['beta', 'zeta', 'alpha']],
      ['Rules', ['greet']],
      ['Other', ['new-kind']],
    ])
  })

  test('the filter matches names and descriptions, and drops empty groups', () => {
    const items = [item('skill', 'nuxt'), item('rule', 'tone', { description: 'Write like Nuxt docs' }), item('mcp', 'github')]
    expect(inventoryGroups(items, 'NUXT').map(g => g.items.map(i => i.name))).toEqual([['nuxt'], ['tone']])
    expect(inventoryGroups(items, 'nothing')).toEqual([])
  })

  test('sources read as the project, the user\'s folders, a plugin by name, or omp itself', () => {
    const src = (provider: string, providerName: string, level: string, path = '/x/SKILL.md') => sourceText(item('skill', 's', { path, source: { provider, providerName, level } }))
    expect(src('native', 'OMP', 'project')).toBe('This project')
    expect(src('agents-md', 'AGENTS.md', 'project')).toBe('This project')
    expect(src('claude', 'Claude Code', 'project')).toBe('This project, from Claude Code')
    expect(src('native', 'OMP', 'user')).toBe('Your omp folder')
    expect(src('omp-plugins', 'OMP Extension Packages', 'user', '/h/.omp/plugins/node_modules/@dietrichgebert/ponytail/skills/x/SKILL.md')).toBe('ponytail plugin')
    expect(src('omp-plugins', 'OMP Extension Packages', 'user', '/h/.omp/plugins/node_modules/plain-pkg/x.md')).toBe('plain-pkg plugin')
    expect(src('builtin-defaults', 'Builtin Defaults', 'user')).toBe('Built into omp')
    expect(src('agents', 'Agent Dirs (.agent/.agents)', 'user')).toBe('Your .agents folder')
    expect(src('ssh-config', 'OpenSSH Config', 'user')).toBe('OpenSSH Config')
  })

  test('a row says when it is off or another copy wins, and nothing when on', () => {
    expect(stateText(item('skill', 'a'))).toBeUndefined()
    expect(stateText(item('skill', 'a', { state: 'disabled' }))).toBe('Off')
    expect(stateText(item('skill', 'a', { state: 'shadowed' }))).toBe('Another copy wins')
  })
})
