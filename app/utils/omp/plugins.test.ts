import { describe, expect, test } from 'bun:test'
import { featuresOn, pluginParts, runsCode, settingArg, splitName } from './plugins'

describe('plugins', () => {
  test('a row names what a plugin adds, its features\' included', () => {
    expect(pluginParts({ skills: ['./skills'], extensions: ['./x.js'] })).toEqual(['skills', 'extensions'])
    expect(pluginParts({ features: { extra: { tools: './tools' } } })).toEqual(['tools'])
    expect(pluginParts({ skills: [] })).toEqual([])
  })

  test('a plugin with extensions, tools or hooks needs a restart to change in an open session', () => {
    expect(runsCode({ skills: ['./skills'] })).toBe(false)
    expect(runsCode({ extensions: ['./x.ts'] })).toBe(true)
    expect(runsCode({ features: { opt: { hooks: './hooks' } } })).toBe(true)
  })

  test('features on: the chosen ones, else the defaults', () => {
    const m = { features: { a: { default: true }, b: {}, c: { default: true } } }
    expect(featuresOn(m, null)).toEqual(['a', 'c'])
    expect(featuresOn(m, ['b'])).toEqual(['b'])
    expect(featuresOn(m, [])).toEqual([])
  })

  test('names and values read as they should', () => {
    expect(splitName('@dietrichgebert/ponytail')).toEqual({ scope: '@dietrichgebert/', rest: 'ponytail' })
    expect(splitName('plain')).toEqual({ scope: '', rest: 'plain' })
    expect([settingArg('hi'), settingArg(3), settingArg(false)]).toEqual(['hi', '3', 'false'])
  })
})
