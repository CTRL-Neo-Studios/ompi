import { describe, expect, test } from 'bun:test'
import { BUILT_IN, contrast, paletteFile, paletteLook, paletteVars, readPaletteFile, readStored } from './palettes'
import type { Palette } from './palettes'
import { parseSettings } from './settings'

const byId = (id: string) => BUILT_IN.find(p => p.id === id)!

// What the stylesheet set for each preset before W31 (main.css at 3b7b7fb).
const LIGHT = {
  '--ground': '#f2f2f1', '--ui-bg': '#ffffff', '--ui-bg-muted': '#00000008', '--ui-bg-elevated': '#0000000a', '--ui-bg-accented': '#00000012',
  '--ui-bg-inverted': '#1c1c1b', '--ui-text-highlighted': '#1c1c1b', '--ui-text': '#2b2b29', '--ui-text-toned': '#4d4d4a', '--ui-text-muted': '#6b6b68',
  '--ui-text-dimmed': '#7c7c78', '--ui-text-inverted': '#ffffff', '--ui-border': '#00000014', '--ui-border-muted': '#0000000d',
  '--ui-border-accented': '#00000024', '--ui-border-inverted': '#1c1c1b', '--ui-success': '#2f7d3f', '--ui-error': '#b3402c', '--ui-warning': '#b26a00',
  '--ask': '#fbf3e4', '--ask-line': '#e5cfa3',
}
const DARK = {
  '--ground': '#0f0f0f', '--ui-bg': '#181818', '--ui-bg-muted': '#ffffff08', '--ui-bg-elevated': '#ffffff0a', '--ui-bg-accented': '#ffffff14',
  '--ui-bg-inverted': '#ececea', '--ui-text-highlighted': '#ececea', '--ui-text': '#dededb', '--ui-text-toned': '#bdbdb9', '--ui-text-muted': '#9b9b97',
  '--ui-text-dimmed': '#7a7a76', '--ui-text-inverted': '#111113', '--ui-border': '#ffffff14', '--ui-border-muted': '#ffffff0d',
  '--ui-border-accented': '#ffffff24', '--ui-border-inverted': '#ececea', '--ui-success': '#7fc28b', '--ui-error': '#ef7a63', '--ui-warning': '#e0a84a',
  '--ask': '#272114', '--ask-line': '#54431f',
}

describe('built-in palettes', () => {
  test('hold the colours each preset had', () => {
    expect(paletteVars(byId('light'))).toMatchObject(LIGHT)
    expect(paletteVars(byId('dark'))).toMatchObject(DARK)
    // Its panel was #111113, too close to the ground to read as a layer.
    expect(paletteVars(byId('deeper-dark'))).toMatchObject({ ...DARK, '--ground': '#0d0d0f', '--ui-bg': '#151517', '--ui-border': '#ffffff12' })
    expect(paletteVars(byId('technical-light'))).toMatchObject({ ...LIGHT, '--ground': '#f1efec', '--glass': '#ffffffd1', '--edge': '#00000018', '--shine': '#ffffff' })
    // Its inverted fills and borders were Dark's (#ececea); they follow its own strongest text now.
    expect(paletteVars(byId('technical-dark'))).toMatchObject({
      ...DARK, '--ground': '#0b0b0d', '--ui-bg': '#17171a', '--ui-text-highlighted': '#f4f4f6', '--ui-bg-inverted': '#f4f4f6', '--ui-border-inverted': '#f4f4f6',
      '--ui-text': '#e4e4e7', '--ui-text-muted': '#a1a1aa', '--ui-text-dimmed': '#71717a', '--ui-success': '#86d695', '--ui-error': '#ff8d76',
      '--glass': '#1c1c20cc', '--edge': '#ffffff1c', '--shine': '#ffffff2e',
    })
  })

  test('muted text reads on the panel and the ground of each', () => {
    for (const p of BUILT_IN) {
      for (const bg of [p.colors.panel, p.colors.ground]) expect(contrast(p.colors.muted, bg)).toBeGreaterThanOrEqual(4.5)
    }
  })

  test('text on what floats reads as well as on the panel', () => {
    for (const p of BUILT_IN) {
      const v = paletteVars(p)
      const onPanel = contrast(v['--ui-text-dimmed']!, p.colors.panel)
      for (const bg of [v['--layer']!, v['--layer-top']!]) {
        expect(contrast(p.colors.muted, bg)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(v['--layer-dimmed']!, bg)).toBeGreaterThanOrEqual(onPanel)
      }
    }
  })
})

describe('old appearance', () => {
  test('each preset and theme becomes the palettes that look the same', () => {
    const night = { minimal: 'dark', default: 'deeper-dark', technical: 'technical-dark' } as const
    for (const preset of ['minimal', 'default', 'technical'] as const) {
      for (const [theme, mode] of [['system', 'system'], ['light', 'day'], ['dark', 'night']] as const) {
        expect(parseSettings({ appearance: { preset, theme, accent: 'violet' } }).appearance).toEqual({
          layout: preset === 'default' ? 'clean' : preset, mode, day: preset === 'technical' ? 'technical-light' : 'light', night: night[preset], accent: 'violet',
        })
      }
    }
  })

  test('a preset a later version removed keeps the rest', () => {
    expect(parseSettings({ appearance: { preset: 'retro', theme: 'dark', accent: 'mono' } }).appearance).toEqual({ layout: 'digitization', mode: 'night', day: 'light', night: 'deeper-dark', accent: 'mono' })
  })
})

describe('accents', () => {
  const mocha = byId('mocha')
  test('the palette\'s own colour becomes primary, with shades worked out', () => {
    const look = paletteLook(mocha, 'palette')
    expect(look).toMatchObject({ primary: 'neutral', accent: 'custom' })
    expect(look.vars['--ui-primary']).toBe('#cba6f7')
    expect(look.vars['--ui-color-primary-500']).toBe('#cba6f7')
    expect(look.vars['--ui-color-primary-50']).toMatch(/^#f[\da-f]{5}$/)
  })
  test('a Tailwind accent is left to Nuxt UI; black and white is the strongest text', () => {
    expect(paletteLook(mocha, 'teal')).toMatchObject({ primary: 'teal', accent: 'teal' })
    expect(paletteLook(mocha, 'teal').vars['--ui-primary']).toBeUndefined()
    expect(paletteLook(byId('light'), 'mono').vars['--ui-primary']).toBe('#1c1c1b')
    expect(paletteLook(byId('light'), 'palette')).toMatchObject({ primary: 'orange', accent: 'orange' })
  })
})

describe('palette files', () => {
  let n = 0
  const id = () => `new-${++n}`

  test('an exported palette imports as itself, with a new id', () => {
    const mocha = byId('mocha')
    const [back] = readPaletteFile(paletteFile(mocha), id)
    expect(back).toEqual({ ...mocha, id: back!.id })
    expect(back!.id).not.toBe('mocha')
    expect(readPaletteFile(JSON.stringify([JSON.parse(paletteFile(mocha)), JSON.parse(paletteFile(byId('light')))]), id).map(p => p.name)).toEqual(['Catppuccin Mocha', 'Light'])
  })

  test('a file that isn\'t one says why', () => {
    const good = JSON.parse(paletteFile(byId('latte'))) as Palette
    const bad = (change: (p: Record<string, unknown>) => void) => {
      const p = structuredClone(good) as unknown as Record<string, unknown>
      change(p)
      return () => readPaletteFile(JSON.stringify(p), id)
    }
    expect(() => readPaletteFile('{ nope', id)).toThrow('It isn\'t JSON.')
    expect(() => readPaletteFile('[]', id)).toThrow('It holds no palette.')
    expect(bad(p => delete (p.colors as Record<string, unknown>).ground)).toThrow('“colors.ground” isn\'t a colour such as #1e1e2e.')
    expect(bad(p => ((p.colors as Record<string, unknown>).text = 'blue'))).toThrow('“colors.text” isn\'t a colour such as #1e1e2e.')
    expect(bad(p => (p.code = 'neon'))).toThrow('“code” isn\'t a code theme ompi has.')
    expect(bad(p => (p.name = ' '))).toThrow('“name” is empty.')
    expect(() => readPaletteFile(JSON.stringify([good, { ...good, dark: 'yes' }]), id)).toThrow('Palette 2: “dark” must be true or false.')
  })

  test('stored palettes that can\'t be read, or take a built-in\'s id, are left out', () => {
    const own = { ...byId('mocha'), id: 'mine' }
    expect(readStored([own, { ...own, id: 'light' }, { id: 'x' }, 'junk'])).toEqual([own])
    expect(readStored(undefined)).toEqual([])
  })
})
