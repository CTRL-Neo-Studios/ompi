import type { Editor } from '@tiptap/core'
import { useSettings } from '~/composables/useSettings'
import { useTabs } from '~/composables/useTabs'
import { workspaceId } from '~/composables/useWorkspaces'
import { host } from '~/utils/omp/host'
import { composer, feeds, frames, heapMB, nextFrame, nodes, painted, reset, round, settle, shown, sleep, stats, stream, transcript, type as typeDraft, waitFor, wheelTo } from './probe'

async function generated(files: string[]) {
  const sessions = await host.sessionList()
  if (files.length < 2 || new Set(files).size !== files.length || files.some(file => !sessions.some(s => s.file === file && s.title?.startsWith('perf ')))) {
    throw new Error('Expected distinct generated sessions')
  }
}

/** A second pair of replies keeps even a short run from switching away mid-keystroke.
 * The first pair and the post-stream switches still have their own original measurements. */
async function busySwitch(front: string, first: string, second: string, detail: Record<string, unknown>) {
  const tabs = useTabs()
  const session = tabs.activeSession.value!
  const feed = feeds.get(session.handle.value!)
  const ask = feeds.get(tabs.sessionOf(first)!.handle.value!)
  if (!feed || !ask || session.drafting.value) throw new Error('Expected an attached, empty foreground composer')
  const { el, log } = transcript()
  const box = composer()
  const draft = 'Keep this selected draft'
  const queue = ['Check the first reply', 'Check the second reply']
  box.insert(draft)
  feed({ type: 'queue_update', steering: [], followUp: queue })
  await painted(performance.now(), () => session.draft.text.value === draft && !!shown('[aria-label="Queued messages"]'), 'Draft or queue missing')
  const text = box.el instanceof HTMLTextAreaElement ? box.el : undefined
  const editor = (box.el as HTMLElement & { editor?: Editor }).editor
  if (!!editor !== useSettings().settings.value.composer.markdown) throw new Error('Wrong composer for busy tabs')
  const selected = () => text ? text.selectionStart === 10 && text.selectionEnd === 18 : editor?.state.selection.from === 11 && editor.state.selection.to === 19
  if (text) text.setSelectionRange(10, 18)
  else editor?.commands.setTextSelection({ from: 11, to: 19 })
  wheelTo(el, el.scrollTop - el.clientHeight)
  await painted(performance.now(), () => log.dataset.following === 'false', 'Did not scroll up')
  await sleep(350)
  const top = el.getBoundingClientRect().top
  const anchor = [...log.querySelectorAll('.msg')].find(n => n.getBoundingClientRect().bottom > top)
  if (!anchor || anchor.getBoundingClientRect().top >= top + el.clientHeight || !selected()) throw new Error('Missing reading anchor or editor selection')
  const offset = () => anchor.getBoundingClientRect().top - el.getBoundingClientRect().top
  const before = offset()
  if (document.activeElement !== box.el) throw new Error('Composer did not have focus before switching')
  const ids = [first, second]
  const both = () => ids.every(id => tabs.sessionOf(id)?.streaming.value && tabs.sessionOf(id)?.live.value.messages.length)
  const request = 'perf-tabs-question'
  const running = Promise.all(ids.map((id) => {
    const handle = tabs.sessionOf(id)?.handle.value
    if (handle === undefined) throw new Error('Missing busy session process')
    return stream('prose-200', 5, handle)
  }))
  const times = []
  const focusEvents: string[] = []
  const note = (e: Event) => focusEvents.push(`${e.type}: ${(e.target as Element).tagName}`)
  document.addEventListener('focusin', note)
  document.addEventListener('focusout', note)
  try {
    await painted(performance.now(), both, 'Two replies did not start')
    const arrival = performance.now()
    ask({ type: 'extension_ui_request', id: request, method: 'ask', questions: [{ id: 'q', question: 'Which reply?', options: [{ label: 'First' }, { label: 'Second' }] }] })
    const badgeMs = await painted(arrival, () => shown(`[data-tab="${first}"] .sr-only`)?.textContent === 'Needs you', 'No request on the background tab')
    const replies: HTMLElement[] = []
    // Both panes can be laid out during the outgoing view's fade.
    const reply = () => [...document.querySelectorAll<HTMLElement>('[data-live-turn]')].find(n => n.offsetParent && !n.closest('.view-leave-active'))
    for (const id of [...ids, front]) {
      const start = performance.now()
      focusEvents.push(`${id === front ? 'return' : 'away'}: ${document.activeElement?.tagName}`)
      tabs.activate(id)
      const ms = await painted(start, () => tabs.activeId.value === id && (id === front ? !!el.offsetParent : !!reply() && (id !== first || !!shown('.ask .qopt'))), 'Busy tab content did not appear')
      if (!both()) throw new Error('Switch did not overlap both replies')
      times.push(round(ms))
      if (id === front) break
      replies.push(reply()!)
      if (id === first) ask({ type: 'extension_ui_request', method: 'cancel', id: 'perf-tabs-cancel', targetId: request })
      await sleep(300)
    }
    let driftMax = 0
    const drift = () => Math.abs(offset() - before)
    // After the outgoing fade neither live turn should have a layout box to paint. Count
    // DOM work separately: a hidden transcript mutation is not evidence of a paint.
    let hiddenMutations = 0
    const observer = new MutationObserver(records => (hiddenMutations += records.length))
    try {
      for (const until = performance.now() + 350; performance.now() < until; await nextFrame()) driftMax = Math.max(driftMax, drift())
      for (const n of replies) observer.observe(n, { childList: true, characterData: true, subtree: true })
      for (let i = 0; i < 5; i++) {
        if (!both() || replies.some(n => !n.isConnected || n.getClientRects().length)) throw new Error('Expected two hidden live replies')
        await sleep(150)
      }
    }
    finally {
      observer.disconnect()
    }
    const followUp = session.queue.value?.followUp
    const restored = {
      draft: session.draft.text.value === draft && (text ? text.value : editor?.getText()) === draft,
      queue: !!shown('[aria-label="Queued messages"]') && followUp?.length === queue.length && queue.every((value, i) => followUp[i] === value),
      selection: selected(), editor: !!box.el.offsetParent, focus: document.activeElement === box.el,
      position: anchor.isConnected && log.dataset.following === 'false',
    }
    const settledDrift = drift()
    detail.busySwitch = {
      badgeMs: round(badgeMs), switchMs: times, hiddenMutations, restored, focusEvents, driftMax: round(driftMax), settledDrift: round(settledDrift),
      pass: Object.values(restored).every(Boolean) && driftMax <= 1 && settledDrift === 0,
    }
  }
  finally {
    document.removeEventListener('focusin', note)
    document.removeEventListener('focusout', note)
    feed({ type: 'queue_update', steering: [], followUp: [] })
    box.clear()
    await running
  }
  el.querySelector<HTMLElement>('.to-end')?.click()
  await painted(performance.now(), () => log.dataset.following === 'true', 'Did not return to the end')
}

/** Open `files` beside the session in front. Only recent hidden sessions have a process to feed. */
export async function manyTabs(files: string[], cwd: string, seconds: number, switches = 10): Promise<void> {
  const t = useTabs()
  const front = t.activeId.value
  const file = t.activeSession.value?.sessionFile.value
  if (!front || !file || files.length < 2 || t.tabs.value.some(tab => tab.kind === 'session' && tab.id !== front)) throw new Error('Expected one generated session and two or more background fixtures')
  await generated([file, ...files])
  const ids: string[] = []
  try {
    const start = performance.now()
    for (const file of files) {
      const id = t.openSession({ cwd, workspaceId: workspaceId(cwd), file })
      ids.push(id)
      await waitFor(() => !!t.sessionOf(id) && t.sessionOf(id)!.phase.value !== 'starting', `session ${ids.length} did not start`)
      const s = t.sessionOf(id)!
      if (s.phase.value === 'exited' || s.sessionFile.value !== file) throw new Error(`Wrong session in tab ${ids.length}`)
    }
    t.activate(front)
    // Opening is measured by the open runs; this one starts once all of them have settled.
    const { settledMs } = await settle(start, 1500, () => true)
    const detail = reset()
    detail.openedMs = settledMs
    const background = ids.slice(-2).map(id => t.sessionOf(id)?.handle.value)
    if (background.some(h => h === undefined)) throw new Error('a background session has no process')
    await Promise.all([...background.map(h => stream('prose-200', seconds, h)), typeDraft(Math.min(seconds * 12, 200))])
    const busy = ids.slice(-2)
    const settled = () => busy.every((id) => {
      const s = t.sessionOf(id)
      return s?.settled.value && !s.streaming.value && !s.live.value.messages.length
    })
    await painted(performance.now(), settled, 'Background typing streams did not settle')
    await busySwitch(front, busy[0]!, busy[1]!, detail)
    await painted(performance.now(), settled, 'Busy tab streams did not settle')
    const order = [...ids, front]
    const took: number[] = []
    for (let i = 0; i < switches; i++) {
      const start = performance.now()
      t.activate(order[i % order.length]!)
      await nextFrame()
      took.push(performance.now() - start)
      await sleep(500)
    }
    t.activate(front)
    detail.switch = stats(took)
    detail.sessions = ids.length + 1
  }
  finally {
    await Promise.all(ids.map(id => t.close(id)))
  }
}

/** Repeat the same growing sequence. Match native samples to each open and closed rest by wall time. */
export async function recovery(files: string[], cwd: string, detail: Record<string, unknown>): Promise<void> {
  const tabs = useTabs()
  const home = tabs.activeId.value
  const initial = tabs.tabs.value.map(t => t.id)
  const atHome = () => tabs.activeId.value === home && tabs.active.value?.kind === 'empty' && !tabs.running().length && !shown('.island')
    && tabs.tabs.value.length === initial.length && tabs.tabs.value.every((t, i) => t.id === initial[i] && t.kind !== 'session')
  if (!atHome()) throw new Error(`Recovery requires empty Home: ${tabs.tabs.value.map(t => t.kind).join(', ')}`)
  await generated(files)
  const streamSeconds = 2
  const restMs = 4000
  const domStart = nodes()
  const cycles = []
  const replies: WeakRef<Element>[] = []
  const controls: WeakRef<object>[] = []
  const remaining = (refs: WeakRef<object>[]) => refs.reduce((n, r) => r.deref() ? n + 1 : n, 0)
  const sample = () => ({ nodes: nodes(), heapMB: heapMB(), repliesRemaining: remaining(replies), controlsRemaining: remaining(controls), focused: document.hasFocus() })
  async function reply() {
    const control = {}
    const timer = setTimeout(() => {
      const n = shown('[data-live-turn]')
      if (n) replies.push(new WeakRef(n))
    }, streamSeconds * 500)
    try {
      await stream('prose-2000', streamSeconds)
    }
    finally {
      clearTimeout(timer)
    }
    controls.push(new WeakRef(control))
    if (replies.length !== controls.length) throw new Error('Recovery reply was not visible at mid-stream')
  }
  async function cycle(file: string, previous: number) {
    const start = performance.now()
    const id = tabs.openSession({ cwd, workspaceId: workspaceId(cwd), file }, { inActiveIfEmpty: false })
    try {
      const open = await settle(start, 1500, () => {
        const s = tabs.sessionOf(id)
        if (s?.phase.value === 'exited') throw new Error(s.exit.value ?? 'Recovery session exited')
        return !!s && s.phase.value !== 'starting'
      })
      const s = tabs.activeSession.value
      if (!s || s.sessionFile.value !== file || s.partial.value || !shown('[id^="entry-"]')) throw new Error('Missing or incomplete recovery history')
      const turns = s.entries.value.reduce((n, e) => e.type === 'message' && e.message.role === 'user' ? n + 1 : n, 0)
      if (turns <= previous) throw new Error('Expected increasing saved turns')
      const from = frames.length
      const at = Date.now()
      await reply()
      const ended = Date.now()
      await sleep(restMs)
      if (!s.settled.value || s.streaming.value || s.live.value.messages.length || shown('[data-live-turn]')) throw new Error('Recovery reply did not settle')
      const { p95, max } = stats(frames.slice(from))
      return { turns, open, at, ended, p95, max, ...sample(), closeStart: Date.now() }
    }
    finally {
      await tabs.close(id)
    }
  }
  for (let pass = 1; pass <= 2; pass++) {
    let previous = 0
    for (const [index, file] of files.entries()) {
      const open = await cycle(file, previous)
      previous = open.turns
      const closed = Date.now()
      await sleep(restMs)
      if (!atHome() || (await host.live()).length) throw new Error('Recovery did not return to the same Home without a running session')
      cycles.push({ pass, index, ...open, closed, afterClose: sample(), restEnd: Date.now() })
    }
  }
  detail.recovery = { streamSeconds, restMs, cycles, domStart, domEnd: nodes() }
}
