import { afterAll, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mergeInput } from '../src-tauri/resources/merge-input'

const root = mkdtempSync(join(tmpdir(), 'ompi-input-test-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

function conflict(ours: string, base: string | undefined, theirs: string, ...flags: string[]) {
  writeFileSync(join(root, 'a'), ours)
  writeFileSync(join(root, 'b'), base ?? '')
  writeFileSync(join(root, 'c'), theirs)
  const git = spawnSync('git', ['merge-file', '-p', ...flags, '-L', 'HEAD', '-L', 'ancestor 123', '-L', 'branch:my file', 'a', 'b', 'c'], { cwd: root, encoding: 'utf8' })
  expect(git.status).toBeGreaterThan(0)
  expect(git.status).toBeLessThan(128)
  return { root, path: 'my file', ours, base, theirs, working: git.stdout }
}

for (const flags of [[], ['--diff3'], ['--zdiff3', '--marker-size=13']]) {
  test(`preserves clean edits and shared lines for ${flags.join(' ') || 'merge'}`, async () => {
    const result = await mergeInput(conflict('local\na\nshared\nA\nb\nend\n', 'start\na\nold\nb\nend\n', 'start\na\nshared\nB\nb\nincoming\n', ...flags))
    expect(result.manual).toBe(false)
    expect(result.result).toBe('local\na\nshared\nold\nb\nincoming\n')
    expect(result.regions).toEqual([{ from: 15, to: 19, ours: 'A\n', base: 'old\n', theirs: 'B\n' }])
  })
}

test('repeated conflicts beyond line 2000 keep UTF-16 offsets, CRLF and independent final newlines', async () => {
  const prefix = '文本𠀀\r\n'.repeat(2001)
  const gap = 'line one\r\nline two\r\nline three\r\nline four\r\n'
  const side = (line: string) => `${prefix}${line}\r\n${gap}${line}`
  const input = await mergeInput(conflict(side('x'), side('old'), side('y') + '\r\n', '--marker-size=2'))
  const first = prefix.length
  const second = first + 'old\r\n'.length + gap.length
  expect(input.result).toBe(side('old'))
  expect(input.regions).toEqual([
    { from: first, to: first + 5, ours: 'x\r\n', base: 'old\r\n', theirs: 'y\r\n' },
    { from: second, to: second + 3, ours: 'x', base: 'old', theirs: 'y\r\n' },
  ])
})

test('a deleted block stays empty and inconsistent repeated labels preserve manual work', async () => {
  const gap = 'one\ntwo\nthree\nfour\n'
  const file = conflict(`${gap}x`, `remove\n${gap}old`, `change\n${gap}y`, '--diff3')
  const input = await mergeInput(file)
  expect(input.regions[0]).toEqual({ from: 0, to: 7, ours: '', base: 'remove\n', theirs: 'change\n' })
  const working = file.working.replace('HEAD', 'manual note')
  expect(await mergeInput({ ...file, working })).toMatchObject({ result: working, manual: true })
})

test('absent ancestor and marker-like data are not marker boundaries', async () => {
  const prefix = '<<<<<<< HEAD\n=\n==\n=======\n>>>>>>> branch:my file\n'
  const ours = 'A\n=======\n>>>>>>> branch:my file'
  const theirs = 'B\n||||||| ancestor 123\n=='
  const input = await mergeInput(conflict(prefix + ours, undefined, prefix + theirs, '--diff3'))
  expect(input.base).toBeUndefined()
  expect(input.result).toBe(prefix)
  expect(input.regions).toEqual([{ from: prefix.length, to: prefix.length, ours, base: '', theirs }])
})

test('distinguishes an empty ancestor from an absent ancestor', async () => {
  const input = await mergeInput(conflict('a', '', 'b'))
  expect(input.base).toBe('')
  expect(input.regions).toEqual([{ from: 0, to: 0, ours: 'a', base: '', theirs: 'b' }])
})

test('manual edits, even empty ones, require review without losing a byte', async () => {
  const file = conflict('shared\nours\n', 'shared\nbase\n', 'shared\ntheirs\n')
  for (const working of ['', 'resolved', file.working.replace('shared', 'edited'), file.working.replace('ours', 'edited'), file.working.replace('=======', '========')]) {
    const input = await mergeInput({ ...file, working })
    expect(input.manual).toBe(true)
    expect(input.result).toBe(working)
    expect(input.regions).toEqual([{ from: 0, to: working.length, ours: file.ours, base: file.base!, theirs: file.theirs }])
  }
})
