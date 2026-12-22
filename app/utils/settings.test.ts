import { describe, expect, test } from 'bun:test'
import { notificationFor } from './notify'
import type { NotifyContext } from './notify'
import type { HostStatus } from './omp/types'
import { DEFAULT_SETTINGS, parseSettings, updateChannel } from './settings'

describe('parseSettings', () => {
  test('nothing stored gives the defaults', () => {
    expect(parseSettings(undefined)).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings('garbage')).toEqual(DEFAULT_SETTINGS)
  })

  test('new installations get Digitization; an existing Default keeps its look as Clean', () => {
    expect(parseSettings(undefined).appearance.layout).toBe('digitization')
    const colors = { mode: 'night', day: 'latte', night: 'mocha', accent: 'mono' } as const
    expect(parseSettings({ appearance: { ...colors, layout: 'default' } }).appearance).toEqual({ ...colors, layout: 'clean' })
    for (const layout of ['minimal', 'clean', 'digitization', 'technical'] as const) {
      expect(parseSettings({ appearance: { layout } }).appearance.layout).toBe(layout)
    }
  })

  test('new composers format Markdown without overriding a saved plain-text preference', () => {
    expect(parseSettings({ composer: { living: false } }).composer.markdown).toBe(true)
    expect(parseSettings({ composer: { markdown: false } }).composer.markdown).toBe(false)
  })

  test('old composers adopt attachment defaults; invalid fields never reset the others', () => {
    const read = (attachments?: unknown) => parseSettings({ composer: { markdown: false, attachments } }).composer
    expect(read()).toMatchObject({ markdown: false, attachments: { limit: 0, include: 'auto', overflow: 'ask' } })
    expect(read({ limit: '50', include: 'preview', overflow: 'refuse' }).attachments).toEqual({ limit: 0, include: 'preview', overflow: 'refuse' })
    expect(read({ limit: 25, include: 'sometimes', overflow: 'progressive' }).attachments).toEqual({ limit: 25, include: 'auto', overflow: 'progressive' })
    expect(read({ limit: 10, include: 'always', overflow: false }).attachments).toEqual({ limit: 10, include: 'always', overflow: 'ask' })
  })

  test('a bad value falls back alone; good ones are kept', () => {
    expect(parseSettings({ appearance: { layout: 'retro', mode: 'night', day: 'latte', night: '', accent: 'violet' }, transcript: { tools: 'expanded', thinking: 'open', working: 'timeline', rail: true }, notifications: { finished: true, needsInput: 'yes' }, artifacts: { make: 'no' }, sidebar: { projects: 500 }, composer: { markdown: true }, updates: { channel: 'nightly' } })).toEqual({
      appearance: { layout: 'digitization', mode: 'night', day: 'latte', night: 'deeper-dark', accent: 'violet' },
      transcript: { tools: 'expanded', thinking: 'folded', work: true, working: 'segments', rail: true },
      notifications: { needsInput: true, finished: true, inApp: true, system: true },
      artifacts: { make: true },
      browser: { live: true },
      sidebar: { projects: 12, deleteEmpty: true },
      composer: DEFAULT_SETTINGS.composer,
      updates: { channel: 'auto' },
    })
  })

  test('the update channel follows the installed version unless one is picked', () => {
    expect(updateChannel('auto', '0.1.0-alpha.1')).toBe('alpha')
    expect(updateChannel('auto', '1.3.0-beta.2')).toBe('beta')
    expect(updateChannel('auto', '1.3.0')).toBe('stable')
    expect(updateChannel('auto', '1.3.0-rc.1')).toBe('stable')
    expect(updateChannel('auto', undefined)).toBe('stable')
    expect(updateChannel('beta', '0.1.0-alpha.1')).toBe('beta')
  })
})

describe('notificationFor', () => {
  const status = (s: Partial<HostStatus>): HostStatus => ({ handle: 1, phase: 'idle', needsInput: false, sessionFile: '/s/a.jsonl', exit: null, ...s })
  const ctx = (c: Partial<NotifyContext> = {}): NotifyContext => ({
    focused: false,
    frontHandle: 1,
    prefs: { needsInput: true, finished: true, inApp: true, system: true },
    titleOf: f => (f === '/s/a.jsonl' ? 'Fix the parser' : undefined),
    ...c,
  })

  test('a session starting to wait on the user notifies once', () => {
    const asking = status({ phase: 'streaming', needsInput: true })
    expect(notificationFor(status({ phase: 'streaming' }), asking, ctx())).toEqual({ title: 'Fix the parser', body: 'Needs your answer to continue.', kind: 'needs', show: 'system' })
    expect(notificationFor(asking, asking, ctx())).toBeUndefined()
  })

  test('nothing while the user is looking at that session', () => {
    expect(notificationFor(status({}), status({ needsInput: true }), ctx({ focused: true }))).toBeUndefined()
    // Focused, but on another tab: still worth telling, in ompi.
    expect(notificationFor(status({}), status({ needsInput: true }), ctx({ focused: true, frontHandle: 2 }))).toMatchObject({ body: 'Needs your answer to continue.', show: 'app' })
  })

  test('in ompi while it is in front, the system\'s while behind, never both; a switch off leaves the list\'s line', () => {
    const ask = (c: Partial<NotifyContext>) => notificationFor(status({}), status({ needsInput: true }), ctx({ frontHandle: 2, ...c }))?.show
    const prefs = (p: Partial<NotifyContext['prefs']>) => ({ needsInput: true, finished: true, inApp: true, system: true, ...p })
    expect(ask({ focused: true })).toBe('app')
    expect(ask({ focused: false })).toBe('system')
    expect(ask({ focused: true, prefs: prefs({ inApp: false }) })).toBeUndefined()
    expect(ask({ focused: false, prefs: prefs({ system: false }) })).toBeUndefined()
    expect(notificationFor(status({}), status({ needsInput: true }), ctx({ frontHandle: 2, prefs: prefs({ system: false }) }))?.kind).toBe('needs')
    // The session in front with ompi behind: the system's, as before.
    expect(ask({ focused: false, frontHandle: 1 })).toBe('system')
  })

  test('a finished turn notifies only when asked for', () => {
    const done = status({ phase: 'idle' })
    expect(notificationFor(status({ phase: 'streaming' }), done, ctx())).toEqual({ title: 'Fix the parser', body: 'Finished its turn.', kind: 'finished', show: 'system' })
    expect(notificationFor(status({ phase: 'streaming' }), done, ctx({ prefs: { needsInput: true, finished: false, inApp: true, system: true } }))).toBeUndefined()
    expect(notificationFor(status({ phase: 'starting' }), done, ctx())).toBeUndefined()
  })

  test('turned off, or the session exited, or untitled', () => {
    expect(notificationFor(status({}), status({ needsInput: true }), ctx({ prefs: { needsInput: false, finished: false, inApp: true, system: true } }))).toBeUndefined()
    expect(notificationFor(status({}), status({ needsInput: true, phase: 'exited' }), ctx())).toBeUndefined()
    expect(notificationFor(status({}), status({ needsInput: true, sessionFile: null }), ctx())?.title).toBe('A session')
  })
})
