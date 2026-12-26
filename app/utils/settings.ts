// App settings that belong to ompi, not omp. Stored in `settings.json`; anything missing or
// unreadable falls back to the defaults field by field.
import { z } from 'zod'
import type { AttachmentPolicy } from './attachment-policy'

/** What is drawn (W31): decoration, glass, mono labels, the dot field. A layout owns no colour;
 *  `<html data-preset>` carries it for the stylesheet. */
export const LAYOUTS = [
  { value: 'minimal', label: 'Minimal', description: 'The bare layout, no decoration' },
  { value: 'clean', label: 'Clean', description: 'Soft light, glass and small status graphics' },
  { value: 'digitization', label: 'Digitization', description: 'Dithered edges, pixel grids and stepped motion' },
  { value: 'technical', label: 'Technical', description: 'One canvas, mono labels and a dot field behind it' },
] as const
export type Layout = typeof LAYOUTS[number]['value']

/** Which palette is in use: the day's, the night's, or as the computer is. */
export const MODES = [
  { value: 'system', label: 'System', icon: 'i-lucide-monitor' },
  { value: 'day', label: 'Day', icon: 'i-lucide-sun' },
  { value: 'night', label: 'Night', icon: 'i-lucide-moon' },
] as const
export type DayNight = typeof MODES[number]['value']

/** Tailwind palettes an accent can be. */
export const TAILWIND_ACCENTS = ['blue', 'indigo', 'violet', 'pink', 'rose', 'orange', 'amber', 'lime', 'emerald', 'teal', 'cyan'] as const
export type TailwindAccent = typeof TAILWIND_ACCENTS[number]
/** The accent picker: the palette's own accent, or one in its place for every palette. `mono`
 *  is the palette's strongest text colour. */
export const ACCENTS = ['palette', 'mono', ...TAILWIND_ACCENTS] as const
export type Accent = typeof ACCENTS[number]

/** How much of a tool call's diff or output shows before you open it. */
export const FOLDS = [
  { value: 'folded', label: 'Folded', description: 'Just the line that says what it was' },
  { value: 'preview', label: 'Preview', description: 'The first few lines, the rest a click away' },
  { value: 'expanded', label: 'Expanded', description: 'All of it' },
] as const
export type Fold = typeof FOLDS[number]['value']
export const TOOL_FOLDS = [...FOLDS, { value: 'hidden', label: 'Hidden', description: 'Hide completed routine calls, not questions, failures or results' }] as const
export type ToolFold = typeof TOOL_FOLDS[number]['value']

/** How much of a thought shows before you open it: the same three, as a thought's row reads
 *  them (plans/W32-work-rows.md W32.D6). */
export const THOUGHT_LINES: readonly { value: Fold, label: string, description: string }[] = [
  { value: 'folded', label: 'One line', description: 'Its first line, the rest a click away' },
  { value: 'preview', label: 'A few lines', description: 'Its first three lines' },
  { value: 'expanded', label: 'All', description: 'All of it' },
]

/** What a run of work shows while its turn goes on (plans/W32-work-rows.md W32.D3). */
export const WORKING = [
  { value: 'segments', label: 'Segments', description: 'Each thought on a line with what it led to; the newest part open' },
  { value: 'thoughts', label: 'Thoughts', description: 'Thoughts only, one line each; calls show once you open the run' },
  { value: 'steps', label: 'Steps', description: 'The last three steps, with every call' },
] as const
export type Working = typeof WORKING[number]['value']

/** Release channels on the update site (README, "Release"). `auto` follows the channel of the
 *  version installed: `0.1.0-alpha.2` is on alpha, `0.2.0` on stable. */
export const UPDATE_CHANNELS = [
  { value: 'auto', label: 'Same as this version' },
  { value: 'stable', label: 'Stable', description: 'Tested releases' },
  { value: 'beta', label: 'Beta', description: 'Sooner, mostly finished' },
  { value: 'alpha', label: 'Alpha', description: 'Soonest, least tested' },
] as const
export type UpdateChannel = typeof UPDATE_CHANNELS[number]['value']

/** The channel to ask the update site for: the setting, or for `auto` the word after the `-` in
 *  `version` when it names a channel, else stable. */
export function updateChannel(setting: UpdateChannel, version: string | undefined): Exclude<UpdateChannel, 'auto'> {
  if (setting !== 'auto') return setting
  const tag = /^[^-]+-([a-z]+)/.exec(version ?? '')?.[1]
  return tag === 'alpha' || tag === 'beta' ? tag : 'stable'
}

const LIMITS = [5, 10, 25, 50, 0] as const
export const ATTACHMENT_LIMITS = LIMITS.map(value => ({ value, label: value ? `${value} MiB` : 'Unlimited' }))
export const ATTACHMENT_INCLUDE = [
  { value: 'always', label: 'Always' },
  { value: 'auto', label: 'When possible' },
  { value: 'preview', label: 'Preview only' },
] satisfies { value: AttachmentPolicy['include'], label: string }[]
export const ATTACHMENT_OVERFLOW = [
  { value: 'ask', label: 'Ask first' },
  { value: 'progressive', label: 'Read progressively' },
  { value: 'refuse', label: 'Refuse' },
] satisfies { value: AttachmentPolicy['overflow'], label: string }[]

export interface Settings {
  appearance: { layout: Layout, mode: DayNight, day: string, night: string, accent: Accent }
  transcript: {
    /** Diffs and output under tool calls. In Preview, output stays folded unless the call failed. */
    tools: ToolFold
    /** The model's thinking: how many of a thought's lines its row shows. */
    thinking: Fold
    /** Runs of thinking and tool calls fold under one head (plans/W18-fold.md). */
    work: boolean
    /** What a run shows while its turn goes on. */
    working: Working
    /** A hairline down a run's rows with a dot for each thought (W32.D5). */
    rail: boolean
  }
  notifications: {
    /** A session that isn't in front asks a question or wants an approval. */
    needsInput: boolean
    /** A session that isn't in front finishes its turn. */
    finished: boolean
    /** Said in ompi while it is in front (plans/W60 §3.2). */
    inApp: boolean
    /** Said with a system notification while ompi is behind. */
    system: boolean
  }
  artifacts: {
    /** omp is told to make artifacts (plans/ARTIFACTS.md §3.2). */
    make: boolean
  }
  browser: {
    /** omp's pages show live in ompi's window (plans/W34-browser-pip.md, W34.D7). */
    live: boolean
  }
  sidebar: {
    /** How many of the most recently active projects the sidebar lists (QoL1 §3.2). */
    projects: number
    /** Delete sessions nothing was asked in once untouched for a day; omp writes one each time
     *  it starts (plans/W27-windows.md §6.5). */
    deleteEmpty: boolean
  }
  composer: {
    /** Rich Markdown input and formatted sent messages. */
    markdown: boolean
    /** The drifting glow and typing lights in Clean and Digitization. */
    living: boolean
    attachments: AttachmentPolicy
  }
  updates: {
    /** Which releases ompi offers to install. */
    channel: UpdateChannel
  }
}

/** The range the sidebar's project count is kept in. */
export const SIDEBAR_PROJECTS = { min: 3, max: 50 } as const

export const DEFAULT_SETTINGS: Settings = {
  appearance: { layout: 'digitization', mode: 'system', day: 'light', night: 'deeper-dark', accent: 'palette' },
  transcript: { tools: 'preview', thinking: 'folded', work: true, working: 'segments', rail: false },
  notifications: { needsInput: true, finished: false, inApp: true, system: true },
  artifacts: { make: true },
  browser: { live: true },
  sidebar: { projects: 12, deleteEmpty: true },
  composer: { markdown: true, living: true, attachments: { limit: 0, include: 'auto', overflow: 'ask' } },
  updates: { channel: 'auto' },
}

const field = <T extends z.ZodTypeAny>(schema: T, fallback: z.infer<T>) => schema.catch(fallback)
const d = DEFAULT_SETTINGS

/** Appearance as it was before W31, `{ preset, theme, accent }`, as the palettes that look the
 *  same: each preset's colours became built-in palettes (utils/palettes.ts), and the accent stays
 *  as the override it was. */
function fromPresets(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || 'layout' in raw || !('preset' in raw || 'theme' in raw)) return raw
  const { preset, theme, accent } = raw as Record<string, unknown>
  return {
    layout: preset,
    mode: ({ system: 'system', light: 'day', dark: 'night' } as Record<string, DayNight>)[String(theme)],
    day: preset === 'technical' ? 'technical-light' : 'light',
    night: preset === 'technical' ? 'technical-dark' : preset === 'minimal' ? 'dark' : 'deeper-dark',
    accent,
  }
}
const Schema = z.object({
  appearance: z.preprocess(fromPresets, z.object({
    layout: z.preprocess(v => v === 'default' ? 'clean' : v, field(z.enum(LAYOUTS.map(p => p.value)), d.appearance.layout)),
    mode: field(z.enum(MODES.map(t => t.value) as [DayNight, ...DayNight[]]), d.appearance.mode),
    day: field(z.string().min(1), d.appearance.day),
    night: field(z.string().min(1), d.appearance.night),
    accent: field(z.enum(ACCENTS), d.appearance.accent),
  })).catch(d.appearance),
  transcript: z.object({
    tools: field(z.enum(TOOL_FOLDS.map(f => f.value) as [ToolFold, ...ToolFold[]]), d.transcript.tools),
    thinking: field(z.enum(FOLDS.map(f => f.value) as [Fold, ...Fold[]]), d.transcript.thinking),
    work: field(z.boolean(), d.transcript.work),
    working: field(z.enum(WORKING.map(w => w.value) as [Working, ...Working[]]), d.transcript.working),
    rail: field(z.boolean(), d.transcript.rail),
  }).catch(d.transcript),
  notifications: z.object({
    needsInput: field(z.boolean(), d.notifications.needsInput),
    finished: field(z.boolean(), d.notifications.finished),
    inApp: field(z.boolean(), d.notifications.inApp),
    system: field(z.boolean(), d.notifications.system),
  }).catch(d.notifications),
  artifacts: z.object({
    make: field(z.boolean(), d.artifacts.make),
  }).catch(d.artifacts),
  browser: z.object({
    live: field(z.boolean(), d.browser.live),
  }).catch(d.browser),
  sidebar: z.object({
    projects: field(z.number().int().min(SIDEBAR_PROJECTS.min).max(SIDEBAR_PROJECTS.max), d.sidebar.projects),
    deleteEmpty: field(z.boolean(), d.sidebar.deleteEmpty),
  }).catch(d.sidebar),
  composer: z.object({
    markdown: field(z.boolean(), d.composer.markdown),
    living: field(z.boolean(), d.composer.living),
    attachments: z.object({
      limit: field(z.literal(LIMITS), d.composer.attachments.limit),
      include: field(z.enum(ATTACHMENT_INCLUDE.map(c => c.value)), d.composer.attachments.include),
      overflow: field(z.enum(ATTACHMENT_OVERFLOW.map(c => c.value)), d.composer.attachments.overflow),
    }).catch(d.composer.attachments),
  }).catch(d.composer),
  updates: z.object({
    channel: field(z.enum(UPDATE_CHANNELS.map(c => c.value) as [UpdateChannel, ...UpdateChannel[]]), d.updates.channel),
  }).catch(d.updates),
})

/** Read stored settings. Unknown values fall back one field at a time, so one bad value (say, a
 *  preset a later version removed) doesn't reset everything else. */
export function parseSettings(raw: unknown): Settings {
  const obj = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  return Schema.parse({ appearance: obj.appearance ?? {}, transcript: obj.transcript ?? {}, notifications: obj.notifications ?? {}, artifacts: obj.artifacts ?? {}, browser: obj.browser ?? {}, sidebar: obj.sidebar ?? {}, composer: obj.composer ?? {}, updates: obj.updates ?? {} }) as Settings
}
