// OMPI_CONTRACT=1 OMPI_OMP=/path/to/omp bun test test/w85-permissions-contract.test.ts
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { parseFrame } from '../app/utils/omp/frames'
import { approvalsByCall } from '../app/utils/omp/live'
import { approvalView, isApproval } from '../app/utils/omp/requests'
import { EntriesPage, parseEntries } from '../app/utils/omp/schema'
import { toolCallView } from '../app/utils/omp/tools'
import { buildItems, buildTree } from '../app/utils/omp/transcript'
import { BRIDGE, type OmpProcess, startOmp } from './omp-rpc'
import type { Frame } from './recording'

const bin = process.env.OMPI_OMP ?? 'omp'

describe.skipIf(!process.env.OMPI_CONTRACT)('omp 19.9.1 permissions', () => {
  let home: string, cwd: string, config: string, a: string, b: string
  let server: Bun.Server<unknown>
  let omp: OmpProcess
  let next: Frame | undefined
  let otherRequests: string[]
  const start = async (...args: string[]) => {
    omp = await startOmp({ omp: bin, model: 'openai/controlled', isolatedHome: home, cwd, extensions: [BRIDGE], args: ['--config', config, ...args] })
    expect(await omp.request({ type: 'negotiate_protocol', protocolVersion: 2 })).toMatchObject({ success: true })
  }
  beforeEach(async () => {
    home = realpathSync.native(mkdtempSync(join(tmpdir(), 'ompi-permissions-')))
    cwd = mkdtempSync(join(home, 'project-'))
    const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: home, USERPROFILE: home, PI_CODING_AGENT_DIR: join(home, 'agent') }
    const version = Bun.spawnSync([bin, '--version'], { cwd, env }).stdout.toString().trim()
    expect(Bun.semver.satisfies(version.replace(/^omp\//, ''), '>=19.9.1')).toBe(true)
    // omp permits a multi-file edit only in one repository. The workspace is a subfolder.
    expect(Bun.spawnSync(['git', 'init', '-q'], { cwd: home, env }).exitCode).toBe(0)
    a = join(home, 'one', 'a.txt')
    b = join(home, 'two', 'b.txt')
    await Bun.write(a, 'before\n')
    await Bun.write(b, 'before\n')
    next = undefined
    otherRequests = []
    server = Bun.serve({
      hostname: '127.0.0.1', port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname
        if (path === '/v1/models' && req.method === 'GET') return Response.json({ data: [] })
        if (path !== '/v1/chat/completions' || req.method !== 'POST') {
          otherRequests.push(path)
          return new Response(null, { status: 404 })
        }
        const call = next
        next = undefined
        const delta = call ? { role: 'assistant', tool_calls: [call] } : { role: 'assistant', content: 'Done' }
        const event = (delta: Frame, finish_reason: string | null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`
        return new Response(event(delta, null) + event({}, call ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
      },
    })
    // The provider name exposes the offline media prelude. All traffic goes to loopback.
    const model = { id: 'controlled', name: 'controlled', reasoning: false, input: ['text'], contextWindow: 65536, maxTokens: 2048 }
    const openai = { api: 'openai-completions', baseUrl: `http://127.0.0.1:${server.port}/v1`, apiKey: 'fixture', models: [model] }
    await Bun.write(join(home, 'agent/models.yml'), JSON.stringify({ providers: { openai } }))
    config = join(home, 'run-test.yml')
  })
  afterEach(async () => {
    await omp?.close()
    server?.stop(true)
    rmSync(home, { recursive: true, force: true })
  }, 20_000)

  const call = async (name: string, args: Frame) => {
    omp.frames.length = 0
    next = { index: 0, id: 'waiting', type: 'function', function: { name, arguments: JSON.stringify(args) } }
    expect(await omp.request({ type: 'prompt', message: 'test' })).toMatchObject({ success: true })
  }
  const edit = (...files: string[]) => call('edit', { input: files.map(file => `@@:open ${file}\n@@:find\nbefore\n@@:rep\nafter`).join('\n') })
  const select = async (previous?: string) => {
    const raw = await omp.waitFor(f => (f.method === 'select' && f.id !== previous) || f.type === 'tool_execution_end', 5000)
    const d = parseFrame(raw)
    if (d.type !== 'dialog' || !isApproval(d)) throw new Error(JSON.stringify(raw))
    return d
  }
  const answer = (id: string, value?: string) => omp.send({ type: 'extension_ui_response', id, ...(value ? { value } : { cancelled: true }) })
  const finish = async (count: number) => {
    await omp.waitFor(f => f.type === 'prompt_result' && f.agentInvoked === true, 5000)
    expect(omp.frames.filter(f => f.method === 'select')).toHaveLength(count)
    expect(omp.frames.filter(f => String(f.message).startsWith('ompi-approval:'))).toHaveLength(count)
    expect(omp.frames.filter(f => f.type === 'extension_error')).toEqual([])
  }

  test('extension reload keeps one guard; a denied second folder stops the edit and a retry remembers only the first', async () => {
    await Bun.write(config, JSON.stringify({ tools: { approvalMode: 'write' } }))
    await start()
    for (const message of ['/reload', '/reload keep']) {
      const reply = await omp.request({ type: 'prompt', message })
      expect(reply).toMatchObject({ success: true, data: { agentInvoked: false } })
      expect(await omp.bridge('hello')).toMatchObject({ ok: true })
    }
    const sibling = join(dirname(a), 'sibling.txt')
    await Bun.write(sibling, 'before\n')
    await edit(a, sibling, b)
    const first = await select()
    expect(approvalView(first).detail).toBe([a, sibling, b].join('\n'))
    expect(approvalView(first).why).toContain(dirname(a))
    answer(first.id, 'Allow this folder')
    const second = await select(first.id)
    expect(approvalView(second).why).toContain(dirname(b))
    answer(second.id, 'Deny')
    await finish(2)
    for (const path of [a, sibling, b]) expect(await Bun.file(path).text()).toBe('before\n')
    await edit(a, b)
    const retry = await select()
    expect(approvalView(retry).detail).toBe(b)
    answer(retry.id, 'Allow this folder')
    await finish(1)
    for (const path of [a, b]) expect(await Bun.file(path).text()).toBe('after\n')
    expect(await Bun.file(sibling).text()).toBe('before\n')
  }, 30_000)

  test('a session switch cancels a waiting guard, and a stale response cannot approve the next call', async () => {
    await Bun.write(config, JSON.stringify({ tools: { approvalMode: 'write' } }))
    await start()
    await edit(a, b)
    const old = await select()
    expect(await omp.request({ type: 'new_session' })).toMatchObject({ success: true, data: { cancelled: false } })
    expect(omp.frames.some(f => f.method === 'cancel' && f.targetId === old.id)).toBe(true)
    await edit(a, b)
    const current = await select()
    expect(current.id).not.toBe(old.id)
    answer(old.id, 'Switch to full access')
    answer(current.id, 'Allow this folder')
    const second = await select(current.id)
    answer(second.id)
    await finish(2)
    for (const path of [a, b]) expect(await Bun.file(path).text()).toBe('before\n')
  }, 30_000)

  test('additional roots are already covered; Plan mode cannot grant Full access', async () => {
    await Bun.write(config, JSON.stringify({ tools: { approvalMode: 'write' } }))
    await start()
    expect(await omp.bridge('project.set', { folders: [{ path: cwd }, { path: dirname(a) }] })).toMatchObject({ ok: true })
    expect(await omp.bridge('plan.enter')).toMatchObject({ ok: true })
    await edit(a, b)
    const guard = await select()
    expect(approvalView(guard).detail).toBe(b)
    expect(guard.options).not.toContain('Switch to full access')
    answer(guard.id, 'Allow this folder')
    await finish(1)
    for (const path of [a, b]) expect(await Bun.file(path).text()).toBe('before\n')
    expect(await omp.bridge('plan.exit')).toMatchObject({ ok: true })
    await call('write', { path: 'local://artifacts/example.txt', content: 'example' })
    await finish(0)
    expect(omp.frames.find(f => f.type === 'tool_execution_end')).toMatchObject({ isError: false })
  }, 30_000)

  test('a remembered file is narrow; after a move the old folder needs its own decision', async () => {
    await Bun.write(config, JSON.stringify({ tools: { approvalMode: 'always-ask-cached' } }))
    await start()
    const path = join(cwd, 'note.txt')
    await call('write', { path, content: 'first' })
    const first = await select()
    expect(approvalView(first).remember).toContainEqual(expect.objectContaining({ answer: 'Approve File' }))
    answer(first.id, 'Approve File')
    await finish(1)
    await call('write', { path, content: 'second' })
    await finish(0)
    expect((await Bun.file(path).text()).trim()).toBe('second')
    const dest = mkdtempSync(join(home, 'other-'))
    expect(await omp.request({ type: 'prompt', message: `/move ${dest}` })).toMatchObject({ success: true })
    await omp.waitFor(f => f.type === 'command_output', 5000)
    await call('write', { path, content: 'third' })
    const guard = await select()
    expect(approvalView(guard).detail).toBe(path)
    answer(first.id, 'Approve File')
    answer(guard.id, 'Deny')
    await finish(1)
    expect((await Bun.file(path).text()).trim()).toBe('second')
  }, 30_000)

  test('Full access permits both outside targets without a guard', async () => {
    await Bun.write(config, JSON.stringify({ tools: { approvalMode: 'yolo' } }))
    await start()
    await edit(a, b)
    await finish(0)
    for (const path of [a, b]) expect(await Bun.file(path).text()).toBe('after\n')
  }, 30_000)

  test('denied media is one nested decision and the failed cell stays on its eval row after reopening', async () => {
    await Bun.write(config, JSON.stringify({ tools: { approvalMode: 'write', approval: { eval: 'prompt', media: 'prompt' } } }))
    await start()
    expect(await omp.bridge('plan.enter')).toMatchObject({ ok: true })
    // Even a broken gate cannot generate anything: an empty prompt fails local validation.
    await call('eval', { language: 'js', code: 'await media.image.gen("", { model: "fixture/unavailable" })' })
    const outer = await select()
    expect(approvalView(outer).what).toBe('Run this code?')
    answer(outer.id, 'Approve')
    const media = await select(outer.id)
    expect(media.parentToolCallId).toBe('waiting')
    expect(approvalsByCall([media], [{ id: 'waiting', name: 'eval', status: 'running', args: {} }]).get('waiting')).toBe(media)
    const view = approvalView(media)
    expect(view.what).toBe('Allow media.image.gen?')
    expect(view.actions.map(a => a.answer)).toEqual(['Approve', 'Deny'])
    answer(media.id, 'Deny')
    await finish(2)
    expect(otherRequests).toEqual([])
    const file = (await omp.request({ type: 'get_state' })).data as Frame
    await omp.close()
    await start('--session', String(file.sessionFile))
    const page = EntriesPage.parse((await omp.request({ type: 'get_entries' })).data)
    const items = buildItems(buildTree(parseEntries(page.entries)), page.leafId)
    const row = items.flatMap(i => i.kind === 'assistant' ? i.parts : []).find(p => p.kind === 'tool')
    if (row?.kind !== 'tool') throw new Error('No saved eval row')
    expect(row.call.status).toBe('error')
    expect(toolCallView(row.call).output).toContain('denied by user: media')
  }, 30_000)
})
