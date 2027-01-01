import { artifactOfListing, kindOf, titleOf } from './artifacts'
import type { ArtifactKind } from './artifacts'
import type { Artifact, ArtifactHistory } from './host'
import { inside } from '../paths'

export type Organize = (action: 'create' | 'move' | 'remove', name: string, destination?: string) => Promise<void>
export interface ArtifactAction { action: 'create' | 'move' | 'rename' | 'remove', name: string }
export interface ArtifactCatalog {
  folders: string[]
  tiles: { a: Artifact, name: string, title: string, type: ArtifactKind, changed: number, versions: number, search: string }[]
}

export const below = (folder: string, name: string) => folder ? `${folder}/${name}` : name
const alphabetical = (a: string, b: string) => a.localeCompare(b)

/** A folder cannot be its own destination or an ancestor of it. */
export function moveFolders(folders: string[], source: string) {
  const choices = folders.filter(path => inside(source, path) === undefined).sort(alphabetical)
  choices.unshift('')
  return choices.map(path => ({ path, label: path ? `Artifacts/${path}` : 'Artifacts' }))
}

/** A file alone isn't evidence that omp wrote it successfully. Match the whole relative name. */
export function artifactCatalog({ folders, files, history }: { folders: string[], files: Artifact[], history: ArtifactHistory[] }): ArtifactCatalog {
  const byName = new Map<string, Artifact>()
  for (const a of files) {
    const name = artifactOfListing(a.name)
    if (name) byName.set(name, a)
  }
  const tiles = history.flatMap(({ name, versions }) => {
    const a = byName.get(name)
    if (!a) return []
    const title = titleOf(name)
    const type = kindOf(name)
    const changed = versions.at(-1)?.at ?? a.modified
    return [{ a, name, title, type, changed, versions: versions.length, search: `${name} ${title} ${type}`.toLowerCase() }]
  })
  return { folders: folders.sort(alphabetical), tiles: tiles.sort((a, b) => b.changed - a.changed) }
}

/** One page budget across both sections, even for a folder-only search. */
export function catalogPage(catalog: ArtifactCatalog, term: string, limit: number) {
  const folders = term ? catalog.folders.filter(name => `${name.toLowerCase()} folder`.includes(term)) : catalog.folders
  const tiles = term ? catalog.tiles.filter(tile => tile.search.includes(term)) : catalog.tiles
  const room = Math.max(0, limit - folders.length)
  return {
    folders: folders.length > limit ? folders.slice(0, limit) : folders,
    tiles: tiles.length > room ? tiles.slice(0, room) : tiles,
    left: Math.max(0, folders.length + tiles.length - limit),
  }
}
