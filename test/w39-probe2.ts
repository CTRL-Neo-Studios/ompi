// Throwaway W39.0 probe: deleted after the run.
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BRIDGE, startOmp } from './omp-rpc'
const keep = '/var/folders/sm/_nldj7hn259dzj1ts0j8zn_80000gn/T//w39-keep-gwSoYA'
const file = join(keep, readdirSync(keep).find(f => f.endsWith('.jsonl'))!)
const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'w39-cwd-')))
mkdirSync(join(cwd, '.omp'))
writeFileSync(join(cwd, '.omp/config.yml'), 'task:\n  maxRecursionDepth: 2\n')
const t0 = Date.now()
const at = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`
const again = await startOmp({ model: 'haiku', extensions: [BRIDGE], cwd, args: ['--resume', file] })
try {
  await Bun.sleep(4000)
  console.log(at(), 'after resume agents', JSON.stringify((await again.bridge('agents') as any).agents?.map((a: any) => [a.id, a.kind, a.parentId, a.status])))
  await again.request({ type: 'set_subagent_subscription', level: 'progress' })
  const from = again.frames.length
  console.log(at(), 'message Outer', JSON.stringify(await again.bridge('agents.message', { id: 'Outer', message: 'Reply with exactly: back again' }).catch(e => String(e))))
  await Bun.sleep(20_000)
  console.log(at(), 'frames', [...new Set(again.frames.slice(from).filter((f: any) => f.type === 'subagent_lifecycle' || f.type === 'subagent_progress').map((f: any) => `${f.type.slice(9)}:${f.payload.id ?? f.payload.progress?.id}:${f.payload.status ?? f.payload.progress?.status}`))].join(' | '))
  console.log(at(), 'agents', JSON.stringify((await again.bridge('agents') as any).agents?.map((a: any) => [a.id, a.status])))
  const subs: any = await again.request({ type: 'get_subagents' })
  console.log(at(), 'get_subagents', JSON.stringify((subs.data?.subagents ?? []).map((s: any) => [s.id, s.status])))
}
catch (e) { console.log(at(), 'FAILED 2', e) }
finally { await again.close() }
