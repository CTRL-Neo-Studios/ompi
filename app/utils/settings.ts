// App settings that belong to ompi, not omp: appearance, the transcript, notifications and
// artifacts. Stored in `settings.json`; anything missing or unreadable falls back to the
// defaults field by field.
import { z } from 'zod'

export const PRESETS = [
  { value: 'minimal', label: 'Minimal', description: 'The bare layout, no decoration', parked: false },
  { value: 'default', label: 'Default', description: 'Clean, with small graphics where they show status', parked: false },
  { value: 'technical', label: 'Technical', description: 'One dark canvas, mono labels and a dot field behind it', parked: false },
] as const
export type Preset = typeof PRESETS[number]['value']

export const THEMES = [
  { value: 'system', label: 'System', icon: 'i-lucide-monitor' },
  { value: 'light', label: 'Light', icon: 'i-lucide-sun' },
  { value: 'dark', label: 'Dark', icon: 'i-lucide-moon' },
] as const
export type Theme = typeof THEMES[number]['value']

/** `mono` is black on light and white on dark; the rest are Tailwind palettes. */
export const ACCENTS = ['mono', 'blue', 'indigo', 'violet', 'pink', 'rose', 'orange', 'amber', 'lime', 'emerald', 'teal', 'cyan'] as const
export type Accent = typeof ACCENTS[number]

/** How much of a tool call's diff or output, or of a model's thinking, shows before you open it. */
export const FOLDS = [
  { value: 'folded', label: 'Folded', description: 'Just the line that says what it was' },
  { value: 'preview', label: 'Preview', description: 'The first few lines, the rest a click away' },
  { value: 'expanded', label: 'Expanded', description: 'All of it' },
] as const
export type Fold = typeof FOLDS[number]['value']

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
  appearance: { preset: Preset, theme: Theme, accent: Accent }
  transcript: {
    /** Diffs and output under tool calls. In Preview, output stays folded unless the call failed. */
    tools: Fold
    /** The model's thinking. */
    thinking: Fold
    /** Runs of thinking and tool calls fold under one head (plans/W18-fold.md). */
    work: boolean
  }
  notifications: {
    /** A session that isn't in front asks a question or wants an approval. */
    needsInput: boolean
    /** A session that isn't in front finishes its turn. */
    finished: boolean
  }
  artifacts: {
    /** omp is told to make artifacts (plans/ARTIFACTS.md §3.2). */
    make: boolean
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
  }
  updates: {
    /** Which releases ompi offers to install. */
    channel: UpdateChannel
  }
}

/** The range the sidebar's project count is kept in. */
export const SIDEBAR_PROJECTS = { min: 3, max: 50 } as const

export const DEFAULT_SETTINGS: Settings = {
  appearance: { preset: 'default', theme: 'system', accent: 'orange' },
  transcript: { tools: 'preview', thinking: 'folded', work: true },
  notifications: { needsInput: true, finished: false },
  artifacts: { make: true },
  sidebar: { projects: 12, deleteEmpty: true },
  composer: { markdown: false },
  updates: { channel: 'auto' },
}

const field = <T extends z.ZodTypeAny>(schema: T, fallback: z.infer<T>) => schema.catch(fallback)
const d = DEFAULT_SETTINGS
const Schema = z.object({
  appearance: z.object({
    preset: field(z.enum(PRESETS.map(p => p.value) as [Preset, ...Preset[]]), d.appearance.preset),
    theme: field(z.enum(THEMES.map(t => t.value) as [Theme, ...Theme[]]), d.appearance.theme),
    accent: field(z.enum(ACCENTS), d.appearance.accent),
  }).catch(d.appearance),
  transcript: z.object({
    tools: field(z.enum(FOLDS.map(f => f.value) as [Fold, ...Fold[]]), d.transcript.tools),
    thinking: field(z.enum(FOLDS.map(f => f.value) as [Fold, ...Fold[]]), d.transcript.thinking),
    work: field(z.boolean(), d.transcript.work),
  }).catch(d.transcript),
  notifications: z.object({
    needsInput: field(z.boolean(), d.notifications.needsInput),
    finished: field(z.boolean(), d.notifications.finished),
  }).catch(d.notifications),
  artifacts: z.object({
    make: field(z.boolean(), d.artifacts.make),
  }).catch(d.artifacts),
  sidebar: z.object({
    projects: field(z.number().int().min(SIDEBAR_PROJECTS.min).max(SIDEBAR_PROJECTS.max), d.sidebar.projects),
    deleteEmpty: field(z.boolean(), d.sidebar.deleteEmpty),
  }).catch(d.sidebar),
  composer: z.object({
    markdown: field(z.boolean(), d.composer.markdown),
  }).catch(d.composer),
  updates: z.object({
    channel: field(z.enum(UPDATE_CHANNELS.map(c => c.value) as [UpdateChannel, ...UpdateChannel[]]), d.updates.channel),
  }).catch(d.updates),
})

/** Read stored settings. Unknown values fall back one field at a time, so one bad value (say, a
 *  preset a later version removed) doesn't reset everything else. */
export function parseSettings(raw: unknown): Settings {
  const obj = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  return Schema.parse({ appearance: obj.appearance ?? {}, transcript: obj.transcript ?? {}, notifications: obj.notifications ?? {}, artifacts: obj.artifacts ?? {}, sidebar: obj.sidebar ?? {}, composer: obj.composer ?? {}, updates: obj.updates ?? {} }) as Settings
}
