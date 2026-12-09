// omp's plugins as `omp plugin … --json` gives them (plans/W21-plugins.md §2), and what
// Settings › Plugins reads off them.

/** One setting a plugin declares (`package.json` `omp.settings`). */
export interface PluginSetting {
  type: 'string' | 'number' | 'boolean' | 'enum'
  description?: string
  default?: unknown
  min?: number
  max?: number
  step?: number
  values?: string[]
  /** Never shown again once stored. */
  secret?: boolean
  /** The environment variable read when nothing is stored. */
  env?: string
}

/** Code a plugin or one of its features adds to omp's process, beside its files. */
interface CodeParts { extensions?: string[], tools?: string, hooks?: string, commands?: string[] }

export interface PluginFeature extends CodeParts {
  description?: string
  default?: boolean
}

export interface PluginManifest extends CodeParts {
  skills?: string[]
  features?: Record<string, PluginFeature>
  settings?: Record<string, PluginSetting>
}

export interface NpmPlugin {
  name: string
  version: string
  path: string
  manifest: PluginManifest
  /** `null`: the features marked `default`. */
  enabledFeatures: string[] | null
  enabled: boolean
  /** From its `package.json`; the host adds it. */
  description?: string
}

export interface MarketplacePlugin {
  /** `name@marketplace`. */
  id: string
  scope: 'user' | 'project'
  entries: { version?: string, enabled?: boolean }[]
  shadowedBy?: string
}

export interface PluginList { npm: NpmPlugin[], marketplace: MarketplacePlugin[] }
export interface PluginFeatures { plugin: string, enabledFeatures: string[] | null, availableFeatures: string[] }
/** Settings as stored, without secrets: `secretsSet` names the secrets that are stored. */
export interface PluginSettings { settings: Record<string, unknown>, schema: Record<string, PluginSetting>, secretsSet: string[] }
export interface DoctorCheck { name: string, status: 'ok' | 'warning' | 'error', message: string }

const PARTS: [keyof PluginManifest, string][] = [
  ['skills', 'skills'],
  ['commands', 'commands'],
  ['extensions', 'extensions'],
  ['tools', 'tools'],
  ['hooks', 'hooks'],
]
const declared = (v: unknown) => (Array.isArray(v) ? v.length > 0 : !!v)

/** What a plugin adds, as words for its row: "skills", "extensions"… */
export function pluginParts(m: PluginManifest): string[] {
  return PARTS.filter(([k]) => declared(m[k]) || Object.values(m.features ?? {}).some(f => declared((f as Record<string, unknown>)[k]))).map(([, w]) => w)
}

const hasCode = (p: CodeParts) => declared(p.extensions) || declared(p.tools) || declared(p.hooks)

/** Whether a plugin runs code in omp's process, which an open session keeps until it restarts
 *  (§3.3): its extensions, tools and hooks, its features' included. */
export function runsCode(m: PluginManifest): boolean {
  return hasCode(m) || Object.values(m.features ?? {}).some(hasCode)
}

/** The features on: those chosen, or while none are, the ones marked `default`. */
export function featuresOn(m: PluginManifest, chosen: string[] | null): string[] {
  return chosen ?? Object.entries(m.features ?? {}).filter(([, f]) => f.default).map(([k]) => k)
}

/** A package name split for showing: its scope (`@dietrichgebert/`), dimmed, and the rest. */
export function splitName(name: string): { scope: string, rest: string } {
  const m = /^(@[^/]+\/)(.+)$/.exec(name)
  return m ? { scope: m[1]!, rest: m[2]! } : { scope: '', rest: name }
}

/** A setting's value as omp's `config set` takes it: one argument. */
export const settingArg = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v))
