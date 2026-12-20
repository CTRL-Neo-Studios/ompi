import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { MergeInput } from '../../app/utils/omp/conflicts'

type Sources = { root: string, path: string, ours: string, base?: string, theirs: string, working: string }

function reproduce(cwd: string, style: 'merge' | 'diff3' | 'zdiff3', label: string, width: number) {
  const args = ['-c', 'merge.conflictStyle=merge', 'merge-file', '-p', `--marker-size=${width}`]
  if (style !== 'merge') args.push(`--${style}`)
  args.push('-L', label, '-L', label, '-L', label, 'ours', 'base', 'theirs')
  const { promise, resolve, reject } = Promise.withResolvers<string>()
  execFile('git', args, { cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
    // merge-file exits with the conflict count, capped at 127.
    if (error && !(typeof error.code === 'number' && error.code > 0 && error.code <= 127)) reject(error)
    else resolve(stdout)
  })
  return promise
}

// Only Git's private output is tokenized. In the working file, consume a marker only
// at the exact position proved by matching every preceding byte, including EOLs.
function compare(text: string, markers: RegExp, working: string, input?: MergeInput) {
  const marker = /(<+|\|+|=+|>+)( [^\r\n]+)?(\r?\n)/y
  const labels = new Map<string, string>()
  let pos = 0, cursor = 0, width = 0, ours = '', base = ''
  for (const match of text.matchAll(markers)) {
    const part = text.slice(pos, match.index)
    pos = match.index + match[0].length
    const kind = match[0][0]!
    const eol = match[1]!
    if (input) {
      if (kind === '<') input.result += part
      if (kind === '|') ours = part
      if (kind === '=') base = part
      if (kind === '>') {
        // Git inserts a line ending before each following marker, even at EOF.
        const exact = (chunk: string, source: string) => pos === text.length && chunk && !source.endsWith('\n')
          ? chunk.slice(0, -eol.length)
          : chunk
        const from = input.result.length
        base = exact(base, input.base ?? '')
        input.result += base
        input.regions.push({ from, to: input.result.length, base, ours: exact(ours, input.ours), theirs: exact(part, input.theirs) })
      }
    }
    if (cursor < 0) continue
    if (!working.startsWith(part, cursor)) {
      cursor = -1
      continue
    }
    marker.lastIndex = cursor + part.length
    const actual = marker.exec(working)
    if (!actual || actual[0][0] !== kind || actual[3] !== eol) {
      cursor = -1
      continue
    }
    const label = actual[2] ?? ''
    if (!labels.has(kind)) labels.set(kind, kind === '=' ? '' : label)
    width ||= actual[1]!.length
    cursor = actual[1]!.length === width && labels.get(kind) === label ? marker.lastIndex : -1
  }
  const tail = text.slice(pos)
  if (input) input.result += tail
  return cursor >= 0 && working.slice(cursor) === tail
}

export async function mergeInput({ root, path, ours, base, theirs, working }: Sources): Promise<MergeInput> {
  const sources = [ours, base ?? '', theirs]
  let label = randomUUID()
  while (sources.some(s => s.includes(label))) label = randomUUID()
  // The divider has no label. Pick a width absent from all three inputs, even at EOF.
  const dividers = new Set<number>()
  for (const source of sources) for (const line of source.matchAll(/^=+$/gm)) dividers.add(line[0].length)
  let width = 1
  while (dividers.has(width)) width++
  const markers = new RegExp(`(?<=^|\\n)(?:(?:<{${width}}|\\|{${width}}|>{${width}}) ${label}|={${width}})(\\r?\\n)`, 'g')

  const tmp = await realpath(tmpdir())
  const rel = relative(await realpath(root), tmp)
  if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)) throw new Error(`Cannot create merge scratch files outside the repository for ${path}`)
  const dir = await mkdtemp(join(tmp, 'ompi-merge-'))
  try {
    await writeFile(join(dir, 'ours'), ours)
    await writeFile(join(dir, 'base'), base ?? '')
    await writeFile(join(dir, 'theirs'), theirs)
    const input: MergeInput = { ours, theirs, base, result: '', manual: false, regions: [] }
    // zdiff3 exposes the ancestor and leaves shared edge lines outside the choice.
    const canonical = await reproduce(dir, 'zdiff3', label, width)
    const matched = compare(canonical, markers, working, input)
    if (input.regions.length && (matched || compare(await reproduce(dir, 'merge', label, width), markers, working)
      || compare(await reproduce(dir, 'diff3', label, width), markers, working))) return input
    return { ours, theirs, base, result: working, manual: true,
      regions: [{ from: 0, to: working.length, ours, theirs, base: base ?? '' }] }
  }
  finally {
    await rm(dir, { recursive: true, force: true })
  }
}
