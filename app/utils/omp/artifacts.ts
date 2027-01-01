// Ompi Artifacts (plans/ARTIFACTS.md): single files omp writes into its session's
// `local://artifacts/` folder with `write` and `edit`. Which files are artifacts, their kind and
// title, and which tool calls made or changed one. Versions come from Rust (`artifact_history`).
import type { AgentStep } from './agents'
import type { Item, ToolView } from './transcript'
import type { ArtifactMove } from './host'
import { baseName, join } from '../paths'

export type ArtifactKind = 'page' | 'document' | 'image' | 'table' | 'code'

const IMAGES: Record<string, true> = { svg: true, png: true, jpg: true, jpeg: true, webp: true, gif: true }

/** What an artifact shows as, by its extension. */
export function kindOf(name: string): ArtifactKind {
  const ext = /\.([^./]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''
  if (ext === 'html' || ext === 'htm') return 'page'
  if (ext === 'md') return 'document'
  if (IMAGES[ext]) return 'image'
  if (ext === 'csv' || ext === 'tsv') return 'table'
  return 'code'
}

export const KIND_LABEL: Record<ArtifactKind, string> = { page: 'Page', document: 'Document', image: 'Image', table: 'Table', code: 'Code' }
export const KIND_ICON: Record<ArtifactKind, string> = { page: 'i-lucide-app-window', document: 'i-lucide-file-text', image: 'i-lucide-image', table: 'i-lucide-table', code: 'i-lucide-file-code' }

/** Where an artifact is on disk: the session's folder is its file without `.jsonl` (omp's
 *  layout), its artifacts in `local/artifacts`, joined with the separator the file uses. */
export const artifactPath = (sessionFile: string, name: string): string => ['local', 'artifacts', ...name.split('/')].reduce(join, sessionFile.replace(/\.jsonl$/, ''))

/** A file name made readable: `theme-token-map.html` → "Theme token map", `REST_vs_GraphQL.md`
 *  → "REST vs GraphQL", `pomodoroTimer.html` → "Pomodoro timer". A word with two capitals or more
 *  stays as written; a camelCase name splits. */
export function titleOf(name: string): string {
  name = baseName(name)
  const words = name.replace(/\.[^.]+$/, '').split(/[-_\s]+/).flatMap(w => (/^[a-z][a-z0-9]*[A-Z]/.test(w) ? w.split(/(?=[A-Z])/) : [w])).filter(Boolean)
  const title = words.map(w => (/[A-Z].*[A-Z]/.test(w) ? w : w.toLowerCase())).join(' ')
  return title.charAt(0).toUpperCase() + title.slice(1) || name
}

/** Shiki's name for a file's language, where the extension isn't it already. */
const LANGS: Record<string, string> = { htm: 'html', md: 'markdown', yml: 'yaml', sh: 'bash', zsh: 'bash', mjs: 'js', cjs: 'js', mts: 'ts', cts: 'ts' }

export function languageOf(name: string): string {
  const ext = /\.([^./]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''
  return LANGS[ext] ?? ext
}

/** `text` as a Markdown code block in its file's language, fenced with more backticks than any
 *  run inside it, so the block can never close early. */
export function sourceBlock(name: string, text: string): string {
  let longest = 0
  for (const m of text.matchAll(/`+/g)) longest = Math.max(longest, m[0].length)
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}${languageOf(name)}\n${text}${text.endsWith('\n') ? '' : '\n'}${fence}`
}

/** Lines the user added (in `mine`, not in `before`) that omp's next version (`theirs`) left out
 *  (plans/W14-artifacts.md §3.1). Lines are compared trimmed; blank ones don't count. */
// ponytail: a line the user added that omp then moved and reworded counts as dropped; a diff
// that follows moves would tell, if this warns too often.
export function droppedLines(before: string, mine: string, theirs: string): string[] {
  const lines = (s: string) => new Set(s.split('\n').map(l => l.trim()).filter(Boolean))
  const had = lines(before)
  const kept = lines(theirs)
  return [...lines(mine)].filter(l => !had.has(l) && !kept.has(l))
}

/** What a page's script in front reports (Rust `pages.rs`, `PRELUDE`). */
export type PageMessage
  = | { kind: 'error', text: string }
    | { kind: 'scroll', x: number, y: number }
    /** What the page wrote to its console. */
    | { kind: 'log', level: 'error' | 'warn' | 'log', text: string }
    | { kind: 'blocked', url: string, directive: string }
    | { kind: 'link', url: string }
    /** The element the user pointed at (Point at…); none when they pressed Escape in the page. */
    | { kind: 'picked', element?: PickedElement }

export interface PickedElement {
  /** Where it is, as a selector: `main > button#buy`. */
  path: string
  text: string
  /** Its HTML, ending in `…` when cut short. */
  html: string
}

const short = (v: unknown): string | undefined => (typeof v === 'string' ? v.slice(0, 2000) : undefined)

/** A message from a page frame, checked: anything not in the script in front's shape is
 *  dropped. The page can post whatever it likes, so every string stays untrusted text. */
export function pageMessage(data: unknown): PageMessage | undefined {
  if (!data || typeof data !== 'object') return
  const d = data as Record<string, unknown>
  if (d.ompi !== 'artifact') return
  if (d.kind === 'scroll' && typeof d.x === 'number' && typeof d.y === 'number' && Number.isFinite(d.x) && Number.isFinite(d.y))
    return { kind: 'scroll', x: d.x, y: d.y }
  const text = short(d.text)
  const url = short(d.url)
  if (d.kind === 'error' && text !== undefined) return { kind: 'error', text }
  if (d.kind === 'blocked' && url !== undefined) return { kind: 'blocked', url, directive: short(d.directive) ?? '' }
  if (d.kind === 'link' && url !== undefined && /^https?:\/\//i.test(url)) return { kind: 'link', url }
  if (d.kind === 'log' && text !== undefined) return { kind: 'log', level: d.level === 'error' || d.level === 'warn' ? d.level : 'log', text }
  if (d.kind === 'picked') {
    // The path goes in the message in backticks, on one line: nothing in it may end them.
    const path = short(d.path)?.replace(/[`\s]+/g, ' ').trim().slice(0, 300)
    const html = short(d.html)
    return { kind: 'picked', element: path && html ? { path, text: text?.trim().slice(0, 300) ?? '', html } : undefined }
  }
}

/** The host a load the page's CSP blocked was for, if the user could allow it: https only. */
export function blockedHost(url: string): string | undefined {
  // `blockedURI` can be a keyword (`inline`, `eval`) rather than a URL.
  if (!URL.canParse(url)) return
  const u = new URL(url)
  return u.protocol === 'https:' ? u.host.toLowerCase() : undefined
}

/** What pointing at an element puts in the composer, for the user to finish (plans/W14-artifacts.md
 *  §3.5): where it is and its HTML, in a fence no run of backticks in it can close, then room to
 *  say what to change. Its text is added when the HTML was cut short. */
export function pointPrompt(url: string, el: PickedElement): string {
  const text = el.html.endsWith('…') && el.text ? `Its text: ${JSON.stringify(el.text)}\n\n` : ''
  return `In ${url}, this element, \`${el.path}\`:\n\n${sourceBlock('element.html', el.html)}\n\n${text}`
}

/** Code reads best unwrapped; prose and data wrap. The source editor starts so, by the file's name. */
const UNWRAPPED: Record<string, true> = { js: true, mjs: true, jsx: true, ts: true, tsx: true, css: true, json: true }
export const wrapsByDefault = (name: string): boolean => !UNWRAPPED[name.split('.').pop()?.toLowerCase() ?? '']

/** Same component rules in Rust, the bridge and the page. Only native results use backslashes. */
export function artifactName(name: string): string | undefined {
  if (name.split('/').every(p => p && !p.startsWith('.') && !/[\\:\p{Cc}]/u.test(p))) return name
}

export function relocated(name: string, from: string, to: string): string {
  return name === from || name.startsWith(`${from}/`) ? to + name.slice(from.length) : name
}

/** Tool rows use the saved assistant entry id. Inline references use the message's time. */
export function artifactAt(name: string, moves: readonly ArtifactMove[], entry: string | number): string {
  for (const m of moves) {
    if (typeof entry === 'number' ? entry <= m.at : m.calls.includes(entry)) name = relocated(name, m.from, m.to)
  }
  return name
}

/** Page permissions follow the file, never a new file that reuses its old URL. */
export function permissionKey(file: string, name: string, moves: readonly ArtifactMove[]): string {
  for (let i = moves.length - 1; i >= 0; i--) {
    const { from, to } = moves[i]!
    if (name === from || name.startsWith(`${from}/`)) return JSON.stringify([file, name, i])
    name = relocated(name, to, from)
  }
  return `${file}#${name}`
}

/** An artifact URL names the exact file, relative to this conversation. */
export function artifactOfUrl(url: string): string | undefined {
  return url.startsWith('local://artifacts/') ? artifactName(url.slice('local://artifacts/'.length)) : undefined
}

/** The artifact a file in the session folder listing (`local/artifacts/x.html`) is. */
export function artifactOfListing(name: string): string | undefined {
  return name.startsWith('local/artifacts/') ? artifactName(name.slice('local/artifacts/'.length)) : undefined
}

/** Current edit headers and the hashline format in older sessions. */
export function editTargets(input: string): string[] {
  return [...input.matchAll(/^(?:@@:open (.+)|\[(.+)#[^#\]]+\])$/gm)].map(m => (m[1] ?? m[2])!)
}

/** Artifacts a `write` or `edit` call targets, from its arguments alone (while it runs too).
 *  A `write` names its path; a hashline `edit` only its input's headers. */
export function artifactTargets(call: Pick<ToolView, 'name' | 'args' | 'artifacts'>): string[] {
  if (call.artifacts) return call.artifacts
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

/** The call that first made each artifact on the conversation's path: its card says "Created",
 *  later ones "Updated". */
export function firstCalls(items: readonly Item[]): Map<string, string> {
  const first = new Map<string, string>()
  for (const i of items) {
    if (i.kind !== 'assistant') continue
    for (const p of i.parts) {
      if (p.kind !== 'tool') continue
      for (const name of changedArtifacts(p.call)) if (!first.has(name)) first.set(name, p.call.id)
    }
  }
  return first
}

export interface ReplyArtifact {
  name: string
  /** How many of the reply's calls changed it. */
  changes: number
  /** The first of them: the artifact is new if no earlier call made it (`firstCalls`). */
  first: string
}

/** The artifacts a reply made or changed, in the order it first touched them: one tile each at
 *  its end (plans/W19-artifact-fold.md §3.2). */
export function replyArtifacts(steps: readonly Item[]): ReplyArtifact[] {
  const out = new Map<string, ReplyArtifact>()
  for (const s of steps) {
    if (s.kind !== 'assistant') continue
    for (const p of s.parts) {
      if (p.kind !== 'tool') continue
      for (const name of changedArtifacts(p.call)) {
        const t = out.get(name)
        if (t) t.changes++
        else out.set(name, { name, changes: 1, first: p.call.id })
      }
    }
  }
  return [...out.values()]
}
