// App settings that belong to ompi, not omp: appearance, the transcript, notifications and
// artifacts. Stored in `settings.json`; anything missing or unreadable falls back to the
// defaults field by field.
import { z } from 'zod'

/** What is drawn (W31): decoration, glass, mono labels, the dot field. A layout owns no colour;
 *  `<html data-preset>` carries it for the stylesheet. */
export const LAYOUTS = [
  { value: 'minimal', label: 'Minimal', description: 'The bare layout, no decoration' },
  { value: 'default', label: 'Default', description: 'Clean, with small graphics where they show status' },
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
/** The tool call setting's choices: the folds, and hidden, where only what the model writes
 *  shows once a run of work is done (omp's `display.toolActivity: hidden`, plans/W44 §3.11). */
export const TOOL_FOLDS = [...FOLDS, { value: 'hidden', label: 'Hidden', description: 'Only what omp writes; its work shows while it runs' }] as const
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
    /** Format bold, italic, strikethrough, code and lists as they are typed, and show sent
     *  messages as Markdown (QoL1 §3.5). */
    markdown: boolean
    /** The field's patch in the composer follows the caret, keys and runs, and breathes at rest
     *  (plans/W59-living-composer.md). Default layout. */
    living: boolean
    /** It also leans towards the pointer nearby (W59.D8). */
    pointerPlay: boolean
  }
  updates: {
    /** Which releases ompi offers to install. */
    channel: UpdateChannel
  }
}

/** The range the sidebar's project count is kept in. */
export const SIDEBAR_PROJECTS = { min: 3, max: 50 } as const

export const DEFAULT_SETTINGS: Settings = {
  appearance: { layout: 'default', mode: 'system', day: 'light', night: 'deeper-dark', accent: 'palette' },
  transcript: { tools: 'preview', thinking: 'folded', work: true, working: 'segments', rail: false },
  notifications: { needsInput: true, finished: false, inApp: true, system: true },
  artifacts: { make: true },
  browser: { live: true },
  sidebar: { projects: 12, deleteEmpty: true },
  composer: { markdown: false, living: true, pointerPlay: false },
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
  const layout = LAYOUTS.some(l => l.value === preset) ? preset as Layout : d.appearance.layout
  return {
    layout,
    mode: ({ system: 'system', light: 'day', dark: 'night' } as Record<string, DayNight>)[String(theme)],
    day: layout === 'technical' ? 'technical-light' : 'light',
    night: { minimal: 'dark', default: 'deeper-dark', technical: 'technical-dark' }[layout],
    accent,
  }
}
const Schema = z.object({
  appearance: z.preprocess(fromPresets, z.object({
    layout: field(z.enum(LAYOUTS.map(p => p.value) as [Layout, ...Layout[]]), d.appearance.layout),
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
    pointerPlay: field(z.boolean(), d.composer.pointerPlay),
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
