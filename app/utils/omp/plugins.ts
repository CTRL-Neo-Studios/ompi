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
  /** The views it declares for ompi (`ompi.views`, plans/W24-creator-mode.md §3.4); the host adds them. */
  views?: PluginView[]
  /** Made in Creator Mode: its folder in ompi's made-plugins folder; the host adds it. */
  madeIn?: string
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

/** A page a plugin brings into a session's sidebar (plans/W24-creator-mode.md §3.4). */
export interface PluginView {
  id: string
  title: string
  icon: string | null
  file: string
}

/** What a view's `window.ompi` is given of ompi's theme: CSS variables, and light or dark. */
export interface ViewTheme {
  vars: Record<string, string>
  scheme: 'light' | 'dark'
}

/** A plugin omp made in Creator Mode, as its offer card shows it (§3.3). */
export interface MadePlugin {
  name: string
  version: string
  description: string | null
  path: string
  extensions: string[]
  skills: string[]
  views: PluginView[]
  files: string[]
  moreFiles: number
}

/** The bridge's offer question (`offer_plugin` in src-tauri/resources/ompi-bridge.ts): its title
 *  carries the plugin's folder; ompi draws its own card for it. */
export const OFFER_PREFIX = 'ompi-offer:'
export const OFFER_ON = 'Turn it on'
export const OFFER_NOT_NOW = 'Not now'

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

// ── Finding and installing (plans/W22-marketplace.md) ──────────────────────────────────────────

/** A package of pi's catalog, as npm's search gives it. */
export interface CatalogPackage {
  name: string
  version?: string
  description?: string
  date?: string
  publisher?: string
  /** A month's downloads. */
  downloads?: number
  npm?: string
  repository?: string
  homepage?: string
}
/** An npm package as the install dialog shows it. */
export interface PackageInfo {
  name: string
  version: string
  description?: string
  publisher?: string
  repository?: string
  /** Its manifest's parts: "skills", "extensions"… */
  parts: string[]
  /** Built on pi's terminal interface, which omp no longer provides: it won't install (W22 §6). */
  usesPiTui: boolean
  size?: number
}
export interface MarketplaceEntry {
  name: string
  displayName?: string
  description?: string
  version?: string
  category?: string
  author?: string
  homepage?: string
  /** `here`: inside the marketplace; else the repository it is fetched from. */
  from: string | null
  /** What it adds, known only for one kept inside the marketplace. */
  parts: string[] | null
  /** It has Claude Code's `hooks/hooks.json`, which omp doesn't run. */
  claudeHooks: boolean | null
}
export interface Marketplace {
  name: string
  sourceType: string
  sourceUri: string
  updatedAt?: string
  description?: string
  owner?: string
  plugins: MarketplaceEntry[]
}
export interface PluginUpdate { id: string, from: string, to: string }

/** Anthropic's marketplace, the one omp's docs name. */
export const OFFICIAL_MARKETPLACE = 'anthropics/claude-plugins-official'

/** A count as a row says it: 2.4M, 880K, 12. */
export const compact = (n: number): string => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
