// bun test app/utils/omp/git.test.ts
import { describe, expect, test } from 'bun:test'
import { fileNote, hunkPatch, parseUnifiedDiff, removeWorktreeQuestion, standing } from './git'

describe('git', () => {
  test('a unified diff becomes numbered lines per hunk, headers left out', () => {
    const diff = 'diff --git a/a.txt b/a.txt\nindex c9e9e05..d96039a 100644\n--- a/a.txt\n+++ b/a.txt\n@@ -1,3 +1,3 @@\n-one\n+ONE\n two\n three\n@@ -9,2 +9,2 @@ six\n nine\n-ten\n+TEN\n\\ No newline at end of file\n'
    const hunks = parseUnifiedDiff(diff)
    expect(hunks.map(h => h.header)).toEqual(['@@ -1,3 +1,3 @@', '@@ -9,2 +9,2 @@ six'])
    expect(hunks[0]!.lines).toEqual([
      { kind: 'del', text: 'one', old: 1 },
      { kind: 'add', text: 'ONE', new: 1 },
      { kind: 'ctx', text: 'two', old: 2, new: 2 },
      { kind: 'ctx', text: 'three', old: 3, new: 3 },
    ])
    expect(hunks[1]!.lines.map(l => [l.kind, l.old, l.new])).toEqual([['ctx', 9, 9], ['del', 10, undefined], ['add', undefined, 10], ['note', undefined, undefined]])
    // A second file's headers aren't read as lines of the first.
    expect(parseUnifiedDiff(`${diff}diff --git a/b b/b\n--- a/b\n+++ b/b\n@@ -1 +1 @@\n-x\n+y\n`).length).toBe(3)
    // A CRLF file's lines come without their \r.
    expect(parseUnifiedDiff(diff.replaceAll('\n', '\r\n'))).toEqual(hunks)
  })

  test('one hunk cut out as a patch that applies on its own', () => {
    const head = 'diff --git a/a.txt b/a.txt\nindex c9e9e05..d96039a 100644\n--- a/a.txt\n+++ b/a.txt\n'
    const one = '@@ -1,3 +1,3 @@\n-one\n+ONE\n two\n three\n'
    const two = '@@ -9,2 +9,2 @@ six\n nine\n-ten\n+TEN\n\\ No newline at end of file\n'
    expect(hunkPatch(head + one + two, 0)).toBe(head + one)
    expect(hunkPatch(head + one + two, 1)).toBe(head + two)
    expect(hunkPatch(head + one, 1)).toBeUndefined()
    // ompi's made-up diff of an untracked file has nothing to apply against.
    expect(hunkPatch('@@ -0,0 +1,1 @@\n+fresh\n', 0)).toBeUndefined()
  })

  test('what happened to a file, and where the repository stands', () => {
    expect(fileNote({ path: 'b.txt', origPath: 'a.txt', kind: 'renamed' })).toBe('renamed from a.txt')
    expect(fileNote({ path: 'c.txt', kind: 'untracked' })).toBe('new')
    expect(fileNote({ path: 'd.txt', kind: 'modified' })).toBeUndefined()
    const base = { repo: true as const, root: '/r', branch: 'main', head: '0cf4fdf7eb', detached: false, operation: null, worktreeOf: null, last: null, staged: [], unstaged: [] }
    expect(standing(base)).toBeUndefined()
    expect(standing({ ...base, operation: 'merge' })).toBe('merging: resolve the conflicts, then Continue')
    expect(standing({ ...base, operation: 'rebase' })).toBe('rebasing: resolve the conflicts, then Continue')
    expect(standing({ ...base, branch: null, detached: true })).toBe('detached at 0cf4fdf')
    expect(standing({ ...base, head: null })).toBe('no commits yet')
  })

  test('removing a worktree says what goes with its folder and that the branch stays', () => {
    const w = { path: '/wt/x', branch: 'side', head: '0cf4fdf7eb', main: false, changed: 0 }
    expect(removeWorktreeQuestion(w, '~/wt/x').description).toBe('Its folder ~/wt/x goes. The branch side and its commits stay.')
    expect(removeWorktreeQuestion({ ...w, changed: 2 }, '~/wt/x').description).toBe('Its folder ~/wt/x goes, and with it its 2 uncommitted changes, which can\'t be brought back. The branch side and its commits stay.')
    expect(removeWorktreeQuestion({ ...w, branch: null }, '~/wt/x')).toMatchObject({ title: 'Remove the worktree on the commit 0cf4fdf?', description: 'Its folder ~/wt/x goes. Its commits stay.' })
  })
})
