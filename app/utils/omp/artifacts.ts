// Ompi Artifacts (plans/ARTIFACTS.md): single files omp writes into its session's
// `local://artifacts/` folder with `write` and `edit`. Which files are artifacts, their kind and
// title, and which tool calls made or changed one. Versions come from Rust (`artifact_history`).
import type { AgentStep } from './agents'
import type { ToolView } from './transcript'

export type ArtifactKind = 'page' | 'document' | 'image' | 'table' | 'code'

const IMAGES: Record<string, true> = { svg: true, png: true, jpg: true, jpeg: true, webp: true, gif: true }

/** What an artifact shows as, by its extension. */
export function kindOf(name: string): ArtifactKind {
  const ext = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''
  if (ext === 'html' || ext === 'htm') return 'page'
  if (ext === 'md') return 'document'
  if (IMAGES[ext]) return 'image'
  if (ext === 'csv' || ext === 'tsv') return 'table'
  return 'code'
}

export const KIND_LABEL: Record<ArtifactKind, string> = { page: 'Page', document: 'Document', image: 'Image', table: 'Table', code: 'Code' }

/** A file name made readable: `theme-token-map.html` → "Theme token map", `REST_vs_GraphQL.md`
 *  → "REST vs GraphQL", `pomodoroTimer.html` → "Pomodoro timer". A word with two capitals or more
 *  stays as written; a camelCase name splits. */
export function titleOf(name: string): string {
  const words = name.replace(/\.[^.]+$/, '').split(/[-_\s]+/).flatMap(w => (/^[a-z][a-z0-9]*[A-Z]/.test(w) ? w.split(/(?=[A-Z])/) : [w])).filter(Boolean)
  const title = words.map(w => (/[A-Z].*[A-Z]/.test(w) ? w : w.toLowerCase())).join(' ')
  return title.charAt(0).toUpperCase() + title.slice(1) || name
}

const plainName = (name: string): string | undefined => (name && !/[/\\]/.test(name) && !name.startsWith('.') ? name : undefined)

/** The artifact a `local://` URL names: a plain file directly in `local://artifacts/`. */
export function artifactOfUrl(url: string): string | undefined {
  return url.startsWith('local://artifacts/') ? plainName(url.slice('local://artifacts/'.length)) : undefined
}

/** The artifact a file in the session folder listing (`local/artifacts/x.html`) is. */
export function artifactOfListing(name: string): string | undefined {
  return name.startsWith('local/artifacts/') ? plainName(name.slice('local/artifacts/'.length)) : undefined
}

/** The files a hashline `edit`'s input targets, one per `[path#TAG]` header line. */
export function editTargets(input: string): string[] {
  return [...input.matchAll(/^\[(.+)#[^#\]]+\]$/gm)].map(m => m[1]!)
}

/** Artifacts a `write` or `edit` call targets, from its arguments alone (while it runs too).
 *  A `write` names its path; a hashline `edit` only its input's headers. */
export function artifactTargets(call: Pick<ToolView, 'name' | 'args'>): string[] {
  const { path, input } = call.args
  const urls = call.name === 'write' ? [path] : call.name === 'edit' ? [...(typeof input === 'string' ? editTargets(input) : []), path] : []
  return [...new Set(urls.flatMap(u => (typeof u === 'string' ? artifactOfUrl(u) ?? [] : [])))]
}

/** Artifacts a call made or changed: only once it succeeded. A reply claiming a change counts
 *  for nothing; small models claim writes they never made. */
export function changedArtifacts(call: ToolView): string[] {
  return call.status === 'done' && !call.result?.isError ? artifactTargets(call) : []
}

/** The artifact a subagent's step changed: at ompi's subscription level a step carries only the
 *  tool and its path. */
export function artifactOfStep(step: AgentStep): string | undefined {
  return (step.tool === 'write' || step.tool === 'edit') && !step.error ? artifactOfUrl(step.target) : undefined
}
