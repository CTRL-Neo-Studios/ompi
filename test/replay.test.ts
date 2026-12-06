// Recordings of real omp, fed through the front end's parsers and reducers.
import { describe, expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseFrame } from '../app/utils/omp/frames'
import { applyFrame, emptyLive } from '../app/utils/omp/live'
import { EntriesPage, SessionState, parseEntries } from '../app/utils/omp/schema'
import { buildItems, buildTree } from '../app/utils/omp/transcript'
import { type Frame, loadScenario, outputFrames } from './recording'

const dir = join(import.meta.dir, 'recordings')
const recordings = readdirSync(dir).filter(f => f.endsWith('.jsonl'))

const textOf = (parts: { kind: string, text?: string }[]) => parts.filter(p => p.kind === 'text').map(p => p.text).join('')

test('there is at least one recording', () => {
  expect(recordings.length).toBeGreaterThan(0)
})

describe.each(recordings)('%s', (name) => {
  const scenario = loadScenario(readFileSync(join(dir, name), 'utf8'))
  const frames = outputFrames(scenario)
  const reply = (command: string) => frames.find(f => f.type === 'response' && f.command === command) as Frame & { data: unknown }

  test('was recorded from a supported omp', () => {
    const [major, minor] = (scenario.meta.omp ?? '0.0').split('.').map(Number)
    expect(major! > 19 || (major === 19 && minor! >= 4)).toBe(true)
  })

  test('every frame parses, and streaming events are understood', () => {
    for (const f of frames) {
      const parsed = parseFrame(f)
      if (f.type === 'message_update' || f.type === 'tool_execution_start' || f.type === 'tool_execution_end') {
        expect(parsed.type).toBe(f.type as string)
      }
    }
  })

  test('get_state parses as SessionState', () => {
    const state = SessionState.parse(reply('get_state').data)
    expect(state.sessionId.length).toBeGreaterThan(0)
  })

  test('the live view and the persisted transcript agree on the reply', () => {
    let live = emptyLive()
    for (const f of frames) live = applyFrame(live, parseFrame(f)) ?? live
    const liveText = textOf(live.messages.at(-1)?.parts ?? [])
    expect(liveText.length).toBeGreaterThan(0)

    const end = frames.filter(f => f.type === 'message_end').at(-1) as { message: { role: string, content: { type: string, text?: string }[] } }
    expect(end.message.role).toBe('assistant')
    expect(liveText).toBe(end.message.content.filter(b => b.type === 'text').map(b => b.text).join(''))

    const page = EntriesPage.parse(reply('get_entries').data)
    const items = buildItems(buildTree(parseEntries(page.entries)), page.leafId)
    const last = items.at(-1)
    expect(last?.kind).toBe('assistant')
    expect(last?.kind === 'assistant' && textOf(last.parts)).toBe(liveText)
    expect(items.find(i => i.kind === 'user')).toBeDefined()
  })
})
