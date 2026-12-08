// Contract tests: the omp installed on this machine still speaks the protocol ompi relies on.
// Opt-in, because they need a real omp and a model it can start with (no prompt is sent to
// the model):
//
//   OMPI_CONTRACT=1 bun test test/contract.test.ts
//   OMPI_CONTRACT=1 OMPI_CONTRACT_MODEL=ollama/gemma4:latest OMPI_OMP=/path/to/omp bun test test/contract.test.ts
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { parseFrame } from '../app/utils/omp/frames'
import { Inventory } from '../app/utils/omp/inventory'
import { KeyProviders } from '../app/utils/omp/accounts'
import { EntriesPage, SessionState, SlashCommand, parseEntries } from '../app/utils/omp/schema'
import { labels } from '../app/utils/omp/transcript'
import { SessionStats, StatsReport, UsageReport } from '../app/utils/omp/usage'
import { BRIDGE, type OmpProcess, startOmp } from './omp-rpc'

const enabled = !!process.env.OMPI_CONTRACT
const MIN = [19, 4, 0]

describe.skipIf(!enabled)('contract with the installed omp', () => {
  let omp: OmpProcess
  const data = async (command: Record<string, unknown>) => {
    const r = await omp.request(command)
    expect(r).toMatchObject({ type: 'response', command: command.type, success: true })
    return r.data
  }

  beforeAll(async () => {
    const bin = process.env.OMPI_OMP ?? 'omp'
    const version = (await Bun.$`${bin} --version`.text()).trim().replace(/^omp\//, '')
    const parts = version.split(/[.-]/).slice(0, 3).map(Number)
    const supported = parts[0]! > MIN[0]! || (parts[0] === MIN[0] && (parts[1]! > MIN[1]! || (parts[1] === MIN[1] && parts[2]! >= MIN[2]!)))
    if (!supported) throw new Error(`omp ${version} is older than ompi's minimum ${MIN.join('.')}`)
    omp = await startOmp({ omp: bin, model: process.env.OMPI_CONTRACT_MODEL ?? 'ollama/gemma4:latest', extensions: [BRIDGE] })
  }, 90_000)

  afterAll(async () => {
    if (omp) expect(await omp.close()).toBe(0)
  }, 30_000)

  test('ready offers protocol v2 and frame limits', () => {
    expect(omp.ready).toMatchObject({ type: 'ready', supportedProtocolVersions: expect.arrayContaining([2]) })
    expect(omp.ready.maxFrameBytes).toBeNumber()
  })

  test('the handshake the host sends is accepted', async () => {
    expect(await data({ type: 'negotiate_protocol', protocolVersion: 2 })).toMatchObject({ protocolVersion: 2 })
    await data({ type: 'set_event_filter', events: null, messageUpdates: 'delta' })
    await data({ type: 'set_ask_dialog', enabled: true })
  })

  test('get_state, get_entries and get_available_commands parse with ompi\'s schemas', async () => {
    const state = SessionState.parse(await data({ type: 'get_state' }))
    expect(state.sessionFile).toBeString()
    const page = EntriesPage.parse(await data({ type: 'get_entries' }))
    expect(parseEntries(page.entries).length).toBeGreaterThan(0)
    z.object({ commands: z.array(SlashCommand) }).parse(await data({ type: 'get_available_commands' }))
  })

  test('set_label and navigate_tree are native', async () => {
    const first = parseEntries(EntriesPage.parse(await data({ type: 'get_entries' })).entries)[0]!
    await data({ type: 'set_label', entryId: first.id, label: 'contract' })
    const after = parseEntries(EntriesPage.parse(await data({ type: 'get_entries' })).entries)
    expect(labels(after).get(first.id)).toBe('contract')
    await data({ type: 'set_label', entryId: first.id })

    expect(await data({ type: 'navigate_tree', entryId: first.id })).toMatchObject({ cancelled: false })
    const missing = await omp.request({ type: 'navigate_tree', entryId: 'no-such-entry' })
    expect(missing).toMatchObject({ success: false })
  })

  test('the bridge loads and reports probed capabilities', async () => {
    const hello = await omp.bridge('hello')
    expect(hello).toMatchObject({ ok: true, version: 11, capabilities: { plan: true, editAssistant: true, context: true, modes: true, browser: true, jobs: true, inventory: true, keyProviders: true, memory: true }, plan: { enabled: false } })
    expect(hello.capabilities).not.toHaveProperty('goto')
    const breakdown = await omp.bridge('context')
    expect(breakdown).toMatchObject({ ok: true, contextWindow: expect.any(Number), usedTokens: expect.any(Number) })
    expect(breakdown).not.toHaveProperty('unavailable')
    expect(await omp.bridge('jobs')).toMatchObject({ ok: true, running: [], recent: [] })
    expect(await omp.bridge('jobs.cancel', { id: 'no-such-job' })).toMatchObject({ ok: false, error: 'no-such-job isn\'t running' })
    const inventory = await omp.bridge('inventory')
    expect(inventory.ok).toBe(true)
    // Each item's raw definition stays in omp; only what ompi shows crosses over.
    const items = inventory.items as object[]
    expect(Array.isArray(items)).toBe(true)
    expect(items.some(i => 'raw' in i)).toBe(false)
    expect(Inventory.parse(inventory).items.length).toBeGreaterThan(0)
    expect(Array.isArray(inventory.disabled)).toBe(true)
    const keys = KeyProviders.parse(await omp.bridge('keyProviders')).providers
    expect(keys.find(k => k.id === 'openai')?.env).toBe('OPENAI_API_KEY')
  })

  test('the bridge reports omp\'s memory and applies its settings by id', async () => {
    // Off here (a protocol host's default): applying `off` again touches no memory files.
    const status = await omp.bridge('memory.status')
    expect(status).toMatchObject({ ok: true, status: { backend: 'off', active: false } })
    expect((status.cacheDirs as string[]).map(d => d.split('/').pop())).toEqual(['fastembed', 'fastembed-runtime'])
    expect(await omp.bridge('memory.apply', { values: { 'memory.backend': 'off' } })).toMatchObject({ ok: true, status: { backend: 'off' } })
    expect(await omp.bridge('memory.apply', { values: { 'no.such.setting': 1 } })).toMatchObject({ ok: false, error: 'omp has no setting no.such.setting' })
    // What the Memory view calls; with memory off they answer without touching any memory files.
    expect(await omp.bridge('memory.search', { query: 'deploy' })).toMatchObject({ ok: true, result: { backend: 'off', count: 0, items: [] } })
    expect(await omp.bridge('memory.run', { verb: 'stats' })).toMatchObject({ ok: true, text: '' })
    expect(await omp.bridge('memory.files')).toMatchObject({ ok: true, files: [] })
    expect(await omp.bridge('memory.forget', { id: 'x' })).toMatchObject({ ok: false, error: 'omp\'s memory isn\'t running in this session' })
  })

  test('sidebar and usage sources answer with the shapes ompi parses', async () => {
    const stats = SessionStats.parse(await data({ type: 'get_session_stats' }))
    expect(stats.tokens).toMatchObject({ input: expect.any(Number), output: expect.any(Number) })
    expect(await data({ type: 'get_tree' })).toMatchObject({ tree: expect.any(Array) })
    expect(await omp.bridge('browser.tabs')).toMatchObject({ ok: true, tabs: expect.any(Array) })
    const history = StatsReport.parse(JSON.parse(await Bun.$`${process.env.OMPI_OMP ?? 'omp'} stats --json < /dev/null`.quiet().text()))
    expect(history.overall.totalRequests).toBeNumber()
    const usage = UsageReport.parse(JSON.parse(await Bun.$`${process.env.OMPI_OMP ?? 'omp'} usage --json < /dev/null`.text()))
    expect(usage.reports).toBeArray()
  }, 60_000)

  test('the bridge\'s plan mode round-trips', async () => {
    expect(await omp.bridge('plan.enter')).toMatchObject({ ok: true, plan: { enabled: true } })
    expect(await omp.bridge('plan.exit')).toMatchObject({ ok: true, plan: { enabled: false } })
  })

  test('every frame omp sent is one ompi can parse or deliberately ignores', () => {
    const routed = new Set(['response', 'agent_start', 'agent_end', 'message_update', 'session_settled', 'prompt_result', 'available_commands_update'])
    for (const f of omp.frames) {
      if (routed.has(String(f.type))) expect(parseFrame(f).type).toBe(String(f.type))
    }
  })
})
