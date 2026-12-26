// Performance runs in the Tauri window (plans/PERFORMANCE.md M0, M1, M2).
//
//   bun test/perf/run.ts --build dev|prod [--label L] [--suite quick|full|paint|soak] [--only GLOB]
//                        [--runs SPECS] [--soak-minutes N] [--cwd REPO] [--no-build] [--dry]
//                        [--background]
//
// Writes a run config, launches the app with `OMPI_PERF` pointing at it and waits for the page's
// probe to report every run and quit (src-tauri/src/perf.rs). Reports land in
// test/perf/results/<label>/, with CPU and memory samples in proc.json; a summary table follows.
// `startup-N` runs measure a launch, so each gets a launch and an omp store of its own.
//
// Isolation: omp gets its own agent folder ($TMPDIR/ompi-perf/agent) and the app its own
// identifier (dev.ompi.perf), so the user's sessions, settings and app data are never touched.
// Fixture sessions are generated there once and reused; delete that folder after changing
// gen-session.ts. `--dry` only writes fixtures and the config; `--no-build` (prod) reuses the
// last prod build. `prod` is `tauri build --debug`: production frontend, debug Rust.
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import type { Subprocess } from 'bun'
import { dlopen } from 'bun:ffi'
import { generate } from './gen-session'
import { DEFAULT_SETTINGS, LAYOUTS } from '../../app/utils/settings'

const { values: args } = parseArgs({
  options: {
    'build': { type: 'string', default: 'dev' },
    'label': { type: 'string' },
    'suite': { type: 'string', default: 'quick' },
    'only': { type: 'string' },
    // Ad-hoc runs instead of a suite: `idle@t200,type@t200+chat` (after `+`: kill-switches).
    'runs': { type: 'string' },
    // Short comparisons; never shorten a soak or the time allowed to reach old history.
    'seconds': { type: 'string' },
    // `soak-fast` replays the same delta count in 2 s instead of 20 s, resting 4 s instead of 10.
    'soak-minutes': { type: 'string', default: '30' },
    'cwd': { type: 'string', default: resolve(import.meta.dir, '../..') },
    'no-build': { type: 'boolean', default: false },
    'dry': { type: 'boolean', default: false },
    // Put the app behind another one once it is up (default: bring it to the front), to measure
    // what it costs while you work elsewhere.
    'background': { type: 'boolean', default: false },
  },
})
const die = (msg: string): never => {
  console.error(`perf: ${msg}`)
  process.exit(2)
}
const build = args.build!
if (build !== 'dev' && build !== 'prod') die('--build is dev or prod')
const label = args.label ?? `${build}-${args.suite}`
const repo = resolve(args.cwd!)
const soakMinutes = Number(args['soak-minutes'])
const seconds = args.seconds === undefined ? undefined : Number(args.seconds)
if (seconds !== undefined && (!Number.isInteger(seconds) || seconds < 1)) die('--seconds needs a positive integer')
if (!(soakMinutes > 0)) die('--soak-minutes is a number of minutes')

const base = join(tmpdir(), 'ompi-perf')
const agent = join(base, 'agent')
// Not canonicalised (as in src-tauri/src/e2e.rs): on macOS that adds `/private`, which omp leaves out.
const workspace = join(base, 'workspace')
// omp names the folder of a cwd under the temp folder `-tmp-<path below it, slashes as dashes>`.
const sessionsOf = (agentDir: string, cwd: string) => join(agentDir, 'sessions', `-tmp-${relative(tmpdir(), cwd).replaceAll('/', '-')}`)
const sessions = sessionsOf(agent, workspace)
mkdirSync(sessions, { recursive: true })
mkdirSync(workspace, { recursive: true })

const TURNS = [40, 200, 1000, 2]
/** Session `k` of `turns` turns, found again by its timestamp prefix or generated. `tabs-N` uses
 *  k = 1…N-1 for sessions that are distinct files with the same shape. `mixed`: the history with
 *  the extras (`@mN` in a run's name; gen-session.ts). */
function fixture(turns: number, k = 0, mixed = false): string {
  const i = TURNS.indexOf(turns)
  if (i < 0 || k > 9) die(`no ${turns}-turn fixture #${k} (turns: ${TURNS.join(', ')}; at most 10 of each)`)
  const stamp = `2026-${mixed ? 10 : 11}-${20 + k}T1${i}-00-00-000Z`
  const have = readdirSync(sessions).find(f => f.startsWith(`${stamp}_`) && f.endsWith('.jsonl'))
  if (have) return join(sessions, have)
  const gen = Bun.spawnSync(['bun', join(import.meta.dir, 'gen-session.ts'), String(turns), sessions, stamp, workspace, `perf ${turns} turns${mixed ? ' mixed' : ''}${k ? ` #${k}` : ''}`, ...(mixed ? ['mixed'] : [])])
  if (!gen.success) die(`gen-session ${turns}: ${gen.stderr.toString()}`)
  console.log(`fixture: ${gen.stdout.toString().trim()}`)
  return gen.stdout.toString().split(' ')[0]!
}

/** `sweep`: a repository with 300 committed files, each changed since, for the Git view
 *  (plans/W25-performance.md §3.4). Made once. */
function repoFixture(): string {
  const repo = join(base, 'repo')
  if (existsSync(join(repo, '.git'))) return repo
  mkdirSync(join(repo, 'src'), { recursive: true })
  const write = (edit: string) => {
    for (let i = 0; i < 300; i++) writeFileSync(join(repo, 'src', `f${i}.ts`), Array.from({ length: 40 }, (_, l) => `export const v${l} = ${l} // file ${i} ${edit}\n`).join(''))
  }
  const git = (...a: string[]) => Bun.spawnSync(['git', '-c', 'user.name=perf', '-c', 'user.email=perf@example.com', ...a], { cwd: repo })
  git('init', '-q', '-b', 'main')
  write('one')
  git('add', '.')
  git('commit', '-qm', 'Fixture')
  write('two')
  console.log(`fixture: a repository with 300 changed files in ${repo}`)
  return repo
}

/** `@r1`: a real conversation the user picked (W25.D3), copied into the perf store by hand as
 *  `2026-09-20T10-00-00-000Z_<id>.jsonl` with its `cwd` set to the workspace, and deleted after. */
function realFixture(): string {
  const have = readdirSync(sessions).find(f => f.startsWith('2026-09-20T10-00-00-000Z_') && f.endsWith('.jsonl'))
  return have ? join(sessions, have) : die(`no real conversation copied into ${sessions}`)
}

/** Runs with an omp store of their own, so no other run lists their sessions: `startup-N` (N
 *  small sessions in one workspace) and `home-N` (N projects of 20 sessions each, QoL1 P2). */
const ownStore = (workload: string) => /^(startup|home)-(\d+)$/.exec(workload)
const storeOf = (kind: string, n: number) => ({ agent: join(base, `${kind}-${n}`, 'agent'), workspace: join(base, `${kind}-${n}`, 'workspace') })
async function startupFixtures(n: number): Promise<void> {
  const store = storeOf('startup', n)
  const dir = sessionsOf(store.agent, store.workspace)
  mkdirSync(dir, { recursive: true })
  mkdirSync(store.workspace, { recursive: true })
  const have = readdirSync(dir).filter(f => f.endsWith('.jsonl')).length
  // Ten minutes apart, so they sort by activity like a long-used workspace.
  const t0 = Date.parse('2026-10-01T00:00:00Z')
  for (let i = have; i < n; i++) {
    const start = t0 + i * 600_000
    await generate({ turns: 3, small: true, dir, stamp: new Date(start).toISOString().replace(/[:.]/g, '-'), cwd: store.workspace, title: `perf session ${i}`, start })
  }
  if (have < n) console.log(`fixture: ${n - have} small sessions in ${dir}`)
}
/** `home-N`: N project folders under the store's workspace, 20 small sessions each, spread over
 *  the last twelve weeks (from when the fixture is made) so the activity strips have something. */
async function homeFixtures(n: number): Promise<void> {
  const store = storeOf('home', n)
  const made = join(store.workspace, '.made')
  if (existsSync(made)) return
  const t0 = Date.now()
  for (let i = 0; i < n; i++) {
    const cwd = join(store.workspace, `project-${String(i).padStart(2, '0')}`)
    const dir = sessionsOf(store.agent, cwd)
    mkdirSync(cwd, { recursive: true })
    mkdirSync(dir, { recursive: true })
    for (let k = 0; k < 20; k++) {
      const start = t0 - (((i * 7 + k * 5) % 84) * 86_400_000 + k * 60_000)
      await generate({ turns: 3, small: true, dir, stamp: new Date(start).toISOString().replace(/[:.]/g, '-'), cwd, title: `project ${i} session ${k}`, start })
    }
  }
  await Bun.write(made, '')
  console.log(`fixture: ${n} projects of 20 sessions in ${store.workspace}`)
}

type Run = { name: string, open?: { cwd: string, file?: string }, preset: string, off: string[], markdown?: boolean, trace?: boolean, workload: string, seconds: number, files?: string[], workspace?: string }
/** Seconds per workload; the scroll runs' limit applies to each half (up, then back down). */
const SECONDS: Record<string, number> = { 'scroll-read': 40, 'scroll-fast': 120, 'scroll-jump': 30, 'scroll-hand': 20 }
const secondsOf = (workload: string) =>
  workload === 'soak' || workload === 'soak-fast' ? soakMinutes * 60 : SECONDS[workload] ?? seconds ?? (workload.startsWith('idle-cpu') ? 30 : ['idle', 'open', 'resize'].includes(workload) ? 15 : 20)
const run = (spec: string, opt: { suffix?: string, preset?: string, off?: string[] } = {}): Run => {
  const [workload, t = ''] = spec.split(/@(?=[tmr]\d)/) as [string, string?]
  const turns = Number(t.slice(1))
  const mixed = t.startsWith('m')
  const own = ownStore(workload)
  const tabs = /^tabs-(\d+)$/.exec(workload)
  return {
    name: spec + (opt.suffix ?? ''),
    // t0: a new, empty session in the workspace (a stream needs a session to feed). Runs with a
    // store of their own open nothing.
    open: own || workload === 'recovery' ? undefined : workload === 'sweep' ? { cwd: repoFixture() } : t.startsWith('r') ? { cwd: workspace, file: realFixture() } : turns ? { cwd: workspace, file: fixture(turns, 0, mixed) } : { cwd: workspace },
    preset: opt.preset ?? DEFAULT_SETTINGS.appearance.layout,
    off: opt.off ?? [],
    workload,
    seconds: secondsOf(workload),
    ...(tabs && { files: Array.from({ length: Number(tabs[1]) - 1 }, (_, k) => fixture(turns, k + 1)) }),
    ...(workload === 'recovery' && { workspace, files: [2, 40, 200].map(n => fixture(n)) }),
    ...(own && { workspace: storeOf(own[1]!, Number(own[2])).workspace }),
  }
}
const quick = ['open@t40', 'open@t200', 'prose-200@t0', 'prose-200@t40', 'prose-200@t200', 'type@t200', 'type-during-stream@t40', 'scroll@t200', 'idle@t40']
const full = [
  ...quick,
  'prose-50@t40', 'prose-1000@t40', 'long-reply@t0', 'code-5000@t0', 'table-200@t0', 'thinking@t40', 'tools-200@t40', 'bash-1mb@t40', 'agents-8@t40', 'agents-32@t40', 'open@t1000', 'prose-200@t1000',
  'tabs-8@t40', 'paste-50k@t40', 'slash-menu@t40', 'overlays@t40', 'resize@t40', 'artifact-pages@t40', 'artifact-open@t200', 'artifact-stream@t40', 'startup-5000@t0', 'home-60@t0',
]
// `.default` is the default preset with nothing off, the baseline for both the switches and the presets.
const paint = (spec: string) => [
  run(spec, { suffix: '.default' }),
  ...['blur', 'field', 'rim', 'fade', 'layer', 'acts', 'chat'].map(s => run(spec, { suffix: `.off-${s}`, off: [s] })),
  ...LAYOUTS.filter(l => l.value !== DEFAULT_SETTINGS.appearance.layout).map(l => run(spec, { suffix: `.${l.value}`, preset: l.value })),
]
const suites: Record<string, () => Run[]> = {
  quick: () => quick.map(s => run(s)),
  full: () => full.map(s => run(s)),
  paint: () => ['prose-200@t40', 'type@t40', 'scroll@t200'].flatMap(paint),
  soak: () => [run('soak@t40')],
  // plans/W25-performance.md §3.2: scrolling back through a long conversation.
  scroll: () => ['scroll-read@t200', 'scroll-fast@t200', 'scroll-jump@t200', 'scroll-read@t1000', 'scroll-fast@t1000', 'scroll-jump@t1000', 'scroll-read@m200', 'scroll-fast@m200'].map(s => run(s)),
  // plans/W25-performance.md §3.3, §3.4: the mixed history, and the views built since 6 December.
  since: () => ['open@m200', 'prose-200@m200', 'type@m200', 'sweep@t0'].map(s => run(s)),
}
const glob = args.only ? new Bun.Glob(args.only) : undefined
// `workload@tN[#preset][+switch…][~md|~plain][~trace]`, e.g. `idle-cpu@t200#technical`, `type@t200+chat`,
// `type@t200~md` (the Markdown composer on), `open@t40~trace` (each long frame broken down).
const adhoc = args.runs?.split(',').map((s) => {
  const [body, ...modes] = s.trim().split('~')
  if (modes.some(m => !['md', 'plain', 'trace'].includes(m)) || (modes.includes('md') && modes.includes('plain'))) die(`bad modes in ${s}`)
  const mode = modes.join('.')
  const [head, ...off] = body!.split('+')
  const [spec, preset] = head!.split('#')
  const r = run(spec!, { suffix: `${preset ? `.${preset}` : ''}${off.length ? `.off-${off.join('-')}` : ''}${mode ? `.${mode}` : ''}`, off, preset })
  if (modes.includes('md') || modes.includes('plain')) r.markdown = modes.includes('md')
  if (modes.includes('trace')) r.trace = true
  return r
})
const runs = (adhoc ?? (suites[args.suite!] ?? die(`--suite is ${Object.keys(suites).join(', ')}`))()).filter(r => !glob || glob.match(r.name))
if (!runs.length) die(`no run matches --only ${args.only}`)
if (new Set(runs.map(r => r.name)).size !== runs.length) die('duplicate report name; repeat with a new label')

// The artifact workloads (plans/ARTIFACTS.md A3, A5): the test pages go into the fixture
// session's artifact folder, where the app serves them from.
for (const r of runs) {
  if (!r.workload.startsWith('artifact-') || !r.open?.file) continue
  const dir = join(r.open.file.replace(/\.jsonl$/, ''), 'local/artifacts')
  mkdirSync(dir, { recursive: true })
  const pages = join(import.meta.dir, 'pages')
  for (const f of readdirSync(pages)) copyFileSync(join(pages, f), join(dir, f))
}

const out = join(repo, 'test/perf/results', label)
type Launch = { name: string, agent: string, runs: Run[], config: string }
const launches: Launch[] = [
  { name: label, agent, runs: runs.filter(r => !ownStore(r.workload)) },
  ...runs.flatMap((r) => {
    const own = ownStore(r.workload)
    return own ? [{ name: `${label}-${r.name}`, agent: storeOf(own[1]!, Number(own[2])).agent, runs: [r] }] : []
  }),
].filter(l => l.runs.length).map(l => ({ ...l, config: join(base, `config-${l.name}.json`) }))
for (const r of runs) {
  const own = ownStore(r.workload)
  if (own?.[1] === 'startup') await startupFixtures(Number(own[2]))
  if (own?.[1] === 'home') await homeFixtures(Number(own[2]))
}
for (const l of launches) {
  await Bun.write(l.config, JSON.stringify({ out, label, settleMs: 1500, runs: l.runs }, null, 2))
  console.log(`config: ${l.config} (${l.runs.length} runs)`)
}
if (args.dry) process.exit(0)

// The app takes omp's environment from a login shell (src-tauri/src/omp.rs); one that sets the
// variable itself would send the app to the user's own store.
{
  const shell = Bun.spawnSync([process.env.SHELL ?? '/bin/zsh', '-l', '-i', '-c', 'printf "\\nOMPI_PERF_AGENT=%s\\n" "$PI_CODING_AGENT_DIR"'], { env: { ...process.env, PI_CODING_AGENT_DIR: agent }, stdin: 'ignore', timeout: 15_000 })
  const seen = /OMPI_PERF_AGENT=(.*)/.exec(shell.stdout.toString())?.[1]
  if (seen !== agent) die(`the login shell sets PI_CODING_AGENT_DIR to ${seen}; refusing to run against that store`)
}

// Update bundles are signed with a key only release builds have (README, "Release").
const identity = JSON.stringify({ identifier: 'dev.ompi.perf', bundle: { createUpdaterArtifacts: false } })
// A production binary finds its resources (the bridge extension) only inside an .app bundle;
// run bare, Tauri's resource dir is an unknown path.
const bin = join(repo, 'src-tauri/target/debug/bundle/macos/ompi.app/Contents/MacOS/ompi')
const fingerprint = () => existsSync(bin) ? `${statSync(bin).size}:${statSync(bin).mtimeMs}` : ''
const prodMark = join(base, 'prod-build')
if (build === 'prod') {
  if (!args['no-build']) {
    const b = Bun.spawn(['bun', 'run', 'tauri', 'build', '--debug', '--bundles', 'app', '--config', identity], { cwd: repo, stdout: 'inherit', stderr: 'inherit' })
    if (await b.exited !== 0) die('tauri build failed')
    await Bun.write(prodMark, fingerprint())
  }
  else if (!existsSync(prodMark) || await Bun.file(prodMark).text() !== fingerprint()) {
    die(`${bin} is not the last prod build; run without --no-build`)
  }
}

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
// `--no-watch`: other edits in the repo must not restart the app mid-run.
const cmd = build === 'dev' ? ['bun', 'run', 'tauri', 'dev', '--no-watch', '--config', identity] : [bin]

type Proc = { pid: number, ppid: number, age: number, cpuS: number, rss: number, comm: string }
/** `[[dd-]hh:]mm:ss[.cc]` in seconds (ps's etime and time). */
const clock = (s: string) => {
  const [d, hms] = s.includes('-') ? s.split('-') as [string, string] : ['0', s]
  return Number(d) * 86400 + hms.split(':').reduce((a, x) => a * 60 + Number(x), 0)
}
// CPU as cumulative time (`time`), not ps's `pcpu`, which on macOS is a decaying average over up
// to a minute and smears one run into the next.
const ps = (): Proc[] => Bun.spawnSync(['ps', '-axo', 'pid=,ppid=,etime=,time=,rss=,comm=']).stdout.toString().split('\n').flatMap((line) => {
  const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\d+)\s+(.+)$/.exec(line)
  if (!m) return []
  return [{ pid: Number(m[1]), ppid: Number(m[2]), age: clock(m[3]!), cpuS: clock(m[4]!), rss: Number(m[5]), comm: basename(m[6]!) }]
})
const descendants = (all: Proc[], root: number) => {
  const found = all.filter(p => p.pid === root)
  for (let i = 0; i < found.length; i++) found.push(...all.filter(p => p.ppid === found[i]!.pid))
  return found
}

// Every process ever seen under the launcher: once it exits, survivors (the Nuxt dev server) are
// reparented to launchd and no longer found by walking the tree.
const spawned = new Set<number>()
let child: Subprocess | undefined
const killAll = (signal: NodeJS.Signals) => {
  if (child) for (const p of descendants(ps(), child.pid)) spawned.add(p.pid)
  for (const pid of spawned) {
    try {
      process.kill(pid, signal)
    }
    catch {
      // Already gone.
    }
  }
}
process.on('SIGINT', () => {
  killAll('SIGKILL')
  process.exit(130)
})

// The clock starts when the app process appears; a first dev build takes a while before that.
const LAUNCH_LIMIT = 15 * 60_000
/** `t` is wall-clock ms; `launch` indexes `launches`. */
type Sample = { t: number, launch: number, procs: { pid: number, role: string, cpuS: number, rssMB: number, footprintMB?: number }[] }

// Darwin's physical footprint (the MEM column in top) accounts for shared and compressed
// pages differently from RSS. Read both at the same cadence without pausing the renderer.
const libproc = process.platform === 'darwin' && dlopen('/usr/lib/libproc.dylib', {
  proc_pid_rusage: { args: ['i32', 'i32', 'ptr'], returns: 'i32' },
})
const usage = new BigUint64Array(12) // sys/resource.h: rusage_info_v0, ri_phys_footprint at byte 72
function footprint(pid: number) {
  if (libproc && libproc.symbols.proc_pid_rusage(pid, 0, usage) === 0) return Math.round(Number(usage[9]) / 2 ** 20)
}
const samples: Sample[] = []
let timedOut = false
const shells = ['zsh', 'bash', 'sh', 'fish', 'env']

/** Launch the app on one config, sample its processes each second until it quits. */
async function launch(l: Launch, index: number): Promise<number> {
  const env = { ...process.env, OMPI_PERF: l.config, PI_CODING_AGENT_DIR: l.agent }
  const proc = Bun.spawn(cmd, { cwd: repo, env, stdin: 'ignore', stdout: 'inherit', stderr: 'inherit' })
  child = proc
  const launchedAt = Date.now()
  const budget = l.runs.reduce((s, r) => s + r.seconds * 1000 + 120_000, 0)
  let appSeenAt: number | undefined
  const sampler = setInterval(() => {
    const now = Date.now()
    const all = ps()
    const tree = descendants(all, proc.pid)
    for (const p of tree) spawned.add(p.pid)
    const app = tree.find(p => p.comm === 'ompi')
    if (app && !appSeenAt) {
      appSeenAt = now
      // In front by default, as when in use; `--background` puts Finder in front instead.
      Bun.spawnSync(['osascript', '-e', args.background ? 'tell application "Finder" to activate' : `tell application "System Events" to set frontmost of (first process whose unix id is ${app.pid}) to true`])
    }
    if (!timedOut && (appSeenAt ? now - appSeenAt > budget : now - launchedAt > LAUNCH_LIMIT)) {
      timedOut = true
      console.error(`perf: timed out after ${Math.round((now - launchedAt) / 1000)} s; stopping the app`)
      killAll('SIGTERM')
      setTimeout(() => killAll('SIGKILL'), 3000)
    }
    if (!app) return
    // WebKit's processes are launchd's children, not the app's: take the ones started since launch.
    // ponytail: another WebKit app opening a page mid-run is counted too; check proc.json's pids.
    const since = (now - launchedAt) / 1000 + 1
    const webkit = all.filter(p => p.age <= since && (p.comm === 'com.apple.WebKit.WebContent' || p.comm === 'com.apple.WebKit.GPU'))
    const procs = [
      { p: app, role: 'app' },
      ...webkit.map(p => ({ p, role: p.comm.endsWith('GPU') ? 'gpu' : 'webcontent' })),
      ...descendants(all, app.pid).filter(p => p !== app && !shells.includes(p.comm)).map(p => ({ p, role: 'omp' })),
    ]
    samples.push({ t: now, launch: index, procs: procs.map(({ p, role }) => ({
      pid: p.pid, role, cpuS: p.cpuS, rssMB: Math.round(p.rss / 1024), footprintMB: footprint(p.pid),
    })) })
  }, 1000)
  const code = await proc.exited
  clearInterval(sampler)
  killAll('SIGTERM')
  return code
}

const codes: number[] = []
for (const [i, l] of launches.entries()) {
  if (launches.length > 1) console.log(`launch ${i + 1}/${launches.length}: ${l.name} (${l.runs.length} runs)`)
  codes.push(await launch(l, i))
  if (timedOut) break
}

const ROLES = ['app', 'webcontent', 'gpu', 'omp']
/** CPU % per role between two samples: CPU time used by its processes over wall time. A process
 *  missing from the first sample started in between and counts from zero. */
function cpuBetween(a: Sample, b: Sample): Record<string, number> {
  const wall = (b.t - a.t) / 1000
  const out: Record<string, number> = {}
  for (const role of ROLES) {
    const used = b.procs.filter(p => p.role === role).reduce((s, p) => s + p.cpuS - (a.procs.find(q => q.pid === p.pid)?.cpuS ?? 0), 0)
    out[role] = wall > 0 ? Math.round((1000 * used) / wall) / 10 : 0
  }
  return out
}
const rssOf = (s: Sample, role: string) => s.procs.filter(p => p.role === role).reduce((a, p) => a + p.rssMB, 0)
/** Per launch: CPU % over the whole launch, the highest one-second CPU, and peak RSS, by role. */
const summary: Record<string, Record<string, { cpuAvg: number, cpuMax: number, rssMaxMB: number }>> = {}
for (const [i, l] of launches.entries()) {
  const mine = samples.filter(s => s.launch === i)
  const steps = mine.slice(1).map((s, k) => cpuBetween(mine[k]!, s))
  const roles: (typeof summary)[string] = {}
  for (const role of ROLES) {
    const rss = mine.map(s => rssOf(s, role))
    if (!rss.some(Boolean)) continue
    roles[role] = { cpuAvg: mine.length > 1 ? cpuBetween(mine[0]!, mine.at(-1)!)[role]! : 0, cpuMax: Math.max(0, ...steps.map(x => x[role]!)), rssMaxMB: Math.max(...rss) }
  }
  summary[l.name] = roles
}
await Bun.write(join(out, 'proc.json'), JSON.stringify({ label, build, summary, samples }, null, 2))
const within = (wall?: { start: number, end: number }) => wall ? samples.filter(s => s.t >= wall.start && s.t <= wall.end) : []
/** CPU % per role over one run's workload, from the samples inside its wall-clock window. */
function runCpu(wall?: { start: number, end: number }): string {
  const inside = within(wall)
  if (inside.length < 2) return ''
  const c = cpuBetween(inside[0]!, inside.at(-1)!)
  return ROLES.map(r => c[r]).join(' / ')
}
// Don't attribute other apps' memory to this window when more than one WebContent PID appears.
function webFootprint(sample: Sample) {
  const web = sample.procs.filter(p => p.role === 'webcontent')
  return web.length === 1 ? web[0]!.footprintMB : undefined
}
const webRss = (s: Sample) => rssOf(s, 'webcontent')
function peak(inside: Sample[], read: (s: Sample) => number | undefined) {
  let max: number | undefined
  for (const sample of inside) {
    const mb = read(sample)
    if (mb !== undefined && (max === undefined || mb > max)) max = mb
  }
  return max
}
/** WebKit content RSS over one run's window (MB), for the soak: start, end, peak, growth. */
function rssOver(wall?: { start: number, end: number }) {
  const inside = within(wall)
  if (inside.length < 2) return undefined
  const mb = inside.map(s => rssOf(s, 'webcontent'))
  const minutes = (inside.at(-1)!.t - inside[0]!.t) / 60_000
  const growthMB = mb.at(-1)! - mb[0]!
  return { startMB: mb[0]!, endMB: mb.at(-1)!, peakMB: Math.max(...mb), growthMB, perMinuteMB: Math.round((10 * growthMB) / minutes) / 10, series: inside.map((s, k) => [Math.round((s.t - inside[0]!.t) / 1000), mb[k]!]) }
}

type Report = {
  fps: number
  frames: { count: number, p50: number, p95: number, max: number, over33: number }
  input?: { p95: number }
  open?: { firstContentMs: number, settledMs: number }
  dom: { nodes: number }
  updates: Record<string, number>
  wall?: { start: number, end: number }
  focused?: boolean
  focusChanged?: boolean
  detail?: Record<string, unknown> & { soak?: {
    cycles: { at: number, ended: number, focused: boolean, p95: number, nodes: number, repliesRemaining: number, controlsRemaining: number }[]
    domStart: number
    domEnd: number
  } }
}
const f = (n: number | undefined) => n === undefined ? '' : n.toFixed(1)
/** A workload's own measures in a few words: latencies as p95, counts and flags as they are. */
const notes = (d: Record<string, unknown> = {}) => Object.entries(d).flatMap(([k, v]) => {
  if (typeof v === 'number') return [`${k} ${Math.round(v)}`]
  if (typeof v === 'boolean') return [`${k} ${v}`]
  if (v && typeof v === 'object' && 'p95' in v && typeof v.p95 === 'number') return [`${k} p95 ${f(v.p95)}`]
  return []
}).join(', ')
const rows = [
  '| run | fps | p50 | p95 | max frame | %>33ms | input p95 | open first / settled | DOM nodes | CPU % app / web / gpu / omp | web MB peak | notes | top updates |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
]
const soaks: string[] = []
let failed = 0
for (const r of runs) {
  const path = join(out, `${r.name}.json`)
  const file = Bun.file(path)
  if (!await file.exists()) {
    failed++
    rows.push(`| ${r.name} | missing | | | | | | | | | | | |`)
    continue
  }
  const j: Report & { error?: string } = await file.json()
  const busy = j.detail?.busySwitch as { pass: boolean } | undefined
  const web = new Set(within(j.wall).flatMap(s => s.procs.filter(p => p.role === 'webcontent').map(p => p.pid)))
  if (!j.error) {
    if (j.focusChanged || j.focused === !!args.background) j.error = 'unexpected window focus'
    else if (web.size > 1) j.error = 'mixed WebContent processes'
    else if (j.detail?.scrollPass === false || j.detail?.reachedTop === false || j.detail?.returnedToEnd === false) j.error = 'scroll check failed'
    else if (busy && !busy.pass) j.error = 'busy tab restoration failed'
  }
  if (j.error) {
    failed++
    rows.push(`| ${r.name} | error: ${j.error} | | | | | | | | | | | |`)
    continue
  }
  const top = Object.entries(j.updates ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ${v}`).join(', ')
  const open = j.open ? `${Math.round(j.open.firstContentMs)} / ${Math.round(j.open.settledMs)}` : ''
  const over = j.frames.count ? f((100 * j.frames.over33) / j.frames.count) : ''
  const cpu = `${runCpu(j.wall)}${j.focused === false ? ' (unfocused)' : ''}`
  rows.push(`| ${r.name} | ${f(j.fps)} | ${f(j.frames.p50)} | ${f(j.frames.p95)} | ${f(j.frames.max)} | ${over} | ${f(j.input?.p95)} | ${open} | ${j.dom?.nodes ?? ''} | ${cpu} | ${peak(within(j.wall), webRss) ?? ''} | ${notes(j.detail)} | ${top} |`)
  const soak = j.detail?.soak
  if (soak) {
    // The probe can't see process memory: the runner's samples add it to the report.
    const rss = rssOver(j.wall)
    const c = soak.cycles
    // Match the stream and idle phases to their actual boundaries, not the planned durations.
    const cycles = c.map((cycle, i) => {
      const stream = within({ start: cycle.at, end: cycle.ended })
      const idle = within({ start: cycle.ended, end: c[i + 1]?.at ?? j.wall!.end }).at(-1)
      return {
        ...cycle,
        streamPeakMB: peak(stream, webRss),
        streamPeakFootprintMB: peak(stream, webFootprint),
        idleMB: idle && webRss(idle),
        idleFootprintMB: idle && webFootprint(idle),
      }
    })
    await Bun.write(path, JSON.stringify({ ...j, rss, detail: { ...j.detail, soak: { ...soak, cycles } } }, null, 2))
    soaks.push(`${r.name}: ${c.length} cycles, focused at ${c.filter(x => x.focused).length} rests; frame p95 first / last ${f(c[0]?.p95)} / ${f(c.at(-1)?.p95)} ms; DOM nodes ${soak.domStart} → ${soak.domEnd}`
      + `; uncollected reply wrappers / controls after each rest: ${c.map(x => `${x.repliesRemaining}/${x.controlsRemaining}`).join(', ')}`
      + (rss ? `; WebContent RSS ${rss.startMB} → ${rss.endMB} MB, peak ${rss.peakMB}, growth ${rss.growthMB} MB (${rss.perMinuteMB} MB/min); after each rest: ${cycles.map(x => x.idleMB ?? '–').join(', ')} MB` : '')
      + `; physical footprint after each rest: ${cycles.map(x => x.idleFootprintMB ?? '–').join(', ')} MB`)
  }
}
console.log(`\n${label} (${build}), app exited ${codes.join(', ')}${timedOut ? ' after a timeout' : ''}: ${out}\n`)
console.log(rows.join('\n'))
if (soaks.length) console.log(`\n${soaks.join('\n')}`)
// The hostile page calls `perf_report` with a guessed invoke key: had Rust run it, this exists.
const guessed = runs.some(r => r.workload === 'artifact-pages') && existsSync(join(out, 'artifact-guessed-key.json'))
if (guessed) console.log('\nFAIL: an artifact page ran an app command with a guessed invoke key (artifact-guessed-key.json).')
console.log(`\nprocesses: ${JSON.stringify(summary)}`)
process.exit(timedOut || failed || guessed ? 1 : 0)
