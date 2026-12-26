// bun test app/utils/omp/mentions.test.ts
import { describe, expect, test } from 'bun:test'
import { chipOf, mentionAt, mentionPieces, mentionText, placeMention, rankFiles, readKind } from './mentions'

describe('@ mentions', () => {
  test('the mention being typed is the word at the caret that starts with @', () => {
    expect(mentionAt('@')).toEqual({ length: 1, query: '', quoted: false })
    expect(mentionAt('look at @src/comp')).toEqual({ length: 9, query: 'src/comp', quoted: false })
    expect(mentionAt('(see @app')).toEqual({ length: 4, query: 'app', quoted: false })
    expect(mentionAt('open @"with spa')).toEqual({ length: 10, query: 'with spa', quoted: true })
    // Not a mention: inside a word, finished with a space, a closed quote.
    expect(mentionAt('mail me@x')).toBeUndefined()
    expect(mentionAt('@app ')).toBeUndefined()
    expect(mentionAt('@"a b" ')).toBeUndefined()
    expect(mentionAt('@"a b"')).toBeUndefined()
    // The caret moved back into a mention: the rest of the word is replaced too.
    expect(placeMention('@a.md ', 'ocs/guide.md then', false)).toEqual({ tail: 12, put: '@a.md', caret: 5 })
    expect(placeMention('@a.md ', 'a b.md" then', true)).toEqual({ tail: 7, put: '@a.md', caret: 5 })
    expect(placeMention('@a.md ', ' then', false)).toEqual({ tail: 0, put: '@a.md', caret: 5 })
    expect(placeMention('@a.md ', '', false)).toEqual({ tail: 0, put: '@a.md ', caret: 6 })
  })

  test('picking writes the path omp resolves; a folder stays open for its contents', () => {
    expect(mentionText({ path: 'app/app.vue', dir: false })).toBe('@app/app.vue ')
    expect(mentionText({ path: 'app', dir: true })).toBe('@app/')
    expect(mentionText({ path: 'my notes.txt', dir: false })).toBe('@"my notes.txt" ')
    expect(mentionText({ path: 'my docs', dir: true })).toBe('@"my docs/"')
  })

  test('a secondary project folder is a complete mention even while browsing inside it', () => {
    const path = '/Users/administrator/Documents/WebStorm Projects/client-server-utils'
    const folder = placeMention(mentionText({ path, dir: true }), '', false)
    expect(mentionPieces(folder.put)).toEqual([{ path: `${path}/`, raw: `@"${path}/"` }])
    const before = folder.put.slice(0, folder.caret)
    expect(mentionAt(before)?.query).toBe(`${path}/`)
    const after = folder.put.slice(folder.caret) + ' then'
    const file = placeMention(mentionText({ path: `${path}/notes.txt`, dir: false }), after, true)
    expect(file.put + after.slice(file.tail)).toBe(`@"${path}/notes.txt" then`)
    expect(file.caret).toBe(file.put.length)
  })

  test('the list: the name\'s match first, changed files first among equals, then omp\'s order', () => {
    const found = [
      { path: '.agents/skills/tauri/api', dir: true },
      { path: 'app', dir: true },
      { path: 'app/components/AppSidebar.vue', dir: false },
      { path: 'app/app.vue', dir: false },
      { path: 'app/utils/omp/happy.ts', dir: false },
    ]
    // `app/` and `app.vue` both match the name exactly; the one with changes goes first.
    const ranked = rankFiles('app', found, new Set(['app/app.vue']), [])
    expect(ranked.map(h => h.path)).toEqual(['app/app.vue', 'app', 'app/components/AppSidebar.vue', 'app/utils/omp/happy.ts', '.agents/skills/tauri/api'])
    expect(ranked[0]!.dirty).toBe(true)
    // Nothing typed: this conversation's files first, each once.
    expect(rankFiles('', found, new Set(), ['app/app.vue', 'notes.md']).map(h => h.path).slice(0, 4)).toEqual(['app/app.vue', 'notes.md', '.agents/skills/tauri/api', 'app'])
    expect(rankFiles('app', found, new Set(), [], 2)).toHaveLength(2)
    // A file this conversation changed, as Windows spells it, is omp's hit spelled with `/`.
    expect(rankFiles('', found, new Set(['app/app.vue']), ['app\\app.vue']).filter(h => h.path.endsWith('app.vue'))).toEqual([{ path: 'app\\app.vue', dir: false, dirty: true }])
  })

  test('a sent message keeps its mentions in place, as omp reads them', () => {
    expect(mentionPieces('look at @notes.txt, @"docs/a b.md" and @docs/ (thanks @bob) me@x.io')).toEqual([
      'look at ',
      { path: 'notes.txt', raw: '@notes.txt' },
      ', ',
      { path: 'docs/a b.md', raw: '@"docs/a b.md"' },
      ' and ',
      { path: 'docs/', raw: '@docs/' },
      ' (thanks @bob) me@x.io',
    ])
  })

  test('an old clipped preview never claims the entire file was attached', () => {
    const path = 'notes.txt'
    for (const notice of ['Showing lines 1-1505 of 2047. Use :1506- to continue', 'Line 1 is 60KB, exceeds 50KB limit. Showing first 50KB of the line.']) {
      const kind = readKind({ path, content: `[notes.txt#0127]\n1:one\n\n[${notice}]` })
      expect(chipOf({ kind, lines: 2047 }, path)).toMatchObject({ warn: true, note: 'partially attached' })
    }
  })

  test('what omp did with each mention, in the chip\'s words', () => {
    // As omp 19.4's `fileMention` message has them (plans/W15 §6).
    expect(readKind({ path: 'notes.txt', content: '[notes.txt#0127]\n1:one' })).toBe('file')
    expect(readKind({ path: 'docs', content: 'a.md\nb.md\ninner/' })).toBe('folder')
    expect(readKind({ path: 'pic.png', content: '[Image: …]', image: {} })).toBe('picture')
    expect(readKind({ path: 'big.txt', content: '', skippedReason: 'tooLarge' })).toBe('tooLarge')
    expect(chipOf({ kind: 'file', lines: 212 }, 'a.ts')).toEqual({ note: '212 lines', folder: false })
    expect(chipOf({ kind: 'folder', lines: 3 }, 'docs')).toEqual({ note: 'folder, 3 entries', folder: true })
    expect(chipOf({ kind: 'tooLarge' }, 'big.txt')).toMatchObject({ note: 'too large, not read', warn: true })
    expect(chipOf(undefined, 'docs/')).toMatchObject({ note: 'not read', folder: true })
  })
})
