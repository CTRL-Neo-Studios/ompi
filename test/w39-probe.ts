// Throwaway W39.0 probe: deleted after the run.
import { cpSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { BRIDGE, startOmp } from './omp-rpc'

const t0 = Date.now()
const at = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`
const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'w39-cwd-')))
mkdirSync(join(cwd, '.omp'))
writeFileSync(join(cwd, '.omp/config.yml'), 'task:\n  maxRecursionDepth: 2\n')
const keep = realpathSync(mkdtempSync(join(tmpdir(), 'w39-keep-')))
const omp = await startOmp({ model: 'haiku', extensions: [BRIDGE], cwd })
let file = ''
try {
  await omp.request({ type: 'set_subagent_subscription', level: 'progress' })
  await omp.request({ type: 'prompt', message: 'Call the task tool once, starting one agent (agent type "task", id Outer). Its assignment MUST say: "You MUST call the task tool yourself to start one scout agent (id Inner) that runs `ls -a` and reports the count. Do not run ls yourself. Wait for Inner, then reply with its count." Wait for Outer, then reply with the number only.' })
  await omp.waitFor(f => f.type === 'agent_end', 280_000)
  const life = omp.frames.filter((f: any) => f.type === 'subagent_lifecycle').map((f: any) => `${f.payload.id}:${f.payload.status}:${f.payload.parentToolCallId?.slice(-6) ?? '-'}`)
  console.log(at(), 'lifecycle', [...new Set(life)].join(' | '))
  const prog = omp.frames.filter((f: any) => f.type === 'subagent_progress').map((f: any) => f.payload.progress.id)
  console.log(at(), 'progress ids', [...new Set(prog)].join(','))
  console.log(at(), 'agents', JSON.stringify((await omp.bridge('agents') as any).agents?.map((a: any) => [a.id, a.kind, a.parentId, a.status])))
  const st: any = await omp.request({ type: 'get_state' })
  file = st.data?.sessionFile
  cpSync(dirname(file), keep, { recursive: true })
}
catch (e) { console.log(at(), 'FAILED', e) }
finally { await omp.close() }

if (file) {
  const again = await startOmp({ model: 'haiku', extensions: [BRIDGE], cwd, args: ['--resume', join(keep, basename(file))] })
  try {
    await Bun.sleep(4000)
    console.log(at(), 'after resume agents', JSON.stringify((await again.bridge('agents') as any).agents?.map((a: any) => [a.id, a.kind, a.parentId, a.status])))
    await again.request({ type: 'set_subagent_subscription', level: 'progress' })
    const from = again.frames.length
    console.log(at(), 'message Outer', JSON.stringify(await again.bridge('agents.message', { id: 'Outer', message: 'Reply with exactly: back again' }).catch(e => String(e))))
    await Bun.sleep(20_000)
    console.log(at(), 'frames', [...new Set(again.frames.slice(from).filter((f: any) => f.type === 'subagent_lifecycle' || f.type === 'subagent_progress').map((f: any) => `${f.type.slice(9)}:${f.payload.id ?? f.payload.progress?.id}:${f.payload.status ?? f.payload.progress?.status}`))].join(' | '))
    console.log(at(), 'agents', JSON.stringify((await again.bridge('agents') as any).agents?.map((a: any) => [a.id, a.status])))
  }
  catch (e) { console.log(at(), 'FAILED 2', e) }
  finally { await again.close() }
}
