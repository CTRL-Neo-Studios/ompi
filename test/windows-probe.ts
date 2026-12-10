// W27.0's probe (plans/W27-windows.md): what a real omp sends on this system, as it arrives.
// CI's Windows job runs it and keeps its output; nothing is asserted. It goes, or becomes
// W27.1's real-omp test.
//
//   bun test/windows-probe.ts > probe.json
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { BRIDGE, startOmp } from './omp-rpc'

const bin = process.env.OMPI_OMP ?? 'omp'
const out: Record<string, unknown> = { platform: process.platform, home: homedir(), bridge: BRIDGE, env: { HOME: process.env.HOME, PATH: !!process.env.PATH, Path: !!process.env.Path, SHELL: process.env.SHELL } }
const step = async (name: string, f: () => Promise<unknown>) => {
  try {
    out[name] = await f()
  }
  catch (e) {
    out[name] = { error: String(e) }
  }
}

await step('version', () => Bun.$`${bin} --version`.text())
await step('configPath', () => Bun.$`${bin} config path`.text())

try {
  const omp = await startOmp({ omp: bin, extensions: [BRIDGE] })
  out.cwd = omp.cwd
  out.cwdReal = realpathSync.native(omp.cwd)
  out.ready = omp.ready
  await step('negotiate', () => omp.request({ type: 'negotiate_protocol', protocolVersion: 2 }))
  await step('state', () => omp.request({ type: 'get_state' }))
  await step('hello', () => omp.bridge('hello'))
  await Bun.write(`${omp.cwd}/m/docs/guide.md`, '# guide\r\nline\r\n')
  await step('find', () => omp.bridge('files.find', { query: 'm/' }))
  await step('findGuide', () => omp.bridge('files.find', { query: 'guide' }))
  const git = (...args: string[]) => Bun.$`git -c user.name=t -c user.email=t@t -c init.defaultBranch=main -c commit.gpgsign=false ${args}`.cwd(omp.cwd).quiet()
  await step('gitInit', async () => {
    await git('init')
    await git('add', '.')
    await git('commit', '-m', 'base')
    await Bun.write(`${omp.cwd}/m/docs/guide.md`, '# GUIDE\r\nline\r\n')
    return 'ok'
  })
  await step('gitStatus', () => omp.bridge('git.status'))
  await step('gitDiff', () => omp.bridge('git.diff', { path: 'm/docs/guide.md', kind: 'modified' }))
  await step('worktrees', () => omp.bridge('git.worktrees'))
  await step('memoryFiles', () => omp.bridge('memory.files'))
  await step('inventory', async () => {
    const r = await omp.bridge('inventory') as { items?: { path?: string }[] }
    return r.items?.map(i => i.path).filter(Boolean).slice(0, 8)
  })
  out.frameTypes = [...new Set(omp.frames.map(f => String(f.type)))]
  out.close = await omp.close()
}
catch (e) {
  out.start = { error: String(e) }
  // What omp says when it doesn't start: its own words on stderr.
  const r = Bun.spawnSync([bin, '--mode', 'rpc-ui', '--offline', '--no-title', '-e', BRIDGE], { stdin: 'ignore', timeout: 20_000 })
  out.startAlone = { exit: r.exitCode, stdout: r.stdout.toString().slice(0, 4000), stderr: r.stderr.toString().slice(0, 4000) }
}

console.log(JSON.stringify(out, null, 2))
