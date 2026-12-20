// What the user opened in a session's sidebar tabs (plans/W20-sidebar-tabs.md §3.2): artifacts by
// name, and pull requests (plans/W47-pull-requests.md, W47.D4) by a key with a `/`, which an
// artifact's name can't have. In the order they were opened. Each remembers when it was last
// shown, so the cap closes the one shown longest ago.

import type { EditorPosition } from './codemirror'

/** A parked session keeps coordinates, never editors or document contents. */
export interface ArtifactPlace {
  source?: boolean
  version?: number
  editor?: EditorPosition
  page?: { x: number, y: number }
  grid?: {
    x: number
    y: number
    anchor: { r: number, c: number }
    focus: { r: number, c: number }
    header: boolean
    filters: Record<number, string>
    sort?: { col: number, dir: 1 | -1 }
  }
}

export const parkedArtifacts = new WeakMap<object, { files: OpenArtifact[], shown?: string }>()

/** Tabs the user opened, at once (W20.D4, W47.D4). */
export const MAX_OPEN = 8

export interface OpenArtifact {
  name: string
  path: string
  /** When it was last shown or opened, as a count that only grows. */
  shownAt: number
  place?: ArtifactPlace
}

/** The tabs with `a` open, as shown at `at`: added at the end, or its time renewed. Past the cap
 *  the tab shown longest ago closes, though never `keep`, the one shown while `a` opens behind it. */
export function openArtifact(list: OpenArtifact[], a: { name: string, path: string }, at: number, keep?: string, pending?: Pick<ReadonlySet<string>, 'has'>): OpenArtifact[] {
  const i = list.findIndex(t => t.name === a.name)
  if (i >= 0) return list.map((t, j) => (j === i ? { ...t, shownAt: at } : t))
  let oldest: OpenArtifact | undefined
  if (list.length >= MAX_OPEN) {
    for (const t of list) {
      if (t.name !== keep && !pending?.has(t.name) && (!oldest || t.shownAt < oldest.shownAt)) oldest = t
    }
    if (!oldest) return list
  }
  const next = oldest ? list.filter(t => t !== oldest) : list.slice()
  next.push({ ...a, shownAt: at, place: {} })
  return next
}

/** The tab to show once `name` closes: the one after it, else the one before; none is the view. */
export function shownAfterClose(list: OpenArtifact[], name: string): string | undefined {
  const i = list.findIndex(t => t.name === name)
  return i < 0 ? undefined : (list[i + 1] ?? list[i - 1])?.name
}

/** The tab `by` steps from `shown` round the strip: the view (none) first, then `keys`. */
export function stepTab(keys: string[], shown: string | undefined, by: number): string | undefined {
  const all = [undefined, ...keys]
  const i = Math.max(0, all.indexOf(shown))
  return all[(((i + by) % all.length) + all.length) % all.length]
}
