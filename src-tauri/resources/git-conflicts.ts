// Unlike the diff view, a resolution needs complete blobs, literal filenames and all index stages.
import { isUtf8 } from 'node:buffer'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, readFile, realpath, rename, unlink } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join } from 'node:path'
import type { ConflictFile, ConflictList, ConflictRead } from '../../app/utils/omp/conflicts'
import { mergeInput } from './merge-input'

type Args = Record<string, unknown>
type Stage = NonNullable<ConflictFile['ours']>
const sides = ['base', 'ours', 'theirs'] as const
const PREVIEW = 300_000
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
// notify carries a JSON string inside another JSON frame. Never cut a file or index listing.
const fits = (reply: object) => Buffer.byteLength(JSON.stringify(JSON.stringify(reply))) <= 900_000
const changed = (what: string) => new Error(`${what} changed. Review the conflict again before applying.`)
const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 4000)
function missing(e: NodeJS.ErrnoException) {
  if (e.code !== 'ENOENT') throw e
  return undefined
}

// Drop inherited repository overrides (including a parent process's temporary index). Stream
// whole sides straight to the temporary file, even when they are too big for the editor.
const env = {
  ...process.env,
  GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_COMMON_DIR: undefined, GIT_INDEX_FILE: undefined,
  GIT_OBJECT_DIRECTORY: undefined, GIT_ALTERNATE_OBJECT_DIRECTORIES: undefined,
  GIT_LITERAL_PATHSPECS: '1', GIT_GLOB_PATHSPECS: undefined, GIT_NOGLOB_PATHSPECS: undefined,
  GIT_ICASE_PATHSPECS: undefined, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1',
}
function git(root: string, args: string[], opts: { out?: number, input?: number, optional?: boolean } = {}): Promise<Buffer> {
  const { promise, resolve, reject } = Promise.withResolvers<Buffer>()
  const p = spawn('git', args, { cwd: root, env, windowsHide: true, timeout: 25_000, stdio: [opts.input ?? 'ignore', opts.out ?? 'pipe', 'pipe'] })
  const output: Buffer[] = []
  let size = 0
  let error = ''
  p.stderr!.on('data', (chunk) => {
    if (error.length < 4000) error += chunk
  })
  p.stdout?.on('data', (chunk: Buffer) => {
    size += chunk.length
    if (size <= 16_000_000) output.push(chunk)
    else p.kill()
  })
  p.on('error', reject)
  p.on('close', (code) => {
    if (size > 16_000_000) reject(new Error('The Git listing is too large to inspect safely.'))
    else if (code !== 0 && !(opts.optional && code === 1)) reject(new Error(error.trim().slice(0, 4000) || `git ${args[0]} failed`))
    else resolve(output.length === 1 ? output[0]! : Buffer.concat(output, size))
  })
  return promise
}
function records(data: Buffer) {
  if (!isUtf8(data)) throw new Error('Git reported a filename that cannot be represented as UTF-8.')
  return data.toString().split('\0').slice(0, -1)
}
export async function hasUnmerged(root: string) {
  return (await git(root, ['ls-files', '--unmerged', '-z'])).length > 0
}

// Operation markers live in the worktree's own gitdir, not the shared common directory.
// The step must survive staging one file but not continuing to the next replay of that path.
type Operation = Pick<ConflictList, 'step' | 'operation' | 'ours' | 'theirs'> & { head: string, other?: string }
async function operation(root: string): Promise<Operation> {
  const dir = (await git(root, ['rev-parse', '--is-inside-work-tree', '--show-prefix', '--absolute-git-dir'])).toString()
  if (!dir.startsWith('true\n\n')) throw new Error('Expected the root of the selected Git worktree.')
  const gitDir = dir.slice(6, -1)
  const marker = async (file: string) => (await readFile(join(gitDir, file), 'utf8').catch(missing))?.trim()
  const [headId, ref, merge, pick, revert, number, next, replay, stopped, original] = await Promise.all([
    git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'], { optional: true }), marker('HEAD'),
    marker('MERGE_HEAD'), marker('CHERRY_PICK_HEAD'), marker('REVERT_HEAD'), marker('rebase-merge/msgnum'),
    marker('rebase-apply/next'), marker('REBASE_HEAD'), marker('rebase-merge/stopped-sha'), marker('rebase-apply/original-commit'),
  ])
  const head = headId.toString().trim()
  const rebasing = number !== undefined || (next !== undefined && await marker('rebase-apply/rebasing') !== undefined)
  const operation: ConflictList['operation'] = rebasing ? 'rebase' : next !== undefined ? 'am' : merge ? 'merge' : pick ? 'cherry-pick' : revert ? 'revert' : 'unmerged-index'
  const other = rebasing ? replay || stopped || original : merge || pick || revert
  const id = other?.split('\n')[0]
  if (id && !/^[0-9a-f]{40,64}$/.test(id)) throw new Error('Git reported an invalid operation commit.')
  const active = number !== undefined ? 'rebase-merge/msgnum' : next !== undefined ? 'rebase-apply/next' : merge ? 'MERGE_HEAD' : pick ? 'CHERRY_PICK_HEAD' : revert ? 'REVERT_HEAD' : undefined
  const stamp = active && await lstat(join(gitDir, active), { bigint: true })
  const step = digest(JSON.stringify([root, gitDir, head, ref, operation, other, number, next, stamp && String(stamp.mtimeNs)]))
  const branch = ref?.match(/^ref: refs\/heads\/(.+)$/)?.[1]
  let ours = 'Git stage 2'
  let theirs = 'Git stage 3'
  if (operation !== 'unmerged-index' && operation !== 'am') {
    ours = `${rebasing ? 'Updated base' : branch ?? 'HEAD'} · ${head.slice(0, 12)}`
    if (id && id === other) {
      const label = rebasing ? 'Replayed commit' : pick ? 'Cherry-pick' : revert ? 'Revert of' : 'Incoming commit'
      theirs = `${label} · ${id.slice(0, 12)}`
    }
  }
  return { step, operation, ours, theirs, head, other: id === other ? id : undefined }
}

function entries(data: Buffer) {
  return records(data).map((row) => {
    const tab = row.indexOf('\t')
    const [mode, oid, stage] = row.slice(0, tab).split(' ')
    if (tab < 0 || !mode || !oid || !stage) throw new Error('Unexpected Git index entry.')
    return { path: row.slice(tab + 1), mode, oid, stage: Number(stage) }
  })
}
function conflicts(data: Buffer) {
  const files = new Map<string, ConflictFile>()
  for (const { path, mode, oid, stage } of entries(data)) {
    const side = sides[stage - 1]
    if (!side) continue
    const file: ConflictFile = files.get(path) ?? { path, kind: '' }
    file[side] = { mode, oid }
    files.set(path, file)
  }
  for (const file of files.values()) {
    file.kind = file.ours && file.theirs
      ? (file.base ? 'Both modified' : 'Both added')
      : file.base && (file.ours || file.theirs) ? 'Modified / deleted' : 'Conflicting paths'
  }
  return files
}

// Git moves all three entries to the destination of a rename/modify. Recover the old
// name from the two tree deltas, never use either tip as a source of file contents.
async function renames(root: string, state: Operation, files: Map<string, ConflictFile>) {
  const { operation, head, other } = state
  if (!head || !other || !files.size) return
  let base: string
  let incoming = other
  if (operation === 'merge') base = (await git(root, ['merge-base', head, other], { optional: true })).toString().trim()
  else {
    const parent = (await git(root, ['rev-parse', '--verify', '--quiet', `${other}^`], { optional: true })).toString().trim()
    base = operation === 'revert' ? other : parent
    if (operation === 'revert') incoming = parent
  }
  if (!base || !incoming) return
  for (const tip of [head, incoming]) {
    const rows = records(await git(root, ['diff-tree', '-r', '--no-commit-id', '--find-renames', '--diff-filter=R', '--name-status', '-z', base, tip]))
    for (let i = 0; i < rows.length; i += 3) {
      const file = files.get(rows[i + 2]!)
      if (file) {
        file.original = rows[i + 1]
        file.kind = `Renamed · ${file.kind}`
      }
    }
  }
}

export async function listConflicts(root: string): Promise<ConflictList> {
  if (!isAbsolute(root)) throw new Error('Expected an absolute worktree root.')
  root = await realpath(root)
  const [state, unmerged, raw] = await Promise.all([
    operation(root), git(root, ['ls-files', '-u', '-z']),
    git(root, ['diff', '--cached', '--raw', '--no-abbrev', '--no-renames', '--diff-filter=u', '-z']),
  ])
  const files = conflicts(unmerged)
  await renames(root, state, files)
  const { step, operation: kind, ours, theirs } = state
  const staged = records(raw).filter((_, i) => i % 2 === 1)
  const result = { root, step, operation: kind, ours, theirs, files: [...files.values()], staged, index: digest(raw) }
  if (!fits(result)) throw new Error('The complete conflict and staged file list is too large to display safely.')
  return result
}

class UnsafePath extends Error {}
function literal(path: unknown): asserts path is string {
  if (typeof path !== 'string' || isAbsolute(path) || path.includes('\0') || path.split('/').some(p => !p || p === '.' || p === '..' || p.toLowerCase() === '.git')
    || (process.platform === 'win32' && /[\\:]|[. ](?:\/|$)/.test(path))) throw new UnsafePath('Unsafe worktree path.')
}
async function checkParents(root: string, path: string) {
  let dir = root
  for (const part of path.split('/').slice(0, -1)) {
    dir = join(dir, part)
    if (!(await lstat(dir).catch(missing))?.isDirectory()) throw new UnsafePath('A parent folder is missing, a symlink or not a directory. Resolve this path in Git.')
  }
}
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
type Disk = { hash: string, mode: number, size: number, data?: Buffer } | undefined
async function disk(root: string, path: string, limit: number): Promise<Disk> {
  await checkParents(root, path)
  const name = join(root, path)
  const info = await lstat(name).catch(missing)
  if (!info) return undefined
  if (!info.isFile()) throw new UnsafePath('The working path is a symlink, directory or special file. Resolve this path in Git.')
  const f = await open(name, readFlags)
  try {
    const stat = await f.stat()
    if (!stat.isFile() || stat.ino !== info.ino || stat.dev !== info.dev) throw changed('The working file')
    const hash = createHash('sha256')
    const data = stat.size <= limit ? await f.readFile() : undefined
    if (data) hash.update(data)
    else for await (const chunk of f.createReadStream({ autoClose: false })) hash.update(chunk)
    return { hash: hash.digest('hex'), mode: stat.mode & 0o777, size: stat.size, data }
  }
  finally { await f.close() }
}
const isText = (b: Buffer) => !b.includes(0) && isUtf8(b)
export async function conflictDiff(root: string, path: string) {
  literal(path)
  const work = await disk(root, path, 900_000)
  if (!work) throw new Error('The working file was deleted.')
  if (work.data) {
    if (!isText(work.data)) return { kind: 'binary' }
    const reply = { kind: 'conflict', text: work.data.toString() }
    if (fits(reply)) return reply
  }
  return { kind: 'tooLarge', bytes: work.size }
}

interface Attributes {
  fingerprint: string
  reason?: string
  checkout: boolean
  fileMode: boolean
}
async function attributes(root: string, path: string): Promise<Attributes> {
  const [attrs, config] = await Promise.all([
    git(root, ['check-attr', '-z', 'merge', 'diff', 'text', 'eol', 'filter', 'working-tree-encoding', 'ident', 'conflict-marker-size', '--', path]),
    git(root, ['config', '-z', '--get-regexp', '^(merge\\.default|core\\.(autocrlf|eol|filemode))$'], { optional: true }),
  ])
  const values = new Map<string, string>()
  const fields = records(attrs)
  for (let i = 0; i < fields.length; i += 3) values.set(fields[i + 1]!, fields[i + 2]!)
  for (const row of records(config)) {
    const n = row.indexOf('\n')
    values.set(row.slice(0, n), row.slice(n + 1))
  }
  const enabled = (key: string) => !['unspecified', 'unset'].includes(values.get(key)!)
  const driver = values.get('merge') === 'unspecified' ? values.get('merge.default') ?? 'text' : values.get('merge')
  const transform = enabled('filter') || enabled('working-tree-encoding') || enabled('ident')
  const reason = transform
    ? 'A Git filter, working-tree encoding or ident conversion requires editing outside ompi.'
    : driver === 'unset' || driver === 'binary' || values.get('diff') === 'unset'
      ? 'Git treats this file as binary.'
      : driver !== 'text' && driver !== 'set' ? `The ${driver?.slice(0, 200)} merge driver cannot be reproduced safely.` : undefined
  // Preserve the user's exact bytes unless the path has a checkout conversion. In particular,
  // a global autocrlf=input alone would silently drop CRs from an explicit manual result.
  const checkout = transform || enabled('eol') || enabled('text') || values.get('core.autocrlf') === 'true'
  return { fingerprint: digest(JSON.stringify([...values])), reason, checkout, fileMode: values.get('core.filemode') !== 'false' }
}

interface Snapshot {
  root: string
  file: ConflictFile
  work: Disk
  attrs: Attributes
  key: string
  token: string
}
const tokenFor = (key: string, work: Disk) => digest(JSON.stringify([key, work?.mode, work?.hash]))
async function snapshot(root: string, a: Args, preview: boolean): Promise<Snapshot> {
  root = await realpath(root)
  if (a.root !== root) throw changed('The selected worktree')
  const path = a.path
  literal(path)
  const [state, index] = await Promise.all([operation(root), git(root, ['ls-files', '--stage', '-z', '--', path])])
  if (state.step !== a.step) throw changed('The Git operation or commit')
  const file = conflicts(index).get(path)
  if (!file) throw changed('The unmerged index entry')
  if (a.file !== undefined) {
    const expected = a.file as ConflictFile
    if (expected?.path !== path || sides.some(s => expected[s]?.mode !== file[s]?.mode || expected[s]?.oid !== file[s]?.oid)) throw changed('The index stages')
  }
  for (const side of sides) {
    const mode = file[side]?.mode
    if (mode && !['100644', '100755'].includes(mode)) throw new UnsafePath('This conflict includes a symlink, submodule or special entry. Resolve it in Git.')
  }
  if (!(file.ours && file.theirs) && !(file.base && (file.ours || file.theirs))) throw new UnsafePath('This conflict spans multiple index paths. Resolve the rename or directory conflict in Git.')
  const [work, attrs] = await Promise.all([disk(root, path, preview ? PREVIEW : 0), attributes(root, path)])
  const key = digest(JSON.stringify([state.step, path, file.base, file.ours, file.theirs, attrs.fingerprint]))
  return { root, file, work, attrs, key, token: tokenFor(key, work) }
}

function blobArgs(stage: Stage, path: string, checkout: boolean) {
  return checkout ? ['cat-file', '--filters', `--path=${path}`, stage.oid] : ['cat-file', 'blob', stage.oid]
}
const images: Record<string, string> = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.gif': 'gif', '.webp': 'webp', '.bmp': 'bmp', '.ico': 'x-icon', '.avif': 'avif' }
async function preview({ root, file, work, attrs, token }: Snapshot): Promise<ConflictRead> {
  const { path } = file
  const image = images[extname(path).toLowerCase()]
  const reply: ConflictRead = { token }
  if (work?.data && isText(work.data)) reply.working = work.data.toString()
  if (!fits(reply)) delete reply.working
  const unsupported = (reason: string) => ({ ...reply, reason })
  if (!file.ours || !file.theirs) return unsupported('One side deleted this file. Keep the file, accept deletion or review the working copy.')
  if (!work) return unsupported('The working file was deleted. Choose a side or confirm the deletion.')
  if (attrs.reason && !image) return unsupported(attrs.reason)
  const load = async (stage: Stage) => {
    const size = Number((await git(root, ['cat-file', '-s', stage.oid])).toString())
    if (size <= PREVIEW) {
      const bytes = await git(root, blobArgs(stage, path, !attrs.reason && attrs.checkout))
      if (bytes.length <= PREVIEW) return bytes
    }
  }
  const [ours, theirs, base] = await Promise.all([load(file.ours), load(file.theirs), file.base && load(file.base)])
  if (image) {
    if (ours) reply.oursImage = `data:image/${image};base64,${ours.toString('base64')}`
    if (theirs) reply.theirsImage = `data:image/${image};base64,${theirs.toString('base64')}`
    if (!fits(reply)) delete reply.working
  }
  if (attrs.reason) return unsupported(attrs.reason)
  if (!ours || !theirs || (file.base && !base) || !work.data) return unsupported('This file is too large for the merge editor. Choose a side or edit it externally.')
  if (!isText(ours) || !isText(theirs) || (base && !isText(base)) || !isText(work.data)) return unsupported('Binary or non-UTF-8 content cannot be edited safely here.')
  if (reply.working === undefined) return unsupported('The complete working file is too large for the editor.')
  try {
    const input = await mergeInput({ root, path, ours: ours.toString(), theirs: theirs.toString(), base: base?.toString(), working: reply.working })
    if (fits({ ...reply, input })) return { ...reply, input }
    return unsupported('The complete merge is too large for the editor. Choose a side or edit it externally.')
  }
  catch (e) { return unsupported(`Git could not map this merge safely: ${message(e)}`) }
}

export async function readConflict(root: string, a: Args): Promise<ConflictRead> {
  try {
    return await preview(await snapshot(root, a, true))
  }
  catch (e) {
    if (e instanceof UnsafePath) return { blocked: true, reason: e.message, token: '' }
    throw e
  }
}

async function recheck(s: Snapshot, a: Args, token: string) {
  const current = await snapshot(s.root, a, false)
  if (current.key !== s.key) throw changed('The index stages or Git attributes')
  if (current.token !== token) throw changed('The working file')
}

// Write next to the destination so rename is atomic. Never open the working path for writing.
async function replace(s: Snapshot, a: Args, side?: Stage) {
  const { root, file: { path }, attrs, work } = s
  const name = join(root, path)
  if (!side && a.choice !== 'result') {
    await recheck(s, a, s.token)
    if (work) await unlink(name)
    return undefined
  }
  const temp = join(dirname(path), `.ompi-${randomUUID()}`)
  const target = join(root, temp)
  const mode = side ? ((work?.mode ?? 0o644) & 0o666) | (side.mode === '100755' ? 0o111 : 0) : work!.mode
  const f = await open(target, 'wx', 0o600)
  try {
    try {
      if (side) await git(root, blobArgs(side, path, attrs.checkout), { out: f.fd })
      else await f.writeFile(a.text as string, 'utf8')
      await f.chmod(mode)
    }
    finally { await f.close() }
    const written = await disk(root, temp, 0)
    if (!written) throw changed('The temporary file')
    await recheck(s, a, s.token)
    await rename(target, name)
    return written
  }
  finally { await unlink(target).catch(missing) }
}

async function stageWorking(s: Snapshot, work: NonNullable<Disk>): Promise<Stage> {
  const { root, file, attrs } = s
  const f = await open(join(root, file.path), readFlags)
  try {
    const oid = (await git(root, ['hash-object', '-w', attrs.checkout ? `--path=${file.path}` : '--no-filters', '--stdin'], { input: f.fd })).toString().trim()
    const mode = attrs.fileMode
      ? (work.mode & 0o100 ? '100755' : '100644')
      : (file.ours?.mode === file.base?.mode ? file.theirs?.mode : file.ours?.mode) ?? file.ours?.mode ?? file.theirs!.mode
    return { oid, mode }
  }
  finally { await f.close() }
}

export async function saveConflict(root: string, a: Args) {
  const choice = a.choice
  if (choice !== 'ours' && choice !== 'theirs' && choice !== 'working' && choice !== 'result') throw new Error('Choose a valid conflict resolution.')
  const s = await snapshot(root, a, choice === 'result')
  if (a.token !== s.token) throw changed('The working file, Git attributes or index stages')
  if (choice === 'result') {
    if (typeof a.text !== 'string' || a.text.includes('\0') || Buffer.byteLength(JSON.stringify(a.text)) > 700_000 || Buffer.from(a.text).toString() !== a.text) throw new Error('Expected a complete UTF-8 result that fits one bridge request.')
    const read = await preview(s)
    if (!read.input) throw new Error(read.reason)
  }
  const side = choice === 'ours' || choice === 'theirs' ? s.file[choice] : undefined
  const work = choice === 'working' ? s.work : await replace(s, a, side)
  const token = tokenFor(s.key, work)
  const path = s.file.path
  try {
    const entry = side ?? (work && await stageWorking(s, work))
    await recheck(s, a, token)
    // Install one known blob, not a pathspec expansion or a second read of a changing file.
    await git(s.root, entry ? ['update-index', '--add', '--cacheinfo', `${entry.mode},${entry.oid},${path}`] : ['update-index', '--force-remove', '--', path])
    const after = entries(await git(s.root, ['ls-files', '--stage', '-z', '--', path]))
    if (entry ? after.length !== 1 || after[0]!.stage !== 0 || after[0]!.path !== path || after[0]!.oid !== entry.oid || after[0]!.mode !== entry.mode : after.length !== 0) throw new Error('Git did not stage the expected resolution.')
    return { staged: true }
  }
  catch (e) {
    return { staged: false, token, error: `${choice === 'working' ? 'Not staged' : 'Saved, not staged'}: ${message(e)}` }
  }
}
