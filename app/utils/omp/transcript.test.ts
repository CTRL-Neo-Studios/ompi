// bun test app/utils/omp
import { describe, expect, test } from 'bun:test'
import { applyFrame, approvalsByCall, draftField, draftTail, emptyLive } from './live'
import { parseFrame } from './frames'
import { ProposeDetails, parseEntries } from './schema'
import type { Dialog } from './schema'
import { activePath, buildItems, buildTree, continueTarget, earlierItems, groupItems, labels, newestLeaf, pendingCalls, planModeOnPath, proposedPlanOnPath, rewindable, rewindPlan, stepPlace } from './transcript'
import { splitAttachments } from './mentions'
import { artifactAt, permissionKey, replyArtifacts } from './artifacts'
import type { Item, ToolView, Tree } from './transcript'

const msg = (id: string, parentId: string | null, role: string, content: unknown, extra: object = {}) => ({
  type: 'message',
  id,
  parentId,
  timestamp: 't',
  message: { role, content, model: 'm', provider: 'p', ...extra },
})

describe('transcript', () => {
  test('moves follow the original entry, not the next file with the same name and call id', () => {
    const create = (id: string, parent: string | null) => msg(id, parent, 'assistant', [{ type: 'toolCall', id: 'call_1', name: 'write', arguments: { path: 'local://artifacts/a.html' } }])
    const result = (id: string, parent: string, isError: boolean) => msg(id, parent, 'toolResult', [], { toolCallId: 'call_1', toolName: 'write', isError })
    const tree = buildTree(parseEntries([create('original', null), result('r1', 'original', false), create('second', 'r1'), result('r2', 'second', false), create('third', 'r2'), result('r3', 'third', true)]))
    const moves = [{ from: 'a.html', to: 'draft/a.html', calls: ['original'], at: 10 }, { from: 'draft', to: 'final', calls: ['original'], at: 20 }]
    expect(replyArtifacts(buildItems(tree, 'r3', undefined, moves)).map(t => [t.name, t.changes])).toEqual([['final/a.html', 1], ['a.html', 1]])
    expect(artifactAt('a.html', moves, 5)).toBe('final/a.html')
    expect(artifactAt('a.html', moves, 15)).toBe('a.html')
    expect(permissionKey('s', 'final/a.html', moves)).toBe('s#a.html')
    expect(permissionKey('s', 'a.html', moves)).not.toBe('s#a.html')
  })

  test('follows the active leaf and pairs tool results by id across a branch', () => {
    const entries = parseEntries([
      { type: 'model_change', id: 'm0', parentId: null, timestamp: 't', model: 'a/b' },
      msg('u1', 'm0', 'user', 'first'),
      msg('a1', 'u1', 'assistant', [{ type: 'toolCall', id: 'c1', name: 'read', arguments: { path: 'x' } }]),
      msg('r1', 'a1', 'toolResult', [{ type: 'text', text: 'ok' }], { toolCallId: 'c1', toolName: 'read', isError: false }),
      msg('u2', 'r1', 'user', 'old'),
      msg('u3', 'r1', 'user', 'edited'),
      msg('a3', 'u3', 'assistant', [{ type: 'text', text: 'answer' }]),
    ])
    const tree = buildTree(entries)
    const items = buildItems(tree, 'a3')
    expect(items.map(i => i.kind)).toEqual(['user', 'assistant', 'user', 'assistant'])
    const tool = items[1]!.kind === 'assistant' ? items[1]!.parts[0] : undefined
    expect(tool?.kind === 'tool' && tool.call.status).toBe('done')
    const edited = items[2]!
    expect(edited.kind === 'user' && [edited.text, edited.siblings.index, edited.siblings.count]).toEqual(['edited', 1, 2])
    expect(newestLeaf(tree, 'u2')).toBe('u2')
    expect(newestLeaf(tree, 'r1')).toBe('a3')
  })

  test('a reset is a durable, branch-local boundary even when older pages arrive later', () => {
    const rows = [
      msg('old', null, 'user', 'first'),
      msg('a', 'old', 'assistant', [{ type: 'toolCall', id: 'c', name: 'read', arguments: {} }]),
      { type: 'reset_boundary', id: 'clear', parentId: 'a', timestamp: 't', runtime: {} },
      msg('second', 'clear', 'user', 'second'),
      { type: 'reset_boundary', id: 'again', parentId: 'second', timestamp: 't' },
      msg('new', 'again', 'user', 'new'),
      msg('branch', 'a', 'user', 'before clear'),
    ]
    for (const from of [5, 4, 2, 0]) {
      const tree = buildTree(parseEntries(rows.slice(from)))
      const current = buildItems(tree, 'new')
      expect(current.map(i => i.entryId)).toEqual(from === 5 ? ['new'] : ['again', 'new'])
      expect(pendingCalls(current)).toEqual([])
      if (from <= 4) {
        const reset = tree.byId.get('again')!
        expect(earlierItems(tree, reset).map(i => i.entryId)).toEqual(['old', 'a', 'clear', 'second'].slice(from))
      }
    }
    const reopened = buildTree(parseEntries(rows))
    expect(buildItems(reopened, 'clear')).toMatchObject([{ kind: 'event', entryId: 'clear' }])
    expect(buildItems(reopened, 'branch').map(i => i.entryId)).toEqual(['old', 'a', 'branch'])
    expect(continueTarget(reopened, 'old')).toBe('a')
    expect(continueTarget(reopened, 'second')).toBeUndefined()
    expect(activePath(reopened, 'new', true).map(e => e.id)).toEqual(['again', 'new'])
  })

  test('resends behind per-turn hidden entries are still siblings', () => {
    // Real omp shape: each prompt gets its own custom_message before the user message, so the
    // two user messages have different direct parents but the same visible branch point.
    const entries = parseEntries([
      msg('u1', null, 'user', 'apple'),
      msg('a1', 'u1', 'assistant', [{ type: 'text', text: 'apple' }]),
      { type: 'custom_message', id: 'c1', parentId: 'a1', timestamp: 't', customType: 'xdev-mount-notice', content: 'x', display: false },
      msg('u2', 'c1', 'user', 'kiwi'),
      msg('a2', 'u2', 'assistant', [{ type: 'text', text: 'kiwi' }]),
      { type: 'custom_message', id: 'c2', parentId: 'a1', timestamp: 't', customType: 'xdev-mount-notice', content: 'x', display: false },
      msg('u3', 'c2', 'user', 'mango'),
      msg('a3', 'u3', 'assistant', [{ type: 'text', text: 'mango' }]),
    ])
    const items = buildItems(buildTree(entries), 'a3')
    const edited = items[2]!
    expect(edited.kind === 'user' && [edited.text, edited.siblings.index, edited.siblings.count, edited.siblings.ids]).toEqual(['mango', 1, 2, ['u2', 'u3']])
  })

  test('survives cycles, missing parents and unknown entry types', () => {
    const entries = parseEntries([
      { type: 'message', id: 'a', parentId: 'b', timestamp: 't', message: { role: 'user', content: 'x' } },
      { type: 'message', id: 'b', parentId: 'a', timestamp: 't', message: { role: 'user', content: 'y' } },
      { type: 'future_thing', id: 'f', parentId: 'missing', timestamp: 't', whatever: 1 },
      { garbage: true },
    ])
    expect(entries.length).toBe(3)
    const tree = buildTree(entries)
    expect(activePath(tree, 'a').length).toBe(2)
    expect(activePath(tree, 'f').map(e => e.id)).toEqual(['f'])
  })

  test('memories omp recalled into the first turn become one row that holds them', () => {
    const recall = (id: string, memories: unknown[]) => ({ type: 'custom', id, parentId: null, timestamp: 't', customType: 'memory_recall', data: { version: 1, scope: 's', text: '<memories>', memories, query: 'q' } })
    const items = buildItems(buildTree(parseEntries([
      recall('r', [{ id: 'm1', text: 'Ships on Fridays' }, { id: 'm2', text: 'Uses bun' }]),
      msg('u1', 'r', 'user', 'When do we ship?'),
      msg('a1', 'u1', 'assistant', [{ type: 'text', text: 'Friday' }]),
    ])), 'a1')
    expect(items[0]).toMatchObject({ kind: 'event', text: 'Started with 2 memories', memories: [{ id: 'm1', text: 'Ships on Fridays' }, { id: 'm2', text: 'Uses bun' }] })
    expect(items.map(i => i.kind)).toEqual(['event', 'user', 'assistant'])
    // Nothing recalled (another project, or recall failed): no row.
    expect(buildItems(buildTree(parseEntries([recall('r', []), msg('u1', 'r', 'user', 'hi')])), 'u1').map(i => i.kind)).toEqual(['user'])
  })

  test('a goal shows only its end, once; Plan mode off follows only Plan mode; advisor notes and Prewalk\'s handoff are rows', () => {
    const g = (status: string, used: number) => ({ goal: { id: 'g1', objective: 'o', status, tokensUsed: used, timeUsedSeconds: 60, createdAt: 1, updatedAt: 2 } })
    const entries = parseEntries([
      msg('u1', null, 'user', 'x'),
      { type: 'mode_change', id: 'm1', parentId: 'u1', timestamp: 't', mode: 'goal', data: g('active', 0) },
      { type: 'mode_change', id: 'm2', parentId: 'm1', timestamp: 't', mode: 'goal_paused', data: g('paused', 5000) },
      { type: 'mode_change', id: 'm3', parentId: 'm2', timestamp: 't', mode: 'goal', data: g('complete', 9000) },
      { type: 'mode_change', id: 'm4', parentId: 'm3', timestamp: 't', mode: 'goal', data: g('complete', 9000) },
      { type: 'mode_change', id: 'm5', parentId: 'm4', timestamp: 't', mode: 'none' },
      { type: 'custom_message', id: 'a1', parentId: 'm5', timestamp: 't', customType: 'advisor', content: '<advisory/>', display: true, details: { notes: [{ note: 'The index goes first.', severity: 'concern' }, { note: 'Typo', severity: 'nit', advisor: 'style' }] } },
      { type: 'model_change', id: 'p1', parentId: 'a1', timestamp: 't', model: 'anthropic/claude-haiku-4-5', role: 'prewalk' },
    ])
    const items = buildItems(buildTree(entries), 'p1')
    expect(items.map(i => (i.kind === 'event' ? i.text : i.kind))).toEqual(['user', 'Goal complete · 9k tokens · 1m', 'Advisor', 'Prewalk handed off to anthropic/claude-haiku-4-5 at the first edit'])
    expect(items[2]).toMatchObject({ advice: [{ severity: 'concern' }, { severity: 'nit', advisor: 'style' }] })
  })

  test('content dropped without a summary says what, and how much but for thinking; omp’s own quiet pruning says nothing', () => {
    const drop = (id: string, parentId: string, kinds: string[], marker?: object) => ({ type: 'custom', customType: 'shake-delta-v1', id, parentId, timestamp: 't', data: { at: 1, ops: kinds.map(kind => ({ kind, entryId: 'x' })), marker } })
    const marker = { method: 'shake', trigger: 'shake', tokensBefore: 76_407, tokensFreed: 35_820 }
    const entries = parseEntries([
      msg('u1', null, 'user', 'x'),
      drop('s1', 'u1', ['thinking', 'toolResult'], marker),
      drop('s2', 's1', ['thinking'], { ...marker, tokensBefore: 40_578, tokensFreed: 5400 }),
      drop('s3', 's2', ['images'], { ...marker, tokensFreed: 80_000 }),
      drop('s4', 's3', ['toolResult']),
    ])
    expect(buildItems(buildTree(entries), 's4').slice(1).map(i => i.kind === 'event' && i.text)).toEqual([
      'Dropped old tool output · 76.4k → 40.6k tokens · the model no longer sees it',
      'Dropped thinking · the model no longer sees it',
      'Dropped pictures · 76.4k → 0 tokens · the model no longer sees it',
    ])
  })

  test('compaction names its method and opens to its summary; fallbacks, rules and late problems are rows; a 429 marks the turn limited', () => {
    const entries = parseEntries([
      msg('u1', null, 'user', 'x'),
      msg('a1', 'u1', 'assistant', [{ type: 'text', text: 'hi' }]),
      { type: 'compaction', id: 'c1', parentId: 'a1', timestamp: 't', summary: '## Goal\nShip it', tokensBefore: 42_000, tokensAfter: 8000, method: 'snapcompact', firstKeptEntryId: '' },
      { type: 'model_change', id: 'f1', parentId: 'c1', timestamp: 't', model: 'anthropic/claude-sonnet', role: 'fallback', fallback: { from: 'anthropic/claude-opus', trigger: 'request-error', reason: 'rate limited' } },
      { type: 'model_change', id: 'f2', parentId: 'f1', timestamp: 't', model: 'anthropic/claude-opus', role: 'fallback' },
      { type: 'ttsr_injection', id: 't1', parentId: 'f2', timestamp: 't', injectedRules: ['no-console-log'] },
      { type: 'custom_message', id: 'l1', parentId: 't1', timestamp: 't', customType: 'lsp-late-diagnostic', content: '', display: true, details: { files: [{ path: 'a.ts', summary: '1 error', errored: true, messages: ['a.ts:3 error: x'] }] } },
      msg('a2', 'l1', 'assistant', [], { stopReason: 'error', errorMessage: 'Request failed', errorStatus: 429 }),
    ])
    const items = buildItems(buildTree(entries), 'a2')
    expect(items.map(i => (i.kind === 'event' ? i.text : i.kind))).toEqual([
      'user',
      'assistant',
      'Snapcompacted · 42k → 8k tokens · the model now sees a summary of what is above',
      'Switched to anthropic/claude-sonnet: rate limited',
      'Back on anthropic/claude-opus',
      'Rule applied: no-console-log · omp dropped the reply and tried again',
      'Problems in a.ts: 1 error',
      'assistant',
    ])
    expect(items[2]).toMatchObject({ more: { label: 'Read the summary', markdown: true } })
    expect(items[6]).toMatchObject({ more: { text: 'a.ts:3 error: x' } })
    expect(items[7]).toMatchObject({ limited: true })
    expect(items[1]).not.toHaveProperty('limited')
  })

  test('plan mode and labels follow the last entry on the path', () => {
    const entries = parseEntries([
      msg('u1', null, 'user', 'x'),
      { type: 'mode_change', id: 'p1', parentId: 'u1', timestamp: 't', mode: 'plan', data: { planFilePath: 'local://PLAN.md' } },
      { type: 'label', id: 'l1', parentId: 'p1', timestamp: 't', targetId: 'u1', label: 'start' },
      { type: 'label', id: 'l2', parentId: 'l1', timestamp: 't', targetId: 'u1' },
      { type: 'mode_change', id: 'p2', parentId: 'l2', timestamp: 't', mode: 'none' },
    ])
    const tree = buildTree(entries)
    expect(planModeOnPath(tree, 'l2')).toEqual({ enabled: true, planFilePath: 'local://PLAN.md' })
    expect(planModeOnPath(tree, 'p2')).toEqual({ enabled: false })
    expect(labels(entries).has('u1')).toBe(false)
  })

  test('the paperclip\'s files are the last paragraph of mentions; written ones stay in the text', () => {
    expect(splitAttachments('look at @"my docs/a b.txt" and @src/x.ts, thanks @bob\n\n@a.md @"b c.md"')).toEqual({
      text: 'look at @"my docs/a b.txt" and @src/x.ts, thanks @bob',
      files: ['a.md', 'b c.md'],
    })
    expect(splitAttachments('look at @a.md')).toEqual({ text: 'look at @a.md', files: [] })
    expect(splitAttachments('@a.md')).toEqual({ text: '', files: ['a.md'] })
  })

  test('omp\'s read of a message\'s mentions goes with it', () => {
    const entries = parseEntries([
      msg('u1', null, 'user', [{ type: 'text', text: 'look at @notes.txt and @big.txt' }]),
      { type: 'message', id: 'f1', parentId: 'u1', timestamp: 't', message: { role: 'fileMention', files: [
        { path: 'notes.txt', content: '[notes.txt#0127]\n1:one\n2:two', lineCount: 2 },
        { path: 'big.txt', content: '(skipped auto-read: too large, 6.0MB)', byteSize: 6291456, skippedReason: 'tooLarge' },
      ] } },
      msg('a1', 'f1', 'assistant', [{ type: 'text', text: 'ok' }]),
      msg('u2', 'a1', 'user', [{ type: 'text', text: 'and @notes.txt' }]),
    ])
    const items = buildItems(buildTree(entries), 'u2')
    expect(items.map(i => i.kind)).toEqual(['user', 'assistant', 'user'])
    expect(items[0]).toMatchObject({ text: 'look at @notes.txt and @big.txt', read: { 'notes.txt': { kind: 'file', lines: 2 }, 'big.txt': { kind: 'tooLarge' } } })
    // A message omp read nothing of (a steer) has no read.
    expect(items[2]!.kind === 'user' && items[2]!.read).toBeUndefined()
  })

  test('side steering is not an editable user command, with or without attached images', () => {
    const inject = { type: 'custom_message', customType: 'btw-inject', timestamp: 't' }
    const items = buildItems(buildTree(parseEntries([
      { ...inject, id: 's1', parentId: null, content: '/clear' },
      { ...inject, id: 's2', parentId: 's1', content: [{ type: 'text', text: 'Check this' }, { type: 'image', data: 'AA==', mimeType: 'image/png' }] },
    ])), 's2')
    expect(items).toMatchObject([{ kind: 'event', text: 'btw → main: /clear' }, { kind: 'event', text: 'btw → main: Check this' }])
  })

  test('audio attachments keep labels, not payloads, and skipped audio is not reported as read', () => {
    const audio = { type: 'audio', sourcePath: 'local://clip.mp3', mimeType: 'audio/mpeg', data: 'AA==' }
    const entries = parseEntries([
      msg('u1', null, 'user', [audio]),
      msg('u2', 'u1', 'user', '@voice.wav @failed.wav'),
      { type: 'message', id: 'f', parentId: 'u2', message: { role: 'fileMention', files: [
        { path: 'voice.wav', audio }, { path: 'failed.wav', skippedReason: 'binary' },
      ] } },
    ])
    expect(buildItems(buildTree(entries), 'f')).toMatchObject([
      { audio: [{ sourcePath: 'local://clip.mp3' }] },
      { read: { 'voice.wav': { kind: 'audio' }, 'failed.wav': { kind: 'binary' } } },
    ])
    expect(JSON.stringify(entries)).not.toContain(audio.data)
  })

  test('a saved wait still waiting names the jobs its agent started and hasn\'t seen end', () => {
    const bg = (id: string, jobId: string, command: string) => [
      msg(`a${id}`, null, 'assistant', [{ type: 'toolCall', id: `c${id}`, name: 'bash', arguments: { command } }]),
      msg(`r${id}`, `a${id}`, 'toolResult', [{ type: 'text', text: 'started' }], { toolCallId: `c${id}`, toolName: 'bash', isError: false, details: { async: { state: 'running', jobId, type: 'bash' } } }),
    ]
    const [a1, r1] = bg('1', 'j1', 'sleep 150')
    const [a2, r2] = bg('2', 'j2', 'bun test')
    const entries = parseEntries([
      { ...a1!, parentId: null }, r1!, { ...a2!, parentId: 'r1' }, r2!,
      // A first wait reported j2 done; the second, still waiting, waits on j1 alone.
      msg('a3', 'r2', 'assistant', [{ type: 'toolCall', id: 'c3', name: 'wait', arguments: {} }]),
      msg('r3', 'a3', 'toolResult', [], { toolCallId: 'c3', toolName: 'wait', isError: false, details: { op: 'wait', jobs: [{ id: 'j1', status: 'running' }, { id: 'j2', status: 'completed' }] } }),
      msg('a4', 'r3', 'assistant', [{ type: 'toolCall', id: 'c4', name: 'wait', arguments: {} }]),
    ])
    const calls = buildItems(buildTree(entries), 'a4').flatMap(i => (i.kind === 'assistant' ? i.parts : [])).flatMap(p => (p.kind === 'tool' ? [p.call] : []))
    expect(calls.map(c => [c.name, c.status, c.waitsOn])).toEqual([['bash', 'done', undefined], ['bash', 'done', undefined], ['wait', 'done', undefined], ['wait', 'running', ['sleep 150']]])
  })

  test('a move of the session\'s folder is a row naming where it went', () => {
    const entries = parseEntries([
      msg('u1', null, 'user', [{ type: 'text', text: 'hi' }]),
      { type: 'custom_message', id: 'm1', parentId: 'u1', timestamp: 't', customType: 'session-move', content: 'moved', display: true, details: { fromCwd: '/p', cwd: '/w/x-1' } },
    ])
    expect(buildItems(buildTree(entries), 'm1').at(-1)).toMatchObject({ kind: 'event', text: 'Moved to /w/x-1', folder: '/w/x-1' })
  })

  test('only a cut-short shell row’s own numeric log ID counts, never a path printed in output', () => {
    const output = 'preview\\n[raw output: local://2.log]'
    for (const [id, truncated, expected] of [['0', true, '0'], ['1', false, undefined], ['../2', true, undefined], [undefined, true, undefined]] as const) {
      const entries = parseEntries([msg('run', null, 'bashExecution', undefined, { command: 'echo', output, truncated, meta: { truncation: { artifactId: id } } })])
      const row = buildItems(buildTree(entries), 'run')[0]
      expect(row).toMatchObject({ kind: 'event', shell: { output, truncated, artifactId: expected } })
    }
  })

  test('a !cmd the user ran through omp is a row with its command, output and how it ended', () => {
    const entries = parseEntries([
      msg('u1', null, 'user', [{ type: 'text', text: 'hi' }]),
      msg('b1', 'u1', 'bashExecution', undefined, { command: 'exit 3', output: 'red\n', exitCode: 3, cancelled: false, truncated: false }),
      msg('b2', 'b1', 'bashExecution', undefined, { command: 'echo quiet', output: 'quiet\n', exitCode: 0, cancelled: false, truncated: false, excludeFromContext: true }),
    ])
    expect(buildItems(buildTree(entries), 'b2').slice(1)).toMatchObject([
      { kind: 'event', entryId: 'b1', text: 'exit 3', shell: { output: 'red\n', exitCode: 3, excluded: false } },
      { kind: 'event', entryId: 'b2', text: 'echo quiet', shell: { exitCode: 0, excluded: true } },
    ])
  })

  test('the bridge\'s note that the user edited artifacts is a row, whatever message it rode on', () => {
    const note = (id: string, parentId: string, customType: string, details?: object) => ({ type: 'custom_message', id, parentId, timestamp: 't', customType, content: 'note', display: false, details })
    const entries = parseEntries([
      msg('u1', null, 'user', [{ type: 'text', text: 'hi' }]),
      note('n1', 'u1', 'ompi-edited', { edited: ['theme-notes.md', 'prices.csv'] }),
      note('n2', 'n1', 'ompi-artifacts', { edited: ['theme-notes.md'] }),
      // The bridge's other messages, without edits, show nothing.
      note('n3', 'n2', 'ompi-mode'),
    ])
    expect(buildItems(buildTree(entries), 'n3').filter(i => i.kind === 'event').map(i => i.kind === 'event' && i.text)).toEqual(['You edited Theme notes, Prices', 'You edited Theme notes'])
  })

  test('live turn accumulates deltas per content block and tracks tools', () => {
    let live = emptyLive()
    const frames = [
      { type: 'message_update', messageId: 'm1', message: { role: 'assistant' }, assistantMessageEvent: { type: 'thinking_delta', contentIndex: 0, delta: 'hm' } },
      { type: 'message_update', messageId: 'm1', message: { role: 'assistant' }, assistantMessageEvent: { type: 'text_delta', contentIndex: 1, delta: 'Hel' } },
      { type: 'message_update', messageId: 'm1', message: { role: 'assistant' }, assistantMessageEvent: { type: 'text_delta', contentIndex: 1, delta: 'lo' } },
      { type: 'tool_execution_start', toolCallId: 'c1', toolName: 'bash', args: { command: 'ls' } },
      { type: 'tool_execution_end', toolCallId: 'c1', toolName: 'bash', result: { content: [{ type: 'text', text: 'a' }] }, isError: true },
    ]
    for (const f of frames) live = applyFrame(live, parseFrame(f)) ?? live
    const parts = live.messages[0]!.parts
    const describe = (p: (typeof parts)[number]) => (p.kind === 'tool' ? `tool:${p.call.status}` : p.kind === 'image' ? 'image' : `${p.kind}:${p.text}`)
    expect(parts.map(describe)).toEqual(['thinking:hm', 'text:Hello', 'tool:error'])
  })

  test('a write shows while the model writes it, then runs in the same place', () => {
    // omp's shape: every `toolcall_*` event carries the message so far; its arguments lag, so
    // only the deltas tell the content.
    const partial = { role: 'assistant', content: [{ type: 'text', text: 'Here' }, { type: 'toolCall', id: 'w1', name: 'write', arguments: { path: 'local://art' } }] }
    const tc = (type: string, delta?: string) => ({ type: 'message_update', messageId: 'm1', assistantMessageEvent: { type, contentIndex: 1, delta, partial } })
    let live = emptyLive()
    const frames = [
      { type: 'message_update', messageId: 'm1', assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'Here' } },
      tc('toolcall_start'),
      tc('toolcall_delta', '{"path": "local://arti'),
      tc('toolcall_delta', 'facts/a.html", "content": "<p>caf\\u00'),
      tc('toolcall_delta', 'e9</p>\\n<p>\\"two\\"\\'),
    ]
    for (const f of frames) live = applyFrame(live, parseFrame(f)) ?? live
    const draft = live.tools.get('w1')!
    expect(draft).toMatchObject({ name: 'write', status: 'running', args: { path: 'local://artifacts/a.html' } })
    // The cut escapes wait for their next delta.
    expect(draftField(draft.draft!, 'content')).toEqual({ text: '<p>café</p>\n<p>"two"', complete: false })
    live = applyFrame(live, parseFrame({ type: 'tool_execution_start', toolCallId: 'w1', toolName: 'write', args: { path: 'local://artifacts/a.html', content: 'x' } }))!
    expect(live.messages[0]!.parts.map(p => (p.kind === 'tool' ? `tool:${p.call.draft === undefined}` : p.kind))).toEqual(['text', 'tool:true'])
    // Other tools wait for their start.
    expect(applyFrame(emptyLive(), parseFrame({ ...tc('toolcall_start'), assistantMessageEvent: { type: 'toolcall_start', contentIndex: 0, partial: { content: [{ id: 'b', name: 'bash' }] } } }))).toBeUndefined()
  })

  test('a draft field is complete at its closing quote, escapes and all', () => {
    expect(draftField('{"path":"a\\\\b\\"c","content":"x', 'path')).toEqual({ text: 'a\\b"c', complete: true })
    expect(draftField('{"content":"ends in a backslash \\\\', 'content')).toEqual({ text: 'ends in a backslash \\', complete: false })
    expect(draftField('{"pa', 'path')).toBeUndefined()
    // The end of a long field: its last lines, unescaped, and the count so far.
    const json = JSON.stringify({ content: Array.from({ length: 50 }, (_, i) => `"line" ${i}`).join('\n') }).slice(0, -3)
    expect(draftTail(json, 'content', 2)).toEqual({ text: '"line" 48\n"line" 4', lines: 50 })
    expect(draftTail(json, 'content', 0)).toEqual({ text: '', lines: 50 })
    expect(draftTail(json, 'content', 99)?.text.split('\n')).toHaveLength(50)
  })

  test('unknown or malformed frames are ignored', () => {
    expect(parseFrame({ type: 'brand_new_event', x: 1 }).type).toBe('ignored')
    expect(parseFrame({ type: 'message_update' }).type).toBe('ignored')
    expect(parseFrame({ type: 'extension_ui_request', id: 'd', method: 'select', title: 'Allow tool: bash', options: ['Approve', 'Deny'] }).type).toBe('dialog')
  })

  test('a proposed plan is found in both omp 18 and omp 19 result shapes', () => {
    const plan = { planFilePath: 'local://probe-plan.md', title: 'probe-plan' }
    expect(ProposeDetails.safeParse({ xdev: { tool: 'propose', inner: plan } }).data).toEqual(plan)
    const bash = (tool: string) => ({ toolCommands: [{ tool: 'ls', exitCode: 0, args: {} }, { tool, mode: 'execute', exitCode: 0, inner: { ...plan, planExists: true } }] })
    expect(ProposeDetails.safeParse(bash('propose')).data).toEqual(plan)
    expect(ProposeDetails.safeParse(bash('cat')).data).toBeUndefined()
    expect(ProposeDetails.safeParse({ diff: 'x' }).data).toBeUndefined()
  })

  test('continue from a user message lands at the end of its reply, not on the message', () => {
    const tree = buildTree(parseEntries([
      msg('u1', null, 'user', 'q'),
      msg('a1', 'u1', 'assistant', [{ type: 'toolCall', id: 'c1', name: 'read', arguments: {} }]),
      msg('r1', 'a1', 'toolResult', [{ type: 'text', text: 'ok' }], { toolCallId: 'c1', toolName: 'read', isError: false }),
      msg('a2', 'r1', 'assistant', [{ type: 'text', text: 'done' }]),
      msg('u2', 'a2', 'user', 'next'),
      msg('u3', 'a2', 'user', 'no reply yet'),
    ]))
    expect(continueTarget(tree, 'u1')).toBe('a2')
    expect(continueTarget(tree, 'u3')).toBeUndefined()
    expect(continueTarget(tree, 'r1')).toBe('r1')
    expect(continueTarget(tree, 'gone')).toBeUndefined()
  })

  test('a proposed plan counts only since the last user message', () => {
    const proposed = (id: string, parentId: string, title: string) => msg(id, parentId, 'toolResult', [{ type: 'text', text: 'Plan ready for review.' }], {
      toolCallId: `c-${id}`, toolName: 'bash', isError: false,
      details: { toolCommands: [{ tool: 'propose', inner: { planFilePath: `local://${title}-plan.md`, title } }] },
    })
    const tree = buildTree(parseEntries([
      msg('u1', null, 'user', 'plan it'),
      proposed('p1', 'u1', 'old'),
      msg('u2', 'p1', 'user', 'refine'),
      msg('a2', 'u2', 'assistant', [{ type: 'text', text: 'thinking' }]),
      proposed('p2', 'a2', 'new'),
      msg('a3', 'p2', 'assistant', [{ type: 'text', text: 'submitted' }]),
    ]))
    expect(proposedPlanOnPath(tree, 'a3')?.title).toBe('new')
    expect(proposedPlanOnPath(tree, 'a2')).toBeUndefined()
  })

  test('approvals attach to the newest running call of their tool', () => {
    const tool = (id: string, name: string, status: ToolView['status']): ToolView => ({ id, name, args: {}, status })
    const ask = (id: string, title: string): Dialog => ({ id, method: 'select', title, options: ['Approve', 'Deny'] })
    const out = approvalsByCall(
      [ask('d1', 'Allow tool: bash\nCommand: ls'), ask('d2', 'Allow tool: bash\nCommand: pwd'), ask('d3', 'Pick a color'), ask('d4', 'Allow tool: eval')],
      [tool('b0', 'bash', 'done'), tool('b1', 'bash', 'running'), tool('w1', 'write', 'running'), tool('b2', 'bash', 'running')],
    )
    expect([...out].map(([call, d]) => `${call}:${d.id}`)).toEqual(['b2:d1', 'b1:d2'])
  })

  test('a tagged approval attaches to its own call, not the newest one', () => {
    const tool = (id: string): ToolView => ({ id, name: 'bash', args: {}, status: 'running' })
    const tagged: Dialog = { id: 'd1', method: 'select', title: 'Allow tool: bash\nCommand: ls', options: ['Approve', 'Deny'], approval: { approvalId: 'a1', toolCallId: 'b1', toolName: 'bash' } }
    const untagged: Dialog = { id: 'd2', method: 'select', title: 'Allow tool: bash\nCommand: pwd', options: ['Approve', 'Deny'] }
    const out = approvalsByCall([untagged, tagged], [tool('b1'), tool('b2')])
    expect([...out].map(([call, d]) => `${call}:${d.id}`).sort()).toEqual(['b1:d1', 'b2:d2'])
    // A tag whose call is not running (yet) shows as a loose dialog rather than on another call.
    expect(approvalsByCall([tagged], [tool('b2')]).size).toBe(0)
  })

  test('after a reload, a replayed approval finds its call in the persisted entries', () => {
    // The live turn is empty after a webview reload; the call is on disk with no result yet.
    const items = buildItems(buildTree(parseEntries([
      msg('u1', null, 'user', 'run ls'),
      msg('a1', 'u1', 'assistant', [{ type: 'toolCall', id: 'c1', name: 'bash', arguments: { command: 'ls' } }]),
    ])), 'a1')
    expect(pendingCalls(items).map(c => c.id)).toEqual(['c1'])
    const replayed: Dialog = { id: 'd1', method: 'select', title: 'Allow tool: bash\nCommand: ls', options: ['Approve', 'Deny'] }
    expect([...approvalsByCall([replayed], [...pendingCalls(items), ...emptyLive().tools.values()]).keys()]).toEqual(['c1'])
  })

  test('rewind keeps a reply and drops what follows; on a user message it hands the text back', () => {
    const entries = parseEntries([
      msg('u1', null, 'user', 'first'),
      msg('a1', 'u1', 'assistant', [{ type: 'toolCall', id: 'c1', name: 'read', arguments: { path: 'x' } }]),
      msg('r1', 'a1', 'toolResult', [{ type: 'text', text: 'ok' }], { toolCallId: 'c1', toolName: 'read', isError: false }),
      msg('a2', 'r1', 'assistant', [{ type: 'text', text: 'read it' }]),
      msg('u2', 'a2', 'user', 'second'),
      msg('a3', 'u2', 'assistant', [{ type: 'text', text: 'done' }]),
    ])
    const tree = buildTree(entries)
    const items = buildItems(tree, 'a3')
    expect(items.map(i => i.entryId)).toEqual(['u1', 'a1', 'a2', 'u2', 'a3'])
    // After a tool call, the reply ends at its tool result.
    expect(rewindPlan(tree, items, 1)).toEqual({ target: 'r1', drops: 3, draft: false })
    expect(rewindPlan(tree, items, 2)).toEqual({ target: 'a2', drops: 2, draft: false })
    expect(rewindPlan(tree, items, 3)).toEqual({ target: 'u2', drops: 2, draft: true })
    expect(rewindPlan(tree, items, 4)).toBeUndefined()
    expect(items[0]!.kind !== 'event' && items[0]!.time).toBe('t')
    expect(sorted(rewindable(tree, items))).toEqual(planned(tree, items))
  })

  test('a compaction marks the message the model sees as it is from, and rewind looks past the mark', () => {
    const compaction = (id: string, parentId: string, firstKeptEntryId: string) => ({ type: 'compaction', id, parentId, timestamp: 't', summary: 's', tokensBefore: 9, firstKeptEntryId })
    const entries = parseEntries([
      msg('u1', null, 'user', 'first'),
      msg('a1', 'u1', 'assistant', [{ type: 'text', text: 'one' }]),
      msg('u2', 'a1', 'user', 'second'),
      msg('a2', 'u2', 'assistant', [{ type: 'text', text: 'two' }]),
      compaction('c1', 'a2', 'u2'),
      msg('u3', 'c1', 'user', 'third'),
      msg('a3', 'u3', 'assistant', [{ type: 'text', text: 'three' }]),
    ])
    const tree = buildTree(entries)
    const items = buildItems(tree, 'a3')
    expect(items.map(i => i.entryId)).toEqual(['u1', 'a1', 'c1:kept', 'u2', 'a2', 'c1', 'u3', 'a3'])
    expect(items[5]!.kind === 'event' && items[5]!.text).toContain('"Kept from here"')
    // The reply above the mark still rewinds to itself.
    expect(rewindPlan(tree, items, 1)).toEqual({ target: 'a1', drops: 4, draft: false })
    expect(sorted(rewindable(tree, items))).toEqual(planned(tree, items))
    // Only the newest compaction's mark shows; one that kept nothing has none.
    const again = buildTree(parseEntries([...entries.map(e => ({ ...e })), compaction('c2', 'a3', '')]))
    expect(buildItems(again, 'c2').some(i => i.entryId.endsWith(':kept'))).toBe(false)
  })
})

const sorted = (s: ReadonlySet<number>) => [...s].sort((a, b) => a - b)
const planned = (tree: Tree, items: readonly Item[]) => items.flatMap((_, i) => (rewindPlan(tree, items, i) ? [i] : []))

describe('identity across rebuilds', () => {
  const call = (id: string) => [{ type: 'toolCall', id, name: 'read', arguments: { path: id } }]
  const result = (id: string, parent: string, callId: string) => msg(id, parent, 'toolResult', [{ type: 'text', text: 'ok' }], { toolCallId: callId, toolName: 'read', isError: false })
  const base = () => parseEntries([
    { type: 'model_change', id: 'm0', parentId: null, timestamp: 't', model: 'a/b' },
    msg('u1', 'm0', 'user', 'first'),
    msg('a1', 'u1', 'assistant', call('c1')),
    result('r1', 'a1', 'c1'),
    msg('a2', 'r1', 'assistant', [{ type: 'text', text: 'read it' }]),
  ])

  test('a sync that appends a turn keeps every earlier item and group', () => {
    const entries = base()
    const items = buildItems(buildTree(entries), 'a2')
    const groups = groupItems(items)
    const synced = [...entries, ...parseEntries([msg('u2', 'a2', 'user', 'second'), msg('a3', 'u2', 'assistant', call('c2'))])]
    const next = buildItems(buildTree(synced), 'a3', items)
    expect(next).toHaveLength(items.length + 2)
    items.forEach((item, i) => expect(next[i]).toBe(item))
    const nextGroups = groupItems(next, groups)
    groups.forEach((g, i) => expect(nextGroups[i]).toBe(g))
    // Nothing changed: the same arrays, also after a reload parsed every entry afresh.
    expect(buildItems(buildTree(synced), 'a3', next)).toBe(next)
    expect(buildItems(buildTree(parseEntries(JSON.parse(JSON.stringify(synced)))), 'a3', next)).toBe(next)
    expect(groupItems(next, nextGroups)).toBe(nextGroups)
  })

  test('a result for a running call replaces only that item and its group', () => {
    const entries = parseEntries([msg('u1', null, 'user', 'first'), msg('a1', 'u1', 'assistant', call('c1'))])
    const items = buildItems(buildTree(entries), 'a1')
    const groups = groupItems(items)
    const next = buildItems(buildTree([...entries, ...parseEntries([result('r1', 'a1', 'c1')])]), 'r1', items)
    expect(next[0]).toBe(items[0]!)
    expect(next[1]).not.toBe(items[1]!)
    expect(pendingCalls(next)).toEqual([])
    const nextGroups = groupItems(next, groups)
    expect(nextGroups[0]).toBe(groups[0]!)
    expect(nextGroups[1]).not.toBe(groups[1]!)
  })

  test('a resend replaces only the items whose siblings changed', () => {
    const entries = [...base(), ...parseEntries([msg('u2', 'a2', 'user', 'second'), msg('a3', 'u2', 'assistant', [{ type: 'text', text: 'done' }])])]
    const items = buildItems(buildTree(entries), 'a3')
    const resent = [...entries, ...parseEntries([msg('u3', 'a2', 'user', 'second, edited')])]
    const next = buildItems(buildTree(resent), 'a3', items)
    expect(next.map((item, i) => item === items[i])).toEqual([true, true, true, false, true])
    expect(next[3]!.kind === 'user' && next[3]!.siblings).toEqual({ index: 0, count: 2, ids: ['u2', 'u3'] })
  })

  test('rewindable agrees with rewindPlan on generated branchy trees', () => {
    let seed = 7
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31
      return seed % n
    }
    for (let run = 0; run < 50; run++) {
      const raw: unknown[] = []
      const ids: string[] = []
      for (let k = 0; k < 40; k++) {
        const id = `e${k}`
        const parent = ids.length ? ids[Math.max(0, ids.length - 1 - rand(4))]! : null
        const kind = rand(6)
        if (kind === 0) raw.push({ type: 'model_change', id, parentId: parent, timestamp: 't', model: 'a/b' })
        else if (kind === 1 && parent) raw.push(result(id, parent, `c${k - 1}`))
        else if (kind === 2) raw.push(msg(id, parent, 'assistant', call(`c${k}`)))
        else raw.push(msg(id, parent, kind % 2 ? 'user' : 'assistant', [{ type: 'text', text: id }]))
        ids.push(id)
      }
      const tree = buildTree(parseEntries(raw))
      for (const leaf of [ids.at(-1)!, ids[rand(ids.length)]!, ids[rand(ids.length)]!]) {
        const items = buildItems(tree, leaf)
        expect(sorted(rewindable(tree, items))).toEqual(planned(tree, items))
      }
    }
  })
})

describe('reply blocks', () => {
  const sib = { index: 0, count: 1, ids: [] as string[] }
  const user = (id: string) => ({ kind: 'user' as const, entryId: id, text: id, images: [], files: [], siblings: sib, time: '' })
  const step = (id: string) => ({ kind: 'assistant' as const, entryId: id, parts: [], model: 'm', aborted: false, siblings: sib, time: '' })
  const event = (id: string) => ({ kind: 'event' as const, entryId: id, icon: 'i', text: 'compacted' })

  test('the steps of one reply form one block; users and events stand alone', () => {
    const g = groupItems([user('u1'), step('a1'), step('a2'), step('a3'), user('u2'), step('b1'), event('e'), step('c1')] as Item[])
    expect(g.map(x => [x.id, x.role, x.start, x.steps.length])).toEqual([
      ['u1', 'user', 0, 1], ['a1', 'assistant', 1, 3], ['u2', 'user', 4, 1], ['b1', 'assistant', 5, 1], ['ev-e', 'assistant', 6, 1], ['c1', 'assistant', 7, 1],
    ])
  })

  test('the header goes on the first step and the actions on the last, unless the reply is still streaming', () => {
    expect([0, 1, 2].map(k => stepPlace(k, 3))).toEqual(['first', 'middle', 'last'])
    expect(stepPlace(0, 1)).toBe('only')
    expect(stepPlace(0, 1, true)).toBe('first')
    expect(stepPlace(1, 2, true)).toBe('middle')
  })
})
