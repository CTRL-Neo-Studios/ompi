// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import { needsArgs, routeSlash, shellCommand, slashSuggestions, typedCommand } from './slash'

describe('slash commands', () => {
  test('TUI-only and ompi commands stay local; everything else goes to omp', () => {
    expect(routeSlash('/plan add caching', false)).toEqual({ kind: 'local', name: 'plan', args: 'add caching' })
    expect(routeSlash('/ompi abc', false)).toMatchObject({ kind: 'local', name: 'ompi' })
    expect(routeSlash('/compact', false)).toEqual({ kind: 'send' })
    expect(routeSlash('fix the /plan file', false)).toEqual({ kind: 'send' })
    expect(routeSlash('/plan', true)).toEqual({ kind: 'send' })
    // TUI-only per the old snapshot, until omp's live list says it runs over RPC.
    expect(routeSlash('/goal ship it', false)).toEqual({ kind: 'local', name: 'goal', args: 'ship it' })
    expect(routeSlash('/goal ship it', false, [{ name: 'goal', source: 'builtin' }])).toEqual({ kind: 'send' })
    // ompi's own commands win even when omp lists them.
    expect(routeSlash('/fork', false, [{ name: 'fork', source: 'builtin' }])).toMatchObject({ kind: 'local', name: 'fork' })
    // ompi shows what a session loads itself (W5), whether or not omp offers /extensions over RPC.
    expect(routeSlash('/extensions', false, [{ name: 'extensions', source: 'builtin' }])).toMatchObject({ kind: 'local', name: 'extensions' })
    expect(routeSlash('/status', false)).toMatchObject({ kind: 'local', name: 'status' })
    // Bare, /plugins opens Settings › Plugins; with a subcommand omp runs it (W21).
    expect(routeSlash('/plugins', false, [{ name: 'plugins', source: 'builtin' }])).toMatchObject({ kind: 'local', name: 'plugins' })
    expect(routeSlash('/plugins disable x', false, [{ name: 'plugins', source: 'builtin' }])).toEqual({ kind: 'send' })
    expect(routeSlash('/marketplace', false, [{ name: 'marketplace', source: 'builtin' }])).toMatchObject({ kind: 'local', name: 'marketplace' })
    // omp 19.4 offers these only in its terminal; without this they went to the model as text (W6).
    expect(routeSlash('/schedule in 1h ping', false)).toEqual({ kind: 'local', name: 'schedule', args: 'in 1h ping' })
    expect(routeSlash('/local notes.md', false)).toMatchObject({ kind: 'local', name: 'local' })
    expect(routeSlash('/subagents', false)).toMatchObject({ kind: 'local', name: 'subagents' })
    // omp's /git is a terminal app; ompi opens its Git view (W10).
    expect(routeSlash('/git', false, [{ name: 'git', source: 'builtin' }])).toMatchObject({ kind: 'local', name: 'git' })
    // omp's /tree, /branch and /rewind open the outline (W29.D5), whether or not omp lists them.
    for (const name of ['tree', 'branch', 'rewind']) expect(routeSlash(`/${name}`, false, [{ name, source: 'builtin' }])).toMatchObject({ kind: 'local', name })
    // Bare /wt and /move ask in ompi first; with a branch or a path they go to omp (W16).
    const moves = [{ name: 'wt', source: 'builtin', aliases: ['worktree'] }, { name: 'move', source: 'builtin', aliases: ['cd'] }]
    expect(routeSlash('/wt', false, moves)).toMatchObject({ kind: 'local', name: 'wt' })
    expect(routeSlash('/cd ', false, moves)).toMatchObject({ kind: 'local', name: 'cd' })
    expect(routeSlash('/wt feature/x', false, moves)).toEqual({ kind: 'send' })
    expect(routeSlash('/move ~/code/other', false, moves)).toEqual({ kind: 'send' })
    expect(routeSlash('/unheard-of', false)).toEqual({ kind: 'send' })
  })

  test('suggestions mix ompi\'s commands with omp\'s, hide the bridge, and match aliases', () => {
    const fromOmp = [
      { name: 'compact', source: 'builtin' },
      { name: 'ompi', source: 'extension' },
      { name: 'model', source: 'builtin', aliases: ['m'] },
    ]
    const visible = slashSuggestions('/', fromOmp, 20)?.map(c => c.name)
    expect(visible).toContain('compact')
    expect(visible).toContain('plan')
    expect(visible).not.toContain('ompi')
    expect(slashSuggestions('/m', fromOmp)?.map(c => c.name)).toEqual(['memory', 'model'])
    expect(slashSuggestions('/plan x', fromOmp)).toBeUndefined()
    expect(needsArgs({ name: 'x', source: 's', input: { hint: '<n>' } })).toBe(true)
    expect(needsArgs({ name: 'x', source: 's' })).toBe(false)
  })

  test('Collab never goes to an extension, even with attachments or matching aliases', () => {
    for (const name of ['join', 'collab', 'leave']) {
      const commands = [{ name, source: 'extension' }, { name: 'other', aliases: [name], source: 'extension' }]
      for (const attached of [true, false]) {
        expect(routeSlash(`/${name} private`, attached, commands)).toEqual({ kind: 'local', name, args: 'private' })
      }
      expect(slashSuggestions(`/${name}`, commands)?.[0]?.source).toBe('ompi')
    }
  })

  test('/commit\'s long request reads as what was typed', () => {
    const rest = '\n\nCommit the changes you and your subagents made, nothing else.\n\n### Draft\n…'
    expect(typedCommand(`## Commit Request\n\nThe user ran \`/commit\`${rest}`)).toBe('/commit')
    expect(typedCommand(`## Commit Request\n\nThe user ran \`/commit\` with: only the docs${rest}`)).toBe('/commit only the docs')
    expect(typedCommand('## Commit Request, as I wrote it myself')).toBeUndefined()
  })

  test('/review\'s request reads as what was typed', () => {
    expect(typedCommand('## Code Review Request\n\n### Mode\n\nReviewing uncommitted changes (staged + unstaged)\n\n…')).toBe('/review')
    expect(typedCommand('## Code Review Request\n\nMode: custom instructions.\n…')).toBe('/review')
    expect(typedCommand('## Code Review Request: please look at this')).toBeUndefined()
  })

  test('!cmd runs a command through omp, !!cmd keeps it out of the context; a bare ! or !!, or attachments, is a message', () => {
    expect(shellCommand('!git status', false)).toEqual({ command: 'git status', exclude: false })
    expect(shellCommand('  !! ls -la\n', false)).toEqual({ command: 'ls -la', exclude: true })
    expect(shellCommand('! echo "a!b"', false)).toEqual({ command: 'echo "a!b"', exclude: false })
    for (const text of ['!', '!!', '!!!', 'hi !ls']) expect(shellCommand(text, false)).toBeUndefined()
    expect(shellCommand('!ls', true)).toBeUndefined()
  })
})
