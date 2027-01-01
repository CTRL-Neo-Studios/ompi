// The checks a turn ran (plans/W78-calmer-workspace.md §6): tests, linters, type checks and builds
// omp ran in the shell, and how each ended. Only what omp recorded: its trace of a call holds every
// command's own exit status, also inside a pipe or a chain, where the call's exit code is the last
// command's (`bun test | tail`). What can't be told (still running, stopped, run in the background)
// isn't said, and takes back what an earlier run of the same check said. Pure.
import { changesOf } from './insights'
import type { Item, ToolView } from './transcript'

export interface Check {
  /** As it was run, short: `bun test`, `bun test find.test.ts`. */
  name: string
  /** The whole command. */
  command: string
  ok: boolean
  /** Files other than documents changed after it ran. */
  stale: boolean
  /** The message that ran it, and the call. */
  entryId: string
  callId: string
}

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)

/** What a check covers: everything (no `targets`), some paths, or a part an option picks. */
interface Command { base: string, targets: string[], part: boolean, name: string }

/** A script or target whose name says it checks: `test`, `lint:css`, `ci:typecheck`. */
const SCRIPT = /^(?:[\w-]+:)*(?:tests?|lint|type-?check|types|tsc|checks?|build|verify|validate|(?:format|fmt)[:-]check)(?:[:-][\w:-]+)?$/
const LIVE = /watch|serve|dev|fix-only/
const checkScript = (s: string | undefined): s is string => !!s && SCRIPT.test(s) && !LIVE.test(s)

/** Tools that check whatever they're given. */
const TOOLS = new Set(['eslint', 'oxlint', 'tsc', 'vue-tsc', 'svelte-check', 'stylelint', 'vitest', 'jest', 'mocha', 'ava', 'pytest', 'mypy', 'pyright', 'rubocop', 'rspec', 'phpunit', 'phpstan', 'golangci-lint', 'shellcheck', 'actionlint'])
/** Tools that check with one of these subcommands. */
const SUBCOMMANDS: Record<string, string[]> = {
  cargo: ['test', 'check', 'clippy', 'build', 'nextest'],
  go: ['test', 'vet', 'build'],
  deno: ['test', 'check', 'lint'],
  swift: ['test', 'build'],
  dotnet: ['test', 'build'],
  ruff: ['check'],
  biome: ['check', 'lint', 'ci'],
  playwright: ['test'],
  cypress: ['run'],
  nuxt: ['typecheck', 'build'],
  nuxi: ['typecheck', 'build'],
  vite: ['build'],
  next: ['build', 'lint'],
  tauri: ['build'],
}
/** Runners whose targets are named by the project. */
const TARGETS = new Set(['make', 'just', 'gradle', 'gradlew', 'mvn', 'mvnw', 'rake', 'turbo'])
const SCRIPT_RUNNERS = new Set(['bun', 'npm', 'pnpm', 'yarn'])
/** Run these and nothing was checked. */
const NOTHING = /^(?:--help|-h|--version|-V|--watch(?:All)?|--init|--print-config|--showConfig|--list|--listTests|--listFilesOnly|--collect-only|--dry-run|--no-run)$/
/** Options that don't change what a check covers. Any other means a part of it. */
const PLAIN = /^(?:-q|--quiet|-s|--silent|-v+|--verbose|--fix|--color(?:=.*)?|--no-color|--colors|--pretty(?:=.*)?|--reporter=.*|--bail(?:=.*)?|--cache|--no-cache|--max-warnings=.*|--noEmit|--no-fail-fast|--all-targets|--all-features|--workspace|--all|--offline|--locked|--frozen|--run|--bun)$/

/** `args` without the options before the first word. `takes`: options followed by a value. */
function afterOptions(args: string[], takes: RegExp): string[] {
  let i = 0
  while (args[i]?.startsWith('-')) i += takes.test(args[i]!) ? 2 : 1
  return args.slice(i)
}

function commandOf(argv: string[]): Command | undefined {
  const bin = argv[0]?.split(/[\\/]/).at(-1)?.replace(/\.(?:exe|cmd|bat)$/i, '')
  const args = argv.slice(1)
  if (!bin) return
  if (bin === 'timeout' || bin === 'gtimeout') return commandOf(afterOptions(args, /^-[ks]$/).slice(1))
  if (bin === 'time' || bin === 'nohup' || bin === 'command') return commandOf(afterOptions(args, /^$/))
  if (bin === 'nice') return commandOf(afterOptions(args, /^-n$/))
  if (bin === 'env') return commandOf(args.filter((a, i) => i >= args.findIndex(x => !x.includes('=') && !x.startsWith('-')) && !!a))
  if (bin === 'bunx' || bin === 'npx' || bin === 'pnpx') return commandOf(afterOptions(args, /^(?:-p|--package)$/))
  if (bin === 'uv' || bin === 'poetry' || bin === 'pipenv') return args[0] === 'run' ? commandOf(afterOptions(args.slice(1), /^--(?:with|package|directory)$/)) : undefined
  if (/^python[\d.]*$/.test(bin)) return args[0] === '-m' ? commandOf(args.slice(1)) : undefined
  if (SCRIPT_RUNNERS.has(bin)) {
    // `--filter app test` and the like pick a package: a part of the project.
    const rest = afterOptions(args, /^(?:-w|--workspace|-F|--filter|-C|--dir|--cwd|--prefix)$/)
    const picked = args.slice(0, args.length - rest.length).some(a => !PLAIN.test(a))
    const [sub, ...more] = rest
    if (sub === 'exec' || sub === 'x' || sub === 'dlx') return commandOf(afterOptions(more, /^$/))
    const script = sub === 'run' || sub === 'run-script' ? afterOptions(more, /^$/)[0] : undefined
    // `bun build` bundles a file; the project's script is `bun run build`.
    if (script === undefined ? !checkScript(sub) || (bin === 'bun' && sub === 'build') : !checkScript(script)) return
    return scope(script === undefined ? `${bin} ${sub}` : `${bin} run ${script}`, script === undefined ? more : more.slice(more.indexOf(script) + 1), picked)
  }
  if (TARGETS.has(bin)) {
    const words = args.filter(a => !a.startsWith('-') && a !== 'run')
    const target = words.find(checkScript)
    return target ? scope(`${bin} ${target}`, args.filter(a => a !== target && a !== 'run')) : undefined
  }
  if (Object.hasOwn(SUBCOMMANDS, bin)) {
    const rest = args[0]?.startsWith('+') ? args.slice(1) : args
    return SUBCOMMANDS[bin]!.includes(rest[0]!) ? scope(`${bin} ${rest[0]}`, rest.slice(1)) : undefined
  }
  if (bin === 'prettier') return args.some(a => a === '--check' || a === '-c') ? scope('prettier --check', args.filter(a => a !== '--check' && a !== '-c')) : undefined
  if (!TOOLS.has(bin)) return
  return scope(bin, bin === 'vitest' && args[0] === 'run' ? args.slice(1) : args)
}

function scope(base: string, args: string[], part = false): Command | undefined {
  // `-v` alone is a tool's version, except where it means verbose.
  if (args.some(a => NOTHING.test(a)) || (args.length === 1 && args[0] === '-v' && TOOLS.has(base) && base !== 'pytest')) return
  const paths = (list: string[]) => {
    const words = list.filter(a => !a.startsWith('-')).map(a => a.replace(/^\.\/(?=.)/, '').replace(/(?<=.)\/$/, ''))
    // `.` is everything here, as saying nothing is.
    return words.includes('.') || words.includes('...') ? [] : words
  }
  const option = args.findIndex(a => a.startsWith('-') && a !== '--' && !PLAIN.test(a))
  part ||= option >= 0
  // A word after an option may be its value, so it isn't named.
  const named = paths(option < 0 ? args : args.slice(0, option))
  const what = named.length > 2 ? `(${named.length} paths)` : named.map(p => p.split(/[\\/]/).at(-1)).join(' ') || (part ? '(part)' : '')
  return { base, targets: paths(args), part, name: `${base} ${what}`.trim() }
}

/** `later` checked everything `earlier` did, so its outcome is the one that counts. */
function covers(later: Run, earlier: Run): boolean {
  if (later.dir !== earlier.dir || later.base !== earlier.base) return false
  if (!later.part && !later.targets.length) return true
  // `$f` reads the same and may not be.
  if (/[$`]/.test(earlier.command)) return false
  return later.command === earlier.command || (!later.part && earlier.targets.length > 0 && earlier.targets.every(t => later.targets.some(l => t === l || t.startsWith(`${l}/`))))
}

// shortcut: a site built from Markdown can break on these; ask the project what it builds if that comes up.
const DOCUMENT = /\.(?:md|markdown|txt|rst)$/i

/** One run of a check. `ok` undefined: how it ended isn't known. */
interface Run extends Command { dir: string, command: string, ok: boolean | undefined, edits: number, entryId: string, callId: string }
type Found = Pick<Run, 'dir' | 'command' | 'ok'> & Command

/** Stopped, not found or not allowed to run: the check said nothing. */
const outcome = (status: unknown): boolean | undefined =>
  typeof status !== 'number' || status === 124 || status === 126 || status === 127 || status > 128 ? undefined : status === 0

/** The words of a trace's command. omp writes `argv` only where it isn't what the script says;
 *  otherwise they are the script's, by their place in it (in bytes), less a redirect's file. */
function argvOf(node: Rec, index: number, nodes: unknown[], at: unknown, script: Uint8Array): string[] {
  if (Array.isArray(node.argv)) return node.argv.map(String)
  if (typeof at !== 'number' || typeof node.lo !== 'number') return []
  const text = (from: number, to: number) => new TextDecoder().decode(script.subarray(at + from, at + to))
  const words: string[] = []
  let end = node.lo
  for (const w of nodes) {
    if (!isRec(w) || w.k !== 'word' || w.p !== index || typeof w.lo !== 'number' || typeof w.hi !== 'number') continue
    if (!/[<>]/.test(text(end, w.lo))) words.push(text(w.lo, w.hi).replace(/^(['"])(.*)\1$/s, '$2'))
    end = w.hi
  }
  return words
}

function runsOf(call: ToolView): Found[] {
  const details = call.result?.details
  const start = [call.args.cwd, details?.cwd].find(d => typeof d === 'string') as string | undefined ?? ''
  const trace = isRec(details?.trace) && details.trace.v === 1 && Array.isArray(details.trace.units) ? details.trace : undefined
  const out: Found[] = []
  const add = (argv: string[], dir: string, ok: boolean | undefined) => {
    const c = commandOf(argv)
    if (c) out.push({ ...c, dir, command: argv.join(' '), ok })
  }
  if (trace) {
    const script = new TextEncoder().encode(String(trace.script ?? ''))
    let dir = start
    for (const unit of trace.units as unknown[]) {
      if (!isRec(unit) || !Array.isArray(unit.nodes)) continue
      const nodes = unit.nodes as unknown[]
      for (const [i, n] of nodes.entries()) {
        if (!isRec(n) || n.k !== 'simple') continue
        const argv = argvOf(n, i, nodes, unit.at, script)
        // Two folders' runs of one check are two checks.
        // shortcut: a `cd` in a subshell counts for what follows it too, which only keeps runs apart; follow `subshell` nodes if that shows.
        if (argv[0] === 'cd') dir = `${dir}/${argv[1] ?? '~'}`
        // In a loop `st` is the last round's: passed if none failed, unknown if some did and it then passed.
        const ok = outcome(n.st)
        add(argv, dir, ok && Number(n.fails) > 0 ? undefined : ok)
      }
    }
    return out
  }
  // No trace (sent to the background, or an older omp): one plain command ends as the call did.
  const text = typeof call.args.command === 'string' ? call.args.command : ''
  const plain = !/[\n;&|<>$`(){}'"\\]/.test(text)
  const known = plain && call.status !== 'running' && !isRec(details?.async) && (call.status === 'done' || typeof details?.exitCode === 'number')
  for (const piece of text.split(/[\n;&|()]+/)) {
    const argv = piece.trim().split(/\s+/)
    while (/^\w+=/.test(argv[0] ?? '')) argv.shift()
    add(argv, start, known ? outcome(details?.exitCode ?? (call.status === 'done' ? 0 : 1)) : undefined)
  }
  return out
}

/** The checks these steps ran, failures first, then the newest. */
export function reviewChecks(steps: readonly Item[]): Check[] {
  let runs: Run[] = []
  let edits = 0
  for (const step of steps) {
    if (step.kind !== 'assistant') continue
    for (const part of step.parts) {
      if (part.kind !== 'tool') continue
      const { call } = part
      // A call's own changes (`eslint --fix`, a formatter before the tests) come before its checks.
      if (call.result && changesOf(call.name, call.result.details, call.args, call.status === 'error').some(c => !DOCUMENT.test(c.path))) edits++
      if (call.name !== 'bash') continue
      for (const found of runsOf(call)) {
        const run: Run = { ...found, edits, entryId: step.entryId, callId: call.id }
        runs = runs.filter(r => !covers(run, r))
        runs.push(run)
      }
    }
  }
  const ended = runs.filter(r => r.ok !== undefined)
  // A part that passed adds nothing to a whole that passed on the same files.
  const told = ended.filter(r => !r.ok || !ended.some(o => o !== r && o.ok && o.edits >= r.edits && covers(o, r)))
  const checks = told
    .reverse()
    .sort((a, b) => Number(a.ok) - Number(b.ok))
    .map((r): Check => ({ name: r.name, command: r.command, ok: r.ok!, stale: r.edits < edits, entryId: r.entryId, callId: r.callId }))
  // The same in another folder, or with other options, reads the same: the newest says it.
  return checks.filter((c, i) => checks.findIndex(o => o.name === c.name && o.ok === c.ok && o.stale === c.stale) === i)
}
