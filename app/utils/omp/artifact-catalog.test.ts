import { expect, test } from 'bun:test'
import { artifactCatalog, below, catalogPage, moveFolders } from './artifact-catalog'
import type { ArtifactHistory } from './host'

const file = (name: string) => ({ name: `local/artifacts/${name}`, path: `/s/local/artifacts/${name}`, size: 5, modified: 1 })
const history = (name: string, at: number): ArtifactHistory => ({ name, versions: [{ at, agent: 'omp', tool: 'write', size: 5 }] })

test('same leaf names keep distinct versions, paths and search hits; unconfirmed writes and missing files stay out', () => {
  const first = 'R&D/June notes/next-steps.md'
  const second = 'Drafts/next-steps.md'
  const listing = artifactCatalog({
    folders: ['R&D/June notes', 'Drafts', 'R&D'],
    files: [file(first), file(second), file('next-steps.md')],
    history: [history(first, 3), history(second, 4), history('Missing/next-steps.md', 5)],
  })
  expect(listing.folders).toEqual(['Drafts', 'R&D', 'R&D/June notes'])
  const matches = (term: string) => catalogPage(listing, term, 60).tiles.map(tile => tile.a.path)
  expect(matches('next steps')).toEqual([file(second).path, file(first).path])
  expect(matches('document')).toEqual(matches('next-steps.md'))
  expect(matches('june notes/next')).toEqual([file(first).path])
  expect(catalogPage(listing, 'june', 60).folders).toEqual(['R&D/June notes'])
  expect(catalogPage(listing, 'folder', 60).folders).toEqual(listing.folders)
})

test('folders and files share a page limit; search reaches the last file before expanding', () => {
  const names = Array.from({ length: 63 }, (_, i) => `${i}.csv`)
  const listing = artifactCatalog({ folders: ['Tables'], files: names.map(file), history: names.map(history) })
  const page = catalogPage(listing, '', 60)
  expect(page.tiles.at(-1)?.name).toBe('4.csv')
  expect(page.left).toBe(4)
  expect(catalogPage(listing, '0.csv', 60).tiles.at(-1)?.name).toBe('0.csv')
  expect(catalogPage(listing, '', 120).tiles.at(-1)?.name).toBe('0.csv')
  expect(catalogPage(listing, '', 1)).toEqual({ folders: ['Tables'], tiles: [], left: 63 })
})

test('move picker excludes the source subtree but not a sibling with the same prefix; root paths stay relative', () => {
  const source = 'Plans/May'
  const destinations = moveFolders([source, 'Plans/May/1', 'Plans/Mayhem', 'Plans', 'Plans/May/1/A'], source)
  expect(destinations.map(d => below(d.path, 'May'))).toEqual(['May', 'Plans/May', 'Plans/Mayhem/May'])
  expect(below('研究/June notes', 'draft.md')).toBe('研究/June notes/draft.md')
})
