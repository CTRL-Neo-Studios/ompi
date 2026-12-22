// Palettes (plans/W31-palettes.md): the colours ompi is drawn in, apart from the layout. A palette
// is one flavour, light or dark, given as nine colours; the other variables the stylesheet uses
// are worked out from them unless the palette gives them too. One is in use by day, one by night.
import colors from 'tailwindcss/colors'
import { z } from 'zod'
import { TAILWIND_ACCENTS } from './settings'
import type { Accent, TailwindAccent } from './settings'

/** The nine a palette is made of, as the editor names them. */
export const COLOUR_FIELDS = [
  { key: 'ground', label: 'Ground', hint: 'The window behind the panel' },
  { key: 'panel', label: 'Panel', hint: 'The panel, dialogs and menus' },
  { key: 'text', label: 'Text', hint: 'Text, and with the panel its other shades' },
  { key: 'muted', label: 'Muted text', hint: 'Labels, file names, tool rows' },
  { key: 'border', label: 'Border', hint: 'Lines between things' },
  { key: 'accent', label: 'Accent', hint: 'Status, the current item, slider heads' },
  { key: 'success', label: 'Success', hint: 'What went well' },
  { key: 'warning', label: 'Warning', hint: 'What needs a look; also tints the approval card' },
  { key: 'error', label: 'Error', hint: 'What failed' },
] as const
export type ColourKey = typeof COLOUR_FIELDS[number]['key']

/** What is worked out from the nine; a palette may give any of them itself. */
const EXTRAS = ['highlighted', 'toned', 'dimmed', 'inverted', 'fillMuted', 'fill', 'fillStrong', 'borderMuted', 'borderStrong', 'ask', 'askLine', 'glass', 'edge', 'shine'] as const
type Extra = typeof EXTRAS[number]

/** Code themes a palette can name: Shiki's, loaded by the highlighter's worker (workers/shiki.ts). */
export const CODE_THEMES = [
  'material-theme-lighter', 'material-theme-palenight', 'catppuccin-latte', 'catppuccin-frappe', 'catppuccin-macchiato',
  'catppuccin-mocha', 'github-light', 'github-dark', 'one-light', 'one-dark-pro', 'vitesse-light', 'vitesse-dark',
  'solarized-light', 'solarized-dark', 'rose-pine-dawn', 'rose-pine', 'gruvbox-light-medium', 'gruvbox-dark-medium',
  'nord', 'dracula', 'tokyo-night',
] as const
export type CodeTheme = typeof CODE_THEMES[number]
/** What a palette without a code theme is highlighted in. */
export const defaultCode = (dark: boolean): CodeTheme => (dark ? 'material-theme-palenight' : 'material-theme-lighter')
export interface Palette {
  id: string
  name: string
  dark: boolean
  /** The accent is a colour, or a Tailwind palette's name (its 500 shade by day, 400 by night). */
  colors: Record<ColourKey, string> & Partial<Record<Extra, string>>
  code?: CodeTheme
  /** Six colours for charts and drawings, in place of ompi's own. */
  series?: string[]
}

const HEX = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i
export const isHex = (s: string): boolean => HEX.test(s)

type RGBA = [number, number, number, number]
function rgba(hex: string): RGBA {
  let h = hex.slice(1)
  if (h.length <= 4) h = [...h].map(c => c + c).join('')
  const n = (i: number) => Number.parseInt(h.slice(i, i + 2), 16)
  return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1]
}
function hex([r, g, b, a]: RGBA): string {
  const two = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')
  return `#${two(r)}${two(g)}${two(b)}${a < 1 ? two(a * 255) : ''}`
}
/** `a` moved `t` of the way to `b`. */
export const mix = (a: string, b: string, t: number): string => {
  const x = rgba(a)
  const y = rgba(b)
  return hex(x.map((v, i) => v + (y[i]! - v) * t) as RGBA)
}
const alpha = (c: string, a: number): string => hex([...rgba(c).slice(0, 3), a] as RGBA)

/** WCAG contrast of `fg` laid over `bg` (bg taken as opaque): 1 to 21. */
export function contrast(fg: string, bg: string): number {
  const b = rgba(bg)
  const f = rgba(fg)
  const over = f.map((v, i) => (i < 3 ? v * f[3] + b[i]! * (1 - f[3]) : 1))
  const lum = (c: number[]) => {
    const [r, g, bl] = c.slice(0, 3).map((v) => {
      const s = v / 255
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!
  }
  const [hi, lo] = [lum(over), lum(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

const isTailwind = (a: string): a is TailwindAccent => (TAILWIND_ACCENTS as readonly string[]).includes(a)

/** The colour an accent shows as on this palette. */
export function accentColour(p: Palette, accent: string = p.colors.accent): string {
  if (accent === 'mono') return paletteVars(p)['--ui-text-highlighted']!
  return isTailwind(accent) ? colors[accent][p.dark ? 400 : 500] : accent
}

/** The stylesheet's variables for a palette: the nine, and what is worked out from them. */
export function paletteVars(p: Palette): Record<string, string> {
  const c = p.colors
  const d = p.dark
  const give = (k: Extra, made: () => string) => c[k] ?? made()
  const highlighted = give('highlighted', () => mix(c.text, d ? '#ffffff' : '#000000', 0.4))
  const a = rgba(c.border)[3]
  const dimmed = give('dimmed', () => mix(c.muted, c.panel, 0.2))
  const vars: Record<string, string> = {
    '--ground': c.ground,
    '--ui-bg': c.panel,
    // Fills are the text colour, faint, so they read on the ground and on the panel alike.
    '--ui-bg-muted': give('fillMuted', () => alpha(c.text, 0.03)),
    '--ui-bg-elevated': give('fill', () => alpha(c.text, 0.04)),
    '--ui-bg-accented': give('fillStrong', () => alpha(c.text, 0.075)),
    '--ui-bg-inverted': highlighted,
    '--ui-text-highlighted': highlighted,
    '--ui-text': c.text,
    '--ui-text-toned': give('toned', () => mix(c.text, c.muted, 0.5)),
    '--ui-text-muted': c.muted,
    '--ui-text-dimmed': dimmed,
    // What floats over the panel, and what floats over that (a menu in a dialog): a step lighter
    // each at night, where a shadow barely shows. The faintest text gains what the surface takes.
    '--layer': d ? mix(c.panel, highlighted, 0.04) : c.panel,
    '--layer-top': d ? mix(c.panel, highlighted, 0.07) : c.panel,
    '--layer-dimmed': d ? mix(dimmed, c.muted, 0.5) : dimmed,
    '--ui-text-inverted': give('inverted', () => c.panel),
    '--ui-border': c.border,
    '--ui-border-muted': give('borderMuted', () => (a < 1 ? alpha(c.border, a * 0.65) : mix(c.border, c.panel, 0.4))),
    '--ui-border-accented': give('borderStrong', () => (a < 1 ? alpha(c.border, Math.min(1, a * 1.8)) : mix(c.border, c.text, 0.2))),
    '--ui-border-inverted': highlighted,
    '--ui-success': c.success,
    '--ui-error': c.error,
    '--ui-warning': c.warning,
    '--ask': give('ask', () => mix(c.panel, c.warning, 0.08)),
    '--ask-line': give('askLine', () => mix(c.panel, c.warning, d ? 0.3 : 0.35)),
    // Technical's glass, its edge and the light along a raised top.
    '--glass': give('glass', () => alpha(c.panel, d ? 0.8 : 0.82)),
    '--edge': give('edge', () => alpha(c.text, d ? 0.11 : 0.094)),
    '--shine': give('shine', () => (d ? '#ffffff2e' : '#ffffff')),
  }
  p.series?.forEach((s, i) => (vars[`--series-${i + 1}`] = s))
  return vars
}

/** Shades of a colour as Nuxt UI takes an accent: 500 is the colour, lighter toward white,
 *  darker toward black.
 *  ponytail: straight sRGB mixes, not Tailwind's hand-tuned steps; tune per shade if one reads off. */
const SHADES: [number, string, number][] = [[50, '#ffffff', 0.95], [100, '#ffffff', 0.9], [200, '#ffffff', 0.75], [300, '#ffffff', 0.55], [400, '#ffffff', 0.3], [600, '#000000', 0.15], [700, '#000000', 0.35], [800, '#000000', 0.5], [900, '#000000', 0.62], [950, '#000000', 0.75]]

/** How a palette is put on the page with an accent choice: the variables, Nuxt UI's `primary`,
 *  and `<html data-accent>`, which the stylesheet reads for a Tailwind accent's shades. */
export function paletteLook(p: Palette, choice: Accent): { vars: Record<string, string>, primary: string, accent: string } {
  const vars = paletteVars(p)
  const a = choice === 'palette' ? p.colors.accent : choice
  if (isTailwind(a)) return { vars, primary: a, accent: a }
  if (a === 'mono') return { vars: { ...vars, '--ui-primary': vars['--ui-text-highlighted']! }, primary: 'neutral', accent: 'mono' }
  const shades = Object.fromEntries(SHADES.map(([n, to, t]) => [`--ui-color-primary-${n}`, mix(a, to, t)]))
  return { vars: { ...vars, ...shades, '--ui-color-primary-500': a, '--ui-primary': a }, primary: 'neutral', accent: 'custom' }
}

/** ompi's own colours, as the presets held them before W31, and Catppuccin's four. */
const LIGHT: Palette['colors'] = {
  ground: '#f2f2f1', panel: '#ffffff', text: '#2b2b29', muted: '#6b6b68', border: '#00000014', accent: 'orange',
  success: '#2f7d3f', warning: '#b26a00', error: '#b3402c',
  highlighted: '#1c1c1b', toned: '#4d4d4a', dimmed: '#7c7c78', inverted: '#ffffff', fillMuted: '#00000008',
  fill: '#0000000a', fillStrong: '#00000012', borderMuted: '#0000000d', borderStrong: '#00000024',
  ask: '#fbf3e4', askLine: '#e5cfa3', edge: '#00000018',
}
const DARK: Palette['colors'] = {
  ground: '#0f0f0f', panel: '#181818', text: '#dededb', muted: '#9b9b97', border: '#ffffff14', accent: 'orange',
  success: '#7fc28b', warning: '#e0a84a', error: '#ef7a63',
  highlighted: '#ececea', toned: '#bdbdb9', dimmed: '#7a7a76', inverted: '#111113', fillMuted: '#ffffff08',
  fill: '#ffffff0a', fillStrong: '#ffffff14', borderMuted: '#ffffff0d', borderStrong: '#ffffff24',
  ask: '#272114', askLine: '#54431f', edge: '#ffffff1c',
}
/** Catppuccin's flavours (catppuccin.com/palette), in order: base, mantle, text, subtext1,
 *  subtext0, overlay1, surface0, surface1, mauve, green, yellow, red, blue, sky. */
function catppuccin(id: string, name: string, dark: boolean, c: string[]): Palette {
  const [base, mantle, text, sub1, sub0, over1, surf0, surf1, mauve, green, yellow, red, blue, sky] = c as [string, ...string[]]
  return {
    id,
    name,
    dark,
    // Muted text is subtext0, or on Latte subtext1: subtext0 is under 4.5:1 on its mantle.
    colors: { ground: mantle!, panel: base, text: text!, muted: dark ? sub0! : sub1!, border: surf0!, accent: mauve!, success: green!, warning: yellow!, error: red!, ...dark && { toned: sub1! }, dimmed: over1!, borderStrong: surf1! },
    code: `catppuccin-${id}` as CodeTheme,
    series: [blue!, green!, yellow!, red!, mauve!, sky!],
  }
}
export const BUILT_IN: Palette[] = [
  { id: 'light', name: 'Light', dark: false, colors: LIGHT },
  { id: 'dark', name: 'Dark', dark: true, colors: DARK },
  { id: 'deeper-dark', name: 'Deeper dark', dark: true, colors: { ...DARK, ground: '#0d0d0f', panel: '#151517', border: '#ffffff12' } },
  { id: 'technical-light', name: 'Technical light', dark: false, colors: { ...LIGHT, ground: '#f1efec' } },
  {
    id: 'technical-dark',
    name: 'Technical dark',
    dark: true,
    colors: { ...DARK, ground: '#0b0b0d', panel: '#17171a', highlighted: '#f4f4f6', text: '#e4e4e7', muted: '#a1a1aa', dimmed: '#71717a', success: '#86d695', error: '#ff8d76', glass: '#1c1c20cc' },
  },
  catppuccin('latte', 'Catppuccin Latte', false, ['#eff1f5', '#e6e9ef', '#4c4f69', '#5c5f77', '#6c6f85', '#8c8fa1', '#ccd0da', '#bcc0cc', '#8839ef', '#40a02b', '#df8e1d', '#d20f39', '#1e66f5', '#04a5e5']),
  catppuccin('frappe', 'Catppuccin Frappé', true, ['#303446', '#292c3c', '#c6d0f5', '#b5bfe2', '#a5adce', '#838ba7', '#414559', '#51576d', '#ca9ee6', '#a6d189', '#e5c890', '#e78284', '#8caaee', '#99d1db']),
  catppuccin('macchiato', 'Catppuccin Macchiato', true, ['#24273a', '#1e2030', '#cad3f5', '#b8c0e0', '#a5adcb', '#8087a2', '#363a4f', '#494d64', '#c6a0f6', '#a6da95', '#eed49f', '#ed8796', '#8aadf4', '#91d7e3']),
  catppuccin('mocha', 'Catppuccin Mocha', true, ['#1e1e2e', '#181825', '#cdd6f4', '#bac2de', '#a6adc8', '#7f849c', '#313244', '#45475a', '#cba6f7', '#a6e3a1', '#f9e2af', '#f38ba8', '#89b4fa', '#89dceb']),
]
export const isBuiltIn = (id: string): boolean => BUILT_IN.some(p => p.id === id)

// A palette's file: the palette without its id. The worked-out colours may be given too.
const NOT_COLOUR = 'isn\'t a colour such as #1e1e2e'
const Hex = z.string({ message: NOT_COLOUR }).regex(HEX, NOT_COLOUR)
const Colours = z.object({
  ...Object.fromEntries(COLOUR_FIELDS.map(f => [f.key, Hex])) as Record<ColourKey, typeof Hex>,
  accent: z.union([Hex, z.enum(['mono', ...TAILWIND_ACCENTS])], { message: 'isn\'t a colour such as #1e1e2e' }),
  ...Object.fromEntries(EXTRAS.map(k => [k, Hex.optional()])) as Record<Extra, z.ZodOptional<typeof Hex>>,
}).strip()
const PaletteFile = z.object({
  name: z.string().trim().min(1, 'is empty').max(60, 'is over 60 characters'),
  dark: z.boolean({ message: 'must be true or false' }),
  colors: Colours,
  code: z.enum(CODE_THEMES, { message: 'isn\'t a code theme ompi has' }).optional(),
  series: z.array(Hex).length(6, 'must be six colours').optional(),
}).strip()
const Stored = PaletteFile.extend({ id: z.string().min(1) })

/** A palette as its file holds it. */
export const paletteFile = ({ id: _, ...p }: Palette): string => `${JSON.stringify(p, null, 2)}\n`

/** The palettes in a file: one, or a list. Each gets a new id. A file that isn't one says why. */
export function readPaletteFile(text: string, newId: () => string = () => crypto.randomUUID()): Palette[] {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  }
  catch {
    throw new Error('It isn\'t JSON.')
  }
  const list = Array.isArray(raw) ? raw : [raw]
  if (!list.length) throw new Error('It holds no palette.')
  return list.map((item, i) => {
    const r = PaletteFile.safeParse(item)
    if (!r.success) {
      const issue = r.error.issues[0]!
      const where = issue.path.length ? `“${issue.path.join('.')}”` : 'It'
      throw new Error(`${list.length > 1 ? `Palette ${i + 1}: ` : ''}${where} ${issue.path.length ? issue.message : 'isn\'t a palette'}.`)
    }
    return { ...r.data, id: newId() } as Palette
  })
}

/** Palettes of one's own as stored; any that can't be read are left out. */
export const readStored = (raw: unknown): Palette[] =>
  (Array.isArray(raw) ? raw : []).flatMap((p) => {
    const r = Stored.safeParse(p)
    return r.success && !isBuiltIn(r.data.id) ? [r.data as Palette] : []
  })
