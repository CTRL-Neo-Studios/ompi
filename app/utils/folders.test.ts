import { expect, test } from 'bun:test'
import { folderNames, parseStatus, placeIn, placeText } from './folders'

test('a folder is named by its last part, with the parts before it only when two clash', () => {
  expect(folderNames(['/w/hub/app', '/w/library'])).toEqual(['app', 'library'])
  expect(folderNames(['/w/hub/app', '/w/kit/app', '/w/library'])).toEqual(['hub/app', 'kit/app', 'library'])
  // Three alike that differ two parts up; the one that is told apart early stops there.
  expect(folderNames(['/a/x/src', '/b/x/src', '/c/y/src'])).toEqual(['a/x/src', 'b/x/src', 'y/src'])
  expect(folderNames(['/app', '/w/app'])).toEqual(['app', 'w/app'])
  expect(folderNames(['C:\\w\\hub\\app', 'C:\\w\\kit\\app'])).toEqual(['hub\\app', 'kit\\app'])
  expect(folderNames(['/'])).toEqual(['/'])
})

test('a file is placed in the nearest folder, named unless it is the main one', () => {
  const folders = ['/w/hub/app', '/w/library', '/w/hub/app/packages/ui']
  const names = folderNames(folders)
  const place = (p: string) => placeText(placeIn(p, folders, names, '/w'))
  expect(place('src/a.ts')).toBe('src/a.ts')
  expect(place('/w/hub/app/src/a.ts')).toBe('src/a.ts')
  expect(place('/w/library/src/a.ts')).toBe('library › src/a.ts')
  expect(place('/w/hub/app/packages/ui/b.vue')).toBe('ui › b.vue')
  expect(place('/w/library')).toBe('library')
  expect(place('/w/hub/app')).toBe('app')
  expect(place('/w/other/x.ts')).toBe('~/other/x.ts')
  expect(placeIn('/w/library/a', folders, names).root).toBe('/w/library')
  expect(placeIn('C:\\w\\lib\\a.ts', ['C:\\w\\app', 'c:/w/lib'], ['app', 'lib'])).toEqual({ root: 'c:/w/lib', folder: 'lib', rest: 'a.ts' })
})

test('git\'s status gives the branch, how far it is from its upstream and every changed file', () => {
  const out = [
    '# branch.oid 0123abcd',
    '# branch.head main',
    '# branch.upstream origin/main',
    '# branch.ab +2 -1',
    '1 .M N... 100644 100644 100644 aaa bbb src/index.ts',
    '2 R. N... 100644 100644 100644 aaa bbb R100 new name.ts',
    'old name.ts',
    'u UU N... 100644 100644 100644 100644 aaa bbb ccc conflict.ts',
    '? notes.txt',
    '',
  ].join('\0')
  expect(parseStatus(out)).toEqual({ branch: 'main', ahead: 2, behind: 1, files: ['src/index.ts', 'new name.ts', 'conflict.ts', 'notes.txt'] })
  expect(parseStatus('# branch.oid (initial)\0# branch.head (detached)\0')).toEqual({ ahead: 0, behind: 0, files: [] })
})
