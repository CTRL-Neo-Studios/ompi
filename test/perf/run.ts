// Performance runs in the Tauri window (plans/PERFORMANCE.md M0, M1, M2).
//
//   bun test/perf/run.ts --build dev|prod [--label L] [--suite quick|full|paint] [--only GLOB]
//                        [--cwd REPO] [--no-build] [--dry]
//
// Writes a run config, launches the app once with `OMPI_PERF` pointing at it and waits for the
// page's probe to report every run and quit (src-tauri/src/perf.rs). Reports land in
// test/perf/results/<label>/, with CPU and memory samples in proc.json; a summary table follows.
//
// Isolation: omp gets its own agent folder ($TMPDIR/ompi-perf/agent) and the app its own
// identifier (dev.ompi.perf), so the user's sessions, settings and app data are never touched.
// Fixture sessions are generated there once and reused; delete that folder after changing
// gen-session.ts. `--dry` only writes fixtures and the config; `--no-build` (prod) reuses the
// last prod build. `prod` is `tauri build --debug`: production frontend, debug Rust.
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const { values: args } = parseArgs({
  options: {
    'build': { type: 'string', default: 'dev' },
    'label': { type: 'string' },
    'suite': { type: 'string', default: 'quick' },
    'only': { type: 'string' },
    // Ad-hoc runs instead of a suite: `idle@t200,type@t200+chat` (after `+`: kill-switches).
    'runs': { type: 'string' },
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

const base = join(tmpdir(), 'ompi-perf')
const agent = join(base, 'agent')
// Not canonicalised (as in src-tauri/src/e2e.rs): on macOS that adds `/private`, which omp leaves out.
const workspace = join(base, 'workspace')
// omp names the folder of a cwd under the temp folder `-tmp-<path below it, slashes as dashes>`.
const sessions = join(agent, 'sessions', `-tmp-${relative(tmpdir(), workspace).replaceAll('/', '-')}`)
mkdirSync(sessions, { recursive: true })
mkdirSync(workspace, { recursive: true })

// One file per history length, found again by its timestamp prefix.
const fixtures: Record<number, string> = {}
for (const [i, turns] of [40, 200, 1000].entries()) {
  const stamp = `2026-11-20T1${i}-00-00-000Z`
  const have = readdirSync(sessions).find(f => f.startsWith(`${stamp}_`) && f.endsWith('.jsonl'))
  if (have) {
    fixtures[turns] = join(sessions, have)
    continue
  }
  const gen = Bun.spawnSync(['bun', join(import.meta.dir, 'gen-session.ts'), String(turns), sessions, stamp, workspace, `perf ${turns} turns`])
  if (!gen.success) die(`gen-session ${turns}: ${gen.stderr.toString()}`)
  console.log(`fixture: ${gen.stdout.toString().trim()}`)
  fixtures[turns] = gen.stdout.toString().split(' ')[0]!
}

type Run = { name: string, open?: { cwd: string, file: string }, preset: string, off: string[], workload: string, seconds: number }
const run = (spec: string, opt: { suffix?: string, preset?: string, off?: string[] } = {}): Run => {
  const [workload, t] = spec.split('@t') as [string, string]
  const turns = Number(t)
  return {
    name: spec + (opt.suffix ?? ''),
    // t0: a new, empty session in the workspace (a stream needs a session to feed).
    open: turns ? { cwd: workspace, file: fixtures[turns] ?? die(`no ${turns}-turn fixture`) } : { cwd: workspace },
    preset: opt.preset ?? 'default',
    off: opt.off ?? [],
    workload,
    seconds: workload === 'idle' || workload === 'open' ? 15 : workload.startsWith('idle-cpu') ? 30 : 20,
  }
}
const quick = ['open@t40', 'open@t200', 'prose-200@t0', 'prose-200@t40', 'prose-200@t200', 'type@t200', 'type-during-stream@t40', 'scroll@t200', 'idle@t40']
const full = [...quick, 'prose-50@t40', 'prose-1000@t40', 'long-reply@t0', 'code-5000@t0', 'table-200@t0', 'thinking@t40', 'tools-200@t40', 'bash-1mb@t40', 'agents-8@t40', 'agents-32@t40', 'open@t1000', 'prose-200@t1000']
// `.default` is the default preset with nothing off, the baseline for both the switches and the presets.
const paint = (spec: string) => [
  run(spec, { suffix: '.default' }),
  ...['blur', 'field', 'rim', 'fade', 'layer', 'acts', 'chat'].map(s => run(spec, { suffix: `.off-${s}`, off: [s] })),
  ...['technical', 'minimal'].map(p => run(spec, { suffix: `.${p}`, preset: p })),
]
const suites: Record<string, () => Run[]> = {
  quick: () => quick.map(s => run(s)),
  full: () => full.map(s => run(s)),
  paint: () => ['prose-200@t40', 'type@t40', 'scroll@t200'].flatMap(paint),
}
const glob = args.only ? new Bun.Glob(args.only) : undefined
// `workload@tN[#preset][+switch…]`, e.g. `idle-cpu@t200#technical`, `type@t200+chat`.
const adhoc = args.runs?.split(',').map((s) => {
  const [head, ...off] = s.trim().split('+')
  const [spec, preset] = head!.split('#')
  return run(spec!, { suffix: `${preset ? `.${preset}` : ''}${off.length ? `.off-${off.join('-')}` : ''}`, off, preset })
})
const runs = (adhoc ?? (suites[args.suite!] ?? die(`--suite is ${Object.keys(suites).join(', ')}`))()).filter(r => !glob || glob.match(r.name))
if (!runs.length) die(`no run matches --only ${args.only}`)

const out = join(repo, 'test/perf/results', label)
const configPath = join(base, `config-${label}.json`)
await Bun.write(configPath, JSON.stringify({ out, label, settleMs: 1500, runs }, null, 2))
console.log(`config: ${configPath} (${runs.length} runs)`)
if (args.dry) process.exit(0)

const env = { ...process.env, OMPI_PERF: configPath, PI_CODING_AGENT_DIR: agent }
// The app takes omp's environment from a login shell (src-tauri/src/omp.rs); one that sets the
// variable itself would send the app to the user's own store.
{
  const shell = Bun.spawnSync([process.env.SHELL ?? '/bin/zsh', '-l', '-i', '-c', 'printf "\\nOMPI_PERF_AGENT=%s\\n" "$PI_CODING_AGENT_DIR"'], { env, stdin: 'ignore', timeout: 15_000 })
  const seen = /OMPI_PERF_AGENT=(.*)/.exec(shell.stdout.toString())?.[1]
  if (seen !== agent) die(`the login shell sets PI_CODING_AGENT_DIR to ${seen}; refusing to run against that store`)
}

const identity = JSON.stringify({ identifier: 'dev.ompi.perf' })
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
const child = Bun.spawn(cmd, { cwd: repo, env, stdin: 'ignore', stdout: 'inherit', stderr: 'inherit' })
const launchedAt = Date.now()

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
const killAll = (signal: NodeJS.Signals) => {
  for (const p of descendants(ps(), child.pid)) spawned.add(p.pid)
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
const budget = runs.reduce((s, r) => s + r.seconds * 1000 + 120_000, 0)
type Sample = { t: number, procs: { pid: number, role: string, cpuS: number, rssMB: number }[] }
const samples: Sample[] = []
let appSeenAt: number | undefined
let timedOut = false
const shells = ['zsh', 'bash', 'sh', 'fish', 'env']
const sampler = setInterval(() => {
  const now = Date.now()
  const all = ps()
  const tree = descendants(all, child.pid)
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
  samples.push({ t: now - launchedAt, procs: procs.map(({ p, role }) => ({ pid: p.pid, role, cpuS: p.cpuS, rssMB: Math.round(p.rss / 1024) })) })
}, 1000)

const code = await child.exited
clearInterval(sampler)
killAll('SIGTERM')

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
const summary: Record<string, { cpuAvg: number, cpuMax: number, rssMaxMB: number }> = {}
const steps = samples.slice(1).map((s, i) => cpuBetween(samples[i]!, s))
for (const role of ROLES) {
  const rss = samples.map(s => s.procs.filter(p => p.role === role).reduce((a, p) => a + p.rssMB, 0))
  if (!rss.some(Boolean)) continue
  const cpu = steps.map(x => x[role]!)
  summary[role] = { cpuAvg: samples.length > 1 ? cpuBetween(samples[0]!, samples.at(-1)!)[role]! : 0, cpuMax: Math.max(0, ...cpu), rssMaxMB: Math.max(...rss) }
}
await Bun.write(join(out, 'proc.json'), JSON.stringify({ label, build, summary, samples }, null, 2))
/** CPU % per role over one run's workload, from the samples inside its wall-clock window. */
function runCpu(wall?: { start: number, end: number }): string {
  const inside = wall ? samples.filter(s => launchedAt + s.t >= wall.start && launchedAt + s.t <= wall.end) : []
  if (inside.length < 2) return ''
  const c = cpuBetween(inside[0]!, inside.at(-1)!)
  return ROLES.map(r => c[r]).join(' / ')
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
}
const f = (n: number | undefined) => n === undefined ? '' : n.toFixed(1)
const rows = [
  '| run | fps | p50 | p95 | max frame | %>33ms | input p95 | open first / settled | DOM nodes | CPU % app / web / gpu / omp | top updates |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
]
let missing = 0
for (const r of runs) {
  const file = Bun.file(join(out, `${r.name}.json`))
  if (!await file.exists()) {
    missing++
    rows.push(`| ${r.name} | missing | | | | | | | | | |`)
    continue
  }
  const j: Report & { error?: string } = await file.json()
  if (j.error) {
    missing++
    rows.push(`| ${r.name} | error: ${j.error} | | | | | | | | | |`)
    continue
  }
  const top = Object.entries(j.updates ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ${v}`).join(', ')
  const open = j.open ? `${Math.round(j.open.firstContentMs)} / ${Math.round(j.open.settledMs)}` : ''
  const over = j.frames.count ? f((100 * j.frames.over33) / j.frames.count) : ''
  const cpu = `${runCpu(j.wall)}${j.focused === false ? ' (unfocused)' : ''}`
  rows.push(`| ${r.name} | ${f(j.fps)} | ${f(j.frames.p50)} | ${f(j.frames.p95)} | ${f(j.frames.max)} | ${over} | ${f(j.input?.p95)} | ${open} | ${j.dom?.nodes ?? ''} | ${cpu} | ${top} |`)
}
console.log(`\n${label} (${build}), app exited ${code}${timedOut ? ' after a timeout' : ''}: ${out}\n`)
console.log(rows.join('\n'))
console.log(`\nprocesses: ${JSON.stringify(summary)}`)
process.exit(timedOut || missing ? 1 : 0)
