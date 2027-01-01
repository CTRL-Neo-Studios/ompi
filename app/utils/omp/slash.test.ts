// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import { needsArgs, routeSlash, runPlan, shellCommand, slashSuggestions, typedCommand, visibleCommand } from './slash'
import { expandPastes } from './composer-extras'

describe('slash commands', () => {
  test('TUI-only and ompi commands stay local; everything else goes to omp', () => {
    expect(routeSlash('/plan add caching', false)).toEqual({ kind: 'local', name: 'plan', args: 'add caching' })
    expect(routeSlash('/ompi abc', false)).toMatchObject({ kind: 'local', name: 'ompi' })
    expect(routeSlash('/compact', false)).toEqual({ kind: 'send' })
    expect(routeSlash('fix the /plan file', false)).toEqual({ kind: 'send' })
    expect(routeSlash('/plan', true).kind).toBe('refuse')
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
      expect(routeSlash(`/${name} private`, false, commands)).toEqual({ kind: 'local', name, args: 'private' })
      expect(routeSlash(`/${name} private`, true, commands).kind).toBe('refuse')
      expect(slashSuggestions(`/${name}`, commands)?.[0]?.source).toBe('ompi')
    }
  })

  test('context commands are never sent as text, through aliases or on other destinations', () => {
    const builtin = { name: 'fresh', source: 'builtin' }
    for (const name of ['clear', 'fresh']) {
      const c = `/${name.toUpperCase()}`
      expect(routeSlash(c, false, [builtin])).toEqual({ kind: 'local', name, args: '' })
      expect(routeSlash(c, true, [builtin]).kind).toBe('refuse')
      expect(routeSlash(c, false, [builtin], true).kind).toBe('refuse')
      for (const text of [`${c} now`, `${c}:`, `${c}:now`, `?${c}`, `/queue: ${c}`, `/btw ${c}`, `/plan ${c}`, `[Image #1] ${c}`, `<ATT id="2">${c}</ATT>`]) {
        expect(routeSlash(text, false, [builtin]).kind).toBe('refuse')
      }
      expect(routeSlash(`${c}-example`, false).kind).toBe('send')
      expect(routeSlash(`Discuss ${c}`, false).kind).toBe('send')
      expect(slashSuggestions(c, [builtin])?.map(x => x.source)).toEqual(['ompi'])
    }
    const plugin = { name: 'fresh', source: 'extension', aliases: ['reconnect'] }
    const alias = { name: 'other', source: 'extension', aliases: ['FRESH'] }
    for (const list of [[], [plugin], [alias], [builtin, plugin], [builtin, alias]]) {
      expect(routeSlash('/fresh', false, list).kind).toBe('refuse')
      expect(slashSuggestions('/fresh', list)).toEqual([])
      expect(list.filter(visibleCommand)).toEqual([])
    }
    expect(routeSlash('/reconnect', false, [plugin]).kind).toBe('refuse')
    expect(routeSlash('/other', false, [alias]).kind).toBe('refuse')
    expect(routeSlash('/clear', false, [{ name: 'clear', source: 'extension' }]).kind).toBe('local')
    expect(routeSlash('/resume', false)).toMatchObject({ kind: 'local', name: 'resume' })
    expect(routeSlash('/handoff', false).kind).toBe('refuse')
    expect(routeSlash('/handoff', false, [{ name: 'handoff', source: 'extension' }]).kind).toBe('refuse')
    expect(routeSlash('/handoff describe next steps', false, [{ name: 'handoff', source: 'builtin' }]).kind).toBe('send')
  })

  test('private names and aliases never reach either command menu or become a forwarded message', () => {
    const collisions = [
      { name: 'secrets', source: 'extension' },
      { name: 'Secrets:add', source: 'custom' },
      { name: 'other', source: 'extension', aliases: ['SeCrEtS'] },
      { name: 'invite', source: 'extension', aliases: ['JOIN'] },
    ]
    expect(collisions.filter(visibleCommand)).toEqual([])
    expect(slashSuggestions('/secrets', [...collisions, { name: 'secrets-example', source: 'custom' }])).toEqual([])
    for (const prefix of ['', '/queue:', '?', '/btw:', '/plan:?', '? /queue:']) {
      for (const restricted of [false, true]) {
        const route = routeSlash(`${prefix}<ATT id="2">/secrets</ATT>`, restricted, collisions, true)
        expect(route.kind).toBe('refuse')
        expect(route.kind === 'refuse' && route.reason).toContain('protected input')
      }
    }
    const marker = 'synthetic-marker'
    for (const command of ['/secrets', '/Secrets:add', '/SECRETS\tlist', '/secrets\nrm']) {
      for (const prefix of ['', '/queue:', '/plan ', '/btw\t', '?', '[Image #2] ', '/QUEUE:/plan\n? /BTW: [Image #1] ']) {
        const text = `  ${prefix}${command} ${marker}`
        for (const wrapped of [true, false]) {
          const expanded = expandPastes('[Pasted 1 lines #1]', new Map([[1, { text, wrapped }]]))
          for (const restricted of [true, false]) {
            const route = routeSlash(expanded, restricted, collisions)
            expect(route.kind).toBe('refuse')
            expect(route.kind === 'refuse' && route.reason).toContain('protected input')
            expect(JSON.stringify(route)).not.toContain(marker)
          }
        }
      }
    }
    for (const text of ['use /secrets here', '@s:work', '/secrets-example', '/secrets/file', '/skill:name', '/custom:hello', '/queueable']) {
      expect(routeSlash(text, true, collisions)).toEqual({ kind: 'send' })
    }
  })

  test('controls missing on 19.4 and disabled Review never turn into prompts', () => {
    const old = [{ name: 'reload-plugins', source: 'builtin' }, { name: 'move', source: 'builtin' }]
    const live = [{ name: 'reload', aliases: ['refresh'], source: 'builtin' }, { name: 'move', aliases: ['cd'], source: 'builtin' }]
    for (const text of ['/reload', '/reload keep', '/refresh keep', '/cd elsewhere', '/text-tools', '/sampling', '/dose', '/perf', '/review']) {
      expect(routeSlash(text, false, old).kind).toBe('refuse')
    }
    expect(routeSlash('/reload-plugins', false, old).kind).toBe('send')
    for (const text of ['/reload', '/reload keep', '/refresh keep', '/cd elsewhere']) {
      expect(routeSlash(text, false, live).kind).toBe('send')
      expect(routeSlash(text, true, live).kind).toBe('refuse')
      expect(routeSlash(`/queue ${text}`, false, live).kind).toBe('refuse')
    }
    for (const text of ['/Reload', ' /reload keep', '/REFRESH', '/Move here', '? /refresh']) {
      expect(routeSlash(text, false, live).kind).toBe('refuse')
    }
    expect(routeSlash('/refresh keep', false, live, true).kind).toBe('refuse')
  })

  test('retired commands need a live name or alias; only offer an explicit supported replacement', () => {
    for (const name of ['precise', 'reload-plugins']) {
      for (const restricted of [true, false]) {
        expect(routeSlash(`/${name}:on`, restricted).kind).toBe('refuse')
        for (const c of [{ name, source: 'custom' }, { name: 'other', aliases: [name], source: 'extension' }]) {
          expect(routeSlash(`/${name}:on`, restricted, [c])).toEqual({ kind: 'send' })
          expect(routeSlash(`/${name}:on`, restricted, [c], true).kind).toBe('refuse')
        }
      }
      expect(routeSlash(`/plan /${name}`, false).kind).toBe('refuse')
    }
    const reload = { name: 'reload', source: 'builtin', subcommands: [{ name: 'keep' }] }
    expect(routeSlash('/reload-plugins', false, [reload])).toMatchObject({ kind: 'refuse', reload: true })
    expect(routeSlash('/reload-plugins', false, [{ ...reload, subcommands: [{ name: 'tree' }] }])).toMatchObject({ kind: 'refuse', reload: false })
    expect(routeSlash('/reload-plugins', true, [reload])).toMatchObject({ kind: 'refuse', reload: false })
    expect(routeSlash('/plan /reload-plugins', false, [reload])).toMatchObject({ kind: 'refuse', reload: false })
  })

  test('side questions accept separators and reject nested controls instead of asking about them', () => {
    for (const text of ['?why', '? why', '/btw why', '/btw:why']) expect(routeSlash(text, false)).toEqual({ kind: 'local', name: 'btw', args: 'why' })
    expect(routeSlash('/btw', false)).toEqual({ kind: 'local', name: 'btw', args: '' })
    expect(routeSlash('?why', false, [], true)).toEqual({ kind: 'local', name: 'btw', args: 'why' })
    expect(routeSlash('?/secrets', false, [], true).kind).toBe('refuse')
    for (const text of ['?', '??', 'why?', '/btwx']) expect(routeSlash(text, false)).toEqual({ kind: 'send' })
    for (const text of ['?/plan on', '/btw:/plan:off', '/queue /plan on', '/plan /queue hello', '[Image #1] /plan off']) expect(routeSlash(text, false).kind).toBe('refuse')
  })

  test('Plan switches are idempotent, bare toggles, tasks enter first', async () => {
    for (const initial of [false, true]) {
      for (const args of ['', 'on', 'off', 'off by one']) {
        const calls: (boolean | string)[] = []
        const planning = { value: initial }
        const route = routeSlash(`/plan:${args}`, false)
        if (route.kind !== 'local') throw new Error('Expected local Plan')
        await runPlan(route.args, {
          planning,
          async setPlanning(on) {
            calls.push(on)
            planning.value = on
          },
          async prompt(task) { calls.push(task) },
        }, () => true)
        const on = args ? args !== 'off' : !initial
        expect(calls).toEqual([...(on === initial ? [] : [on]), ...(args === 'off by one' ? [args] : [])])
      }
    }
  })

  test('Plan never sends a task after a failed, unconfirmed or stale entry', async () => {
    for (const outcome of ['failed', 'unconfirmed', 'stale']) {
      const planning = { value: false }
      const sent: string[] = []
      await expect(runPlan('fix the bug', {
        planning,
        async setPlanning() {
          if (outcome === 'failed') throw new Error('not available')
          planning.value = outcome !== 'unconfirmed'
        },
        async prompt(task) { sent.push(task) },
      }, () => outcome !== 'stale')).rejects.toThrow()
      expect(sent).toEqual([])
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
    expect(routeSlash('!!echo local', true).kind).toBe('refuse')
    expect(routeSlash('/queue: !!echo local', false).kind).toBe('refuse')
    expect(routeSlash('[Image #1] !!echo local', false).kind).toBe('refuse')
  })
})
