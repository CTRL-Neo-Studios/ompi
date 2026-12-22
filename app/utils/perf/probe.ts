// The perf probe (plans/PERFORMANCE.md M0–M2): frame times, input latency, spans, update counts
// and counters; the synthetic workloads; the kill-switches; and the runner the Tauri host drives
// through `OMPI_PERF`. The plugin loads this module only when the probe is on.
import type { NuxtApp } from '#app'
import { invoke } from '@tauri-apps/api/core'
import type { Editor } from '@tiptap/core'
import type { ComponentPublicInstance, VNode } from 'vue'
import { PhysicalPosition } from '@tauri-apps/api/dpi'
import { useDropRouter } from '~/composables/useDropRouter'
import { useSettings } from '~/composables/useSettings'
import { useTabs } from '~/composables/useTabs'
import { openView, useUi } from '~/composables/useUi'
import { useWorkspaces, workspaceId } from '~/composables/useWorkspaces'
import { host } from '~/utils/omp/host'
import { enablePerf, perfSpan } from '~/utils/perf'
import { isWindows } from '~/utils/platform'
import type { Layout } from '~/utils/settings'
import { STREAM_PAGE, pasteText, streamOf } from './streams'
import type { Stream } from './streams'
import { queueActions } from './queue-actions'
import { manyTabs, recovery } from './tabs'

// Shared by the native scenarios; this module only loads for an opted-in run.
export { composer, feeds, frames, heapMB, nextFrame, nodes, painted, reset, round, settle, shown, sleep, stats, stream, transcript, type, waitFor, wheelTo }

export interface RunConfig {
  name: string
  open?: { cwd: string, file?: string }
  preset?: Layout
  off?: string[]
  /** The composer formats Markdown as it's typed (Settings › Composer). */
  markdown?: boolean
  /** Break each long frame down (`trace` in the report): run with suffix `~trace`. */
  trace?: boolean
  workload: string
  seconds?: number
  settleMs?: number
  /** `tabs-N`: the other sessions to open, beside `open`. */
  files?: string[]
  /** `startup-N`: the workspace holding the N sessions. */
  workspace?: string
}

export interface PerfConfig {
  out: string
  label?: string
  settleMs?: number
  runs: RunConfig[]
}

interface Stats { count: number, p50: number, p95: number, p99: number, max: number }
/** Opening a session: its first entry in the DOM, and the DOM quiet; ms from the open. */
interface OpenTimes { firstContentMs: number | null, settledMs: number }

const round = (n: number, digits = 1): number => Number(n.toFixed(digits))

function stats(xs: number[]): Stats {
  const s = [...xs].sort((a, b) => a - b)
  const at = (p: number) => round(s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0)
  return { count: s.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: round(s.at(-1) ?? 0) }
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const nextFrame = () => new Promise<number>(resolve => requestAnimationFrame(resolve))
/** The first element matching `selector` that is laid out (hidden views are `v-show`n away). */
const shown = (selector: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>(selector)].find(e => e.offsetParent !== null)

// Each kill-switch (M2) as CSS. `hl` (shiki) can't be switched off from a stylesheet.
const OFF_CSS: Record<string, string> = {
  blur: '*,*::before,*::after{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}',
  // The canvas stops painting; its JS loop runs on unless it checks `perfOff('field')`.
  field: '.field-under{display:none!important}',
  // `--rim` is written inline on `.composer` and drawn by its `::after`; the write itself goes on
  // unless the field checks `perfOff('rim')`.
  rim: '.composer{--rim:none!important}.composer::after{display:none!important}',
  fade: '.comark-fade,.comark-fade-marker::marker{animation:none!important}',
  layer: '.view-in,.view-enter-active{will-change:auto!important;animation:none!important}',
  motion: '*,*::before,*::after{transition:none!important;animation:none!important}',
  acts: '.acts{display:none!important}',
  // `useField` switches to the static patch and `useLightsRow` stops the worker.
  life: '',
  // Keep frame timings and the real renderer but skip per-delta User Timing entries.
  spans: '',
  // The dancing lights (plans/W61, W62) alone, W59's patch kept: their worker is told to stop
  // (`useLightsRow` checks `perfOff('lights')`).
  lights: '.lights-row{display:none!important}',
  // History hidden, the live turn kept: UChatMessages' `article`s and any entry row without it.
  chat: 'article:not(:has([data-live-turn])),[id^="entry-"]:not(:has([data-live-turn])){content-visibility:hidden!important}',
}

// Probe state. A report covers what happened since the last `reset`.
// ponytail: unbounded samples; a probe left on for hours should call `reset` now and then.
const frames: number[] = []
/** When each frame ended, in ms since the last `reset`: places the slowest ones in a run. */
const frameAt: number[] = []
const inputs: number[] = []
const spans = new Map<string, number[]>()
const updates = new Map<string, number>()
let longTasks: number[] | undefined
// The long-frame trace (`RunConfig.trace`): every measure and observer callback with its times,
// and every Vue mount and update, so each slow frame can be split into what ran inside it.
let tracing = false
const traceSpans: { name: string, start: number, end: number }[] = []
const traceVue: number[] = []
/** Components mounted during a traced run, by name. */
const traceMounts = new Map<string, number>()
/** Each component's own setup and render, by kind: what Vue spends inside the component's code,
 *  apart from patching the DOM. Timed from the second instance of a kind (see `timeKind`). */
const traceWork: { name: string, what: 'setup' | 'render', start: number, ms: number }[] = []
/** Per frame `i`, the style and layout forced at the frame callback that ended it (the work the
 *  frame's DOM changes cost, done there anyway), and that until a message posted then ran (the
 *  rest of the rendering step: paint, plus any task already queued). */
const traceLayout: number[] = []
const traceRender: number[] = []
/** Time in the DOM calls Vue makes (creating, inserting, setting attributes and classes), and how
 *  many, so far in the run; `traceDom[i]` is the count at frame `i`'s end. */
const dom = { ms: 0, calls: 0 }
const traceDom: { ms: number, calls: number }[] = []
let since = performance.now()
/** `since` on the wall clock, so the runner can match its CPU samples to this run. */
let sinceWall = Date.now()
/** The frame recorder is off: its own rAF loop would keep an idle webview busy (`idle-cpu`). */
let recording = true
let resumeFrames = () => {}
let build: 'dev' | 'prod' = 'prod'
let label = ''
let offNow: string[] = []
let current: RunConfig | undefined
/** What an `idle-cpu` run found still asking for frames. */
let idleWho: { raf: Record<string, number>, animations: string[], focus?: string } | undefined
/** Each attached session's frame callback, by host handle, for the synthetic streams. */
const feeds = new Map<number, (raw: unknown) => void>()
/** What a workload measured beyond the common fields (latencies by step, counts), by name. */
let detail: Record<string, unknown> = {}

function reset(): Record<string, unknown> {
  frames.length = 0
  frameAt.length = 0
  inputs.length = 0
  spans.clear()
  updates.clear()
  if (longTasks) longTasks.length = 0
  traceSpans.length = 0
  traceVue.length = 0
  traceMounts.clear()
  traceWork.length = 0
  traceLayout.length = 0
  traceRender.length = 0
  traceDom.length = 0
  dom.ms = 0
  dom.calls = 0
  since = performance.now()
  sinceWall = Date.now()
  idleWho = undefined
  detail = {}
  return detail
}

function report() {
  const f = stats(frames)
  const over = (ms: number) => frames.filter(x => x > ms).length
  const durationMs = performance.now() - since
  return {
    name: current?.name ?? 'manual',
    label,
    engine: navigator.userAgent,
    build,
    preset: document.documentElement.dataset.preset,
    viewport: [innerWidth, innerHeight, devicePixelRatio],
    tabs: useTabs().tabs.value.length,
    reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    off: offNow,
    workload: current?.workload ?? 'manual',
    frames: { ...f, over16: over(16.7), over33: over(33.4), over50: over(50) },
    slowest: frames.map((ms, i) => ({ at: round(frameAt[i]!), ms: round(ms) })).sort((a, b) => b.ms - a.ms).slice(0, 8),
    ...(inputs.length && { input: stats(inputs) }),
    spans: Object.fromEntries([...spans].map(([name, xs]) => [name, { count: xs.length, total: round(xs.reduce((a, b) => a + b, 0)), p95: stats(xs).p95 }])),
    updates: Object.fromEntries([...updates].sort((a, b) => b[1] - a[1])),
    ...(longTasks && { longTasks: { count: longTasks.length, total: round(longTasks.reduce((a, b) => a + b, 0)) } }),
    dom: { nodes: nodes() },
    ...(heapMB() !== undefined && { heap: { usedMB: heapMB() } }),
    ...(tracing && { trace: traceFrames(), clockStep: clockStep(), mounts: Object.fromEntries([...traceMounts].sort((a, b) => b[1] - a[1])) }),
    fps: round(frames.length / (durationMs / 1000)),
    durationMs: round(durationMs),
    wall: { start: sinceWall, end: Date.now() },
    focused: document.hasFocus(),
    ...(idleWho && { idle: idleWho }),
    ...(Object.keys(detail).length && { detail }),
  }
}

// Spans that wait on IPC, promises or the Shiki worker: their overlap with a frame is not work
// done in it.
const ASYNC_SPAN = /^(?:comark:parse|comark:post:shiki|shiki:worker|open:|entries:(?:ipc|page|since)|start:|session_list|flush)/

/** The slowest frames over 50 ms, each split into: the style/layout and the rest of the rendering
 *  step at its start (the previous frame's DOM changes), when the first and last known script
 *  ran (Vue mounts and updates, synchronous spans), the synchronous spans by name, and the
 *  rendering its own changes cost at its end (which lands in the next frame). ms from its start. */
function traceFrames() {
  const slow = frames.map((ms, i) => ({ ms, i })).filter(f => f.ms > 50).sort((a, b) => b.ms - a.ms).slice(0, 6)
  return slow.map(({ ms, i }) => {
    const end = since + frameAt[i]!
    const start = end - ms
    const inside = (t: number) => t >= start && t <= end
    const vue = traceVue.filter(inside)
    const sync: Record<string, number> = {}
    const waiting = new Set<string>()
    let first = vue[0] ?? end
    let last = vue.at(-1) ?? start
    for (const s of traceSpans) {
      const from = Math.max(s.start, start)
      const to = Math.min(s.end, end)
      if (to <= from) continue
      if (ASYNC_SPAN.test(s.name)) {
        waiting.add(s.name)
        continue
      }
      sync[s.name] = round((sync[s.name] ?? 0) + to - from)
      first = Math.min(first, from)
      last = Math.max(last, to)
    }
    // Components' own setup and render inside the frame, by kind; the rest of Vue's time in it
    // (creating and patching the DOM, scheduling) is in no kind.
    const kinds = new Map<string, { n: number, setup: number, render: number }>()
    for (const w of traceWork) {
      if (!inside(w.start)) continue
      const k = kinds.get(w.name) ?? { n: 0, setup: 0, render: 0 }
      k[w.what] += w.ms
      if (w.what === 'setup') k.n++
      kinds.set(w.name, k)
    }
    const own = [...kinds.values()].reduce((sum, k) => sum + k.setup + k.render, 0)
    return {
      at: round(frameAt[i]!),
      ms: round(ms),
      atStart: { layout: round(traceLayout[i - 1] ?? 0), render: round(traceRender[i - 1] ?? 0) },
      script: last > first ? { from: round(first - start), to: round(last - start) } : null,
      vueHooks: vue.length,
      sync,
      own: round(own),
      dom: { ms: round((traceDom[i]?.ms ?? dom.ms) - (traceDom[i - 1]?.ms ?? 0)), calls: (traceDom[i]?.calls ?? dom.calls) - (traceDom[i - 1]?.calls ?? 0) },
      kinds: Object.fromEntries([...kinds].sort((a, b) => b[1].setup + b[1].render - a[1].setup - a[1].render).slice(0, 16)
        .map(([name, k]) => [name, `${k.n}× setup ${round(k.setup)} + render ${round(k.render)} ms`])),
      waiting: [...waiting],
      atEnd: { layout: round(traceLayout[i] ?? 0), render: round(traceRender[i] ?? 0) },
    }
  })
}

type Fn = (...a: unknown[]) => unknown
/** `fn` timed into `traceWork` while a trace runs. A setup's returned render function (or one an
 *  async setup resolves to) is timed as render. Keeps `length`: Vue gives a setup its context
 *  only when it declares a second parameter. */
function timed(name: string, what: 'setup' | 'render', fn: Fn): Fn {
  const wrapper = function (this: unknown, ...a: unknown[]) {
    if (!tracing) return fn.apply(this, a)
    const start = performance.now()
    const out = fn.apply(this, a)
    traceWork.push({ name, what, start, ms: performance.now() - start })
    if (what !== 'setup') return out
    const asRender = (r: unknown) => (typeof r === 'function' ? timed(name, 'render', r as Fn) : r)
    return out instanceof Promise ? out.then(asRender) : asRender(out)
  }
  Object.defineProperty(wrapper, 'length', { value: fn.length })
  return wrapper
}

const timedKinds = new WeakSet<object>()
/** Time every later instance of a component's kind: its definition's setup and render are wrapped
 *  the first time an instance is seen (the one being created has already run its setup). */
function timeKind(type: { setup?: Fn, render?: Fn }, name: string): void {
  if (timedKinds.has(type)) return
  timedKinds.add(type)
  if (type.setup) type.setup = timed(name, 'setup', type.setup)
  if (type.render) type.render = timed(name, 'render', type.render)
}

/** Time a DOM method or setter into `dom` while a trace runs. */
function timeDom(proto: object, key: string): void {
  const d = Object.getOwnPropertyDescriptor(proto, key)
  if (!d) return
  const take = <T>(run: () => T): T => {
    if (!tracing) return run()
    const t = performance.now()
    try {
      return run()
    }
    finally {
      dom.ms += performance.now() - t
      dom.calls++
    }
  }
  if (typeof d.value === 'function') {
    const fn = d.value as Fn
    Object.defineProperty(proto, key, {
      ...d,
      value(this: unknown, ...a: unknown[]) {
        return take(() => fn.apply(this, a))
      },
    })
  }
  else if (d.set) {
    const set = d.set
    Object.defineProperty(proto, key, {
      ...d,
      set(this: unknown, v: unknown) {
        take(() => set.call(this, v))
      },
    })
  }
}

/** The smallest step `performance.now()` takes here, in ms: the trace's per-call timings are only as
 *  fine as this (summed over many calls they still estimate the total, if the step is even). */
function clockStep(): number {
  let step = Infinity
  for (let i = 0; i < 20; i++) {
    const a = performance.now()
    let b = a
    while (b === a) b = performance.now()
    step = Math.min(step, b - a)
  }
  return step
}

/** Turn kill-switches on by name; an empty list turns them all off. */
function off(names: string[]): void {
  for (const n of names) if (!(n in OFF_CSS)) console.warn('[perf] no kill-switch', n)
  let style = document.getElementById('ompi-perf-off')
  if (!style) {
    style = document.createElement('style')
    style.id = 'ompi-perf-off'
    document.head.append(style)
  }
  style.textContent = names.map(n => OFF_CSS[n] ?? '').join('\n')
  offNow = names
  window.__ompiPerfOff = names
}

/** Feed `s` at its rate in timer batches, as frames arriving over IPC would. */
async function play(feed: (raw: unknown) => void, s: Stream): Promise<void> {
  const it = s.frames[Symbol.iterator]()
  const start = performance.now()
  for (let sent = 0; ;) {
    const due = Math.floor((performance.now() - start) / 1000 * s.rate) + 1
    for (; sent < due; sent++) {
      const n = it.next()
      if (n.done) return
      feed(n.value)
    }
    await sleep(8)
  }
}

/** Stream `shape` into the session with host handle `handle`, the one in front by default. */
async function stream(shape: string, seconds = 20, handle = useTabs().activeSession.value?.handle.value): Promise<void> {
  const s = streamOf(shape, seconds)
  if (!s) throw new Error(`no stream named ${shape}`)
  const feed = handle === undefined ? undefined : feeds.get(handle)
  if (!feed) throw new Error('the session has no attached process')
  await play(feed, s)
}

/** Run `streaming` from the end of the transcript in front and record how far the view strays
 *  from the end, which it should hold throughout, settling included (`awayMax`, px;
 *  QOL1-PATCH1 §3.8). Read whenever the transcript changes size, in a resize observer made after
 *  the transcript's own: so after its correction and before the frame paints, which is what the
 *  user sees (a reading in `requestAnimationFrame` comes before the correction). */
async function heldEnd(streaming: () => Promise<void>): Promise<void> {
  const el = shown('.island')?.closest<HTMLElement>('.overflow-y-auto')
  const log = el?.querySelector('[role="log"]')
  if (!el || !log) return streaming()
  el.scrollTop = el.scrollHeight
  let max = 0
  const sizes = new ResizeObserver(() => (max = Math.max(max, el.scrollHeight - el.scrollTop - el.clientHeight)))
  sizes.observe(log)
  try {
    await streaming()
    await sleep(1500)
  }
  finally {
    sizes.disconnect()
  }
  detail.awayMax = round(max)
}

const nodes = () => document.getElementsByTagName('*').length
/** Chromium only: the JS heap behind a non-standard field. */
const heapMB = (): number | undefined => 'memory' in performance ? round((performance.memory as { usedJSHeapSize: number }).usedJSHeapSize / 2 ** 20) : undefined

/** Wait for `done`, checking each frame; resolves with the time from `start` to the first frame
 *  that has it, which is the frame that paints it. */
async function painted(start: number, done: () => boolean, what: string, timeoutMs = 5000): Promise<number> {
  for (;;) {
    await nextFrame()
    const now = performance.now()
    if (done()) return now - start
    if (now - start > timeoutMs) throw new Error(what)
  }
}

async function waitFor(done: () => boolean, what: string, timeoutMs = 60_000): Promise<void> {
  for (const until = performance.now() + timeoutMs; !done();) {
    if (performance.now() > until) throw new Error(what)
    await sleep(50)
  }
}

/** The composer's text box in front: its textarea, or with Settings › Composer › "Format
 *  Markdown as you type" on, its editor. `insert` puts text at the cursor as typing or a paste the
 *  app didn't take would; `clear` empties it as sending does. */
interface Box { el: HTMLElement, insert: (text: string) => void, clear: () => void }

/** The composer in front, focused. */
function composer(): Box {
  const pm = shown('.composer .ProseMirror') as (HTMLElement & { editor?: Editor }) | undefined
  const editor = pm?.editor
  if (pm && editor) {
    editor.commands.focus('end')
    const view = editor.view
    return {
      el: pm,
      // Through the input rules, as a typed character goes.
      insert: (text) => {
        const { from, to } = view.state.selection
        if (!view.someProp('handleTextInput', f => f(view, from, to, text, () => view.state.tr.insertText(text, from, to)))) view.dispatch(view.state.tr.insertText(text, from, to))
      },
      clear: () => editor.commands.clearContent(true),
    }
  }
  const ta = shown('.composer textarea')
  if (!(ta instanceof HTMLTextAreaElement)) throw new Error('no composer')
  ta.focus()
  const input = () => ta.dispatchEvent(new Event('input', { bubbles: true }))
  return {
    el: ta,
    insert: (text) => {
      ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end')
      input()
    },
    clear: () => {
      ta.value = ''
      input()
    },
  }
}

/** One key as typing sends it: `keydown`, then (for a character the app didn't take) the text,
 *  then `keyup`. Its latency, from `due` to the next frame, goes to `into`. */
function press(box: Box, key: string, due: number, into: number[]): void {
  const taken = !box.el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  if (!taken && key.length === 1) box.insert(key)
  box.el.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }))
  requestAnimationFrame(() => into.push(performance.now() - due))
}

const TYPED = 'Refactor the reducer so a text delta only touches the live turn, keep settled groups equal between frames, and add identity tests for items and agents. Then measure again on WebKit, production build. '

/** Type `chars` characters into the composer at `perSecond`, then clear it without sending. Each
 *  key's latency runs from when it was due, not when its timer fired: a main thread busy with a
 *  stream delays the timer too, and that wait is what a user typing would feel. */
async function type(chars = 200, perSecond = 12): Promise<void> {
  const box = composer()
  const t0 = performance.now()
  let k = 0
  const expected = TYPED.repeat(Math.ceil(chars / TYPED.length)).slice(0, chars)
  for (const key of expected) {
    const due = t0 + (k++ * 1000) / perSecond
    await sleep(Math.max(0, due - performance.now()))
    press(box, key, due, inputs)
  }
  await nextFrame()
  const value = box.el instanceof HTMLTextAreaElement ? box.el.value : box.el.textContent
  if (document.activeElement !== box.el || value !== expected) throw new Error('Typing lost focus or changed the draft')
  box.clear()
}

/** A synthetic wheel has no default action. Supply its movement, not a bare programmatic jump. */
function wheelTo(el: HTMLElement, top: number) {
  el.dispatchEvent(new WheelEvent('wheel', { deltaY: top - el.scrollTop, bubbles: true }))
  el.scrollTo({ top, behavior: 'instant' })
}

/** Scroll `el` (the transcript in front by default) to one end at `step` px per frame for at most
 *  half of `seconds`, then all the way back: up first from the end, down first from the top. */
async function scroll(seconds: number, el = shown('.island')?.closest<HTMLElement>('.overflow-y-auto'), step = 60): Promise<void> {
  if (!el || el.scrollHeight <= el.clientHeight) throw new Error('nothing to scroll')
  const atTop = () => el.scrollTop <= 0
  const atEnd = () => el.scrollTop + el.clientHeight >= el.scrollHeight - 1
  const down = atTop()
  const until = performance.now() + seconds * 500
  while (!(down ? atEnd() : atTop()) && performance.now() < until) {
    wheelTo(el, el.scrollTop + (down ? step : -step))
    await nextFrame()
  }
  while (!(down ? atTop() : atEnd())) {
    wheelTo(el, el.scrollTop + (down ? -step : step))
    await nextFrame()
  }
}

/** The transcript in front: its scroller and its list of blocks. */
function transcript(): { el: HTMLElement, log: HTMLElement } {
  const el = shown('.island')?.closest<HTMLElement>('.overflow-y-auto')
  const log = el?.querySelector<HTMLElement>('[role="log"]')
  if (!el || !log || el.scrollHeight <= el.clientHeight) throw new Error('nothing to scroll')
  return { el, log }
}

/** Component instances mounted in the app now, from Vue's tree (a walk, not a hook per mount). */
function components(): number {
  let n = 0
  const walk = (v: VNode | null | undefined): void => {
    if (!v) return
    if (v.component) {
      n++
      return walk(v.component.subTree)
    }
    if (v.suspense) return walk(v.suspense.activeBranch)
    if (Array.isArray(v.children)) for (const c of v.children) walk(c as VNode)
  }
  // The app's root vnode: Vue keeps it on the container in every build (`app._instance` is dev only).
  walk((document.querySelector('#__nuxt') as (Element & { _vnode?: VNode }) | null)?._vnode)
  return n
}

/** Scrolling a long transcript, frame by frame (plans/W25-performance.md §3.2): each mount of
 *  older blocks (the frame it landed in and how many blocks), and each wait at the top of the
 *  mounted blocks with older ones still to come. Whether the step being read stays put isn't
 *  read here: blocks fill in over later tasks and the transcript corrects in its resize observer,
 *  so any reading the probe takes between them sees a state that is never painted. */
function watchTranscript(el: HTMLElement, log: HTMLElement) {
  const blocks = () => log.querySelectorAll(':scope > article').length
  // The sentinel above the window is there while older blocks are still unmounted.
  const more = () => !!log.querySelector(':scope > div[aria-hidden="true"]')
  const mounts: { ms: number, added: number }[] = []
  const pendingMounts: { frame: number, added: number }[] = []
  const starves: number[] = []
  let starveFrom: number | undefined
  let n = blocks()
  let on = true
  const tick = () => {
    if (!on) return
    const now = performance.now()
    const m = blocks()
    if (m > n) pendingMounts.push({ frame: frames.length, added: m - n })
    n = m
    const waiting = el.scrollTop <= 0 && more()
    if (waiting) starveFrom ??= now
    else if (starveFrom !== undefined) {
      starves.push(now - starveFrom)
      starveFrom = undefined
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  return {
    more,
    blocks,
    /** Stop and put what was seen in the report's `detail`. */
    finish: () => {
      on = false
      if (starveFrom !== undefined) starves.push(performance.now() - starveFrom)
      // A mount's cost lands in the frame it was seen in or the one after.
      for (const p of pendingMounts) mounts.push({ ms: Math.max(frames[p.frame - 1] ?? 0, frames[p.frame] ?? 0), added: p.added })
      Object.assign(detail, {
        mounts: mounts.length,
        blocksAdded: mounts.reduce((s, x) => s + x.added, 0),
        mountFrame: stats(mounts.map(x => x.ms)),
        waits: starves.length,
        waitTotalMs: round(starves.reduce((s, x) => s + x, 0)),
        waitLongestMs: round(Math.max(0, ...starves)),
      })
    },
  }
}

/** `scroll-read` and `scroll-fast`: from the end toward the first turn at `step` px a frame,
 *  until the top with nothing more to mount or `seconds`, then back to the end (at most `seconds`).
 *  Frame times of each half apart (`up`, `down`: down has everything mounted on the way up), and
 *  at the turn: DOM nodes, components and blocks mounted. */
async function scrollAll(seconds: number, step: number, sample = false): Promise<void> {
  const { el, log } = transcript()
  const w = watchTranscript(el, log)
  const t0 = performance.now()
  const atTop = () => el.scrollTop <= 0 && !w.more()
  const atEnd = () => el.scrollTop + el.clientHeight >= el.scrollHeight - 1
  let from = frames.length
  for (const until = t0 + seconds * 1000; !atTop() && performance.now() < until;) {
    wheelTo(el, el.scrollTop - step)
    await nextFrame()
  }
  // A bounded run reads both ends at normal speed. Time the intervening jump separately.
  const up = stats(frames.slice(from))
  const upMs = round(performance.now() - t0)
  if (sample && !atTop()) {
    const jump = performance.now()
    while (!atTop() && performance.now() - jump < 30000) {
      wheelTo(el, 0)
      await nextFrame()
    }
    detail.jumpMs = round(performance.now() - jump)
  }
  Object.assign(detail, { up, upMs, reachedTop: atTop(), nodesAtTurn: nodes(), componentsAtTurn: components(), blocksAtTurn: w.blocks() })
  from = frames.length
  for (const until = performance.now() + seconds * 1000; !atEnd() && performance.now() < until;) {
    wheelTo(el, el.scrollTop + step)
    await nextFrame()
  }
  detail.down = stats(frames.slice(from))
  if (sample && !atEnd()) {
    wheelTo(el, el.scrollHeight)
    await sleep(1500)
  }
  detail.returnedToEnd = atEnd()
  w.finish()
}

/** `scroll-jump`: the scrollbar dragged to the top at once, then the middle, then the end. To the
 *  top: the time until the first turn is mounted and in view (`toTopMs`, at most `seconds`); each
 *  jump: the longest frame in the 1.5 s after it. */
async function scrollJump(seconds: number): Promise<void> {
  const { el, log } = transcript()
  const w = watchTranscript(el, log)
  const longestAfter = async (jump: () => void) => {
    const from = frames.length
    jump()
    await sleep(1500)
    return round(Math.max(0, ...frames.slice(from)))
  }
  const start = performance.now()
  const from = frames.length
  wheelTo(el, 0)
  // Each mount above holds the view where it was: dragging to the top again is what a user does.
  while (w.more() && performance.now() - start < seconds * 1000) {
    await nextFrame()
    if (el.scrollTop > 0) wheelTo(el, 0)
  }
  Object.assign(detail, { toTopMs: round(performance.now() - start), reachedTop: !w.more() && el.scrollTop <= 1, topLongest: round(Math.max(0, ...frames.slice(from))), nodesAtTop: nodes(), componentsAtTop: components(), blocksAtTop: w.blocks() })
  await sleep(1500)
  detail.middleLongest = await longestAfter(() => wheelTo(el, el.scrollHeight / 2))
  detail.endLongest = await longestAfter(() => wheelTo(el, el.scrollHeight))
  detail.returnedToEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 1
  w.finish()
}

/** `scroll-hand`: the user scrolls the transcript with the trackpad for `seconds` while a note
 *  says so; frame times, mounts and waits as for the other scroll runs (no drift: the user's own
 *  scrolling can't be told apart from it). */
async function scrollHand(seconds: number): Promise<void> {
  const { el, log } = transcript()
  const note = document.createElement('div')
  note.style.cssText = 'position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:9999;padding:6px 12px;border-radius:8px;background:#000c;color:#fff;font:13px/1.4 system-ui;pointer-events:none'
  document.body.append(note)
  const w = watchTranscript(el, log)
  try {
    for (let left = seconds; left > 0; left--) {
      note.textContent = `Scroll the conversation with the trackpad: up to the first turn and back, fast and slow. ${left} s`
      await sleep(1000)
    }
  }
  finally {
    note.remove()
  }
  Object.assign(detail, { nodesAtEnd: nodes(), componentsAtEnd: components(), blocksAtEnd: w.blocks() })
  w.finish()
}

/** Switch between this view and the previous one `times` times, recording switch → next frame
 *  as input latency. With only one view, an empty one is opened to switch to. */
async function tabSwitch(times = 10): Promise<void> {
  const t = useTabs()
  const here = t.activeId.value
  if (!here) throw new Error('no view')
  const other = t.recent.value[1]?.id ?? t.open({ kind: 'empty' }, { background: true })
  for (let i = 0; i < times; i++) {
    const start = performance.now()
    t.activate(i % 2 ? here : other)
    await nextFrame()
    inputs.push(performance.now() - start)
    await sleep(500)
  }
  t.activate(here)
}

/** Unlike the fixed-rate runs, leave the live turn in place until the last delta is visible.
 *  The synthetic session has no saved replacement, so turn_end would otherwise discard the tail. */
async function finishStream(shape: string, seconds: number) {
  const handle = useTabs().activeSession.value?.handle.value
  const feed = handle !== undefined && feeds.get(handle)
  const source = streamOf(shape, seconds)
  if (!feed || !source) throw new Error(`Cannot feed ${shape}`)
  const end: unknown[] = []
  const start = performance.now()
  await play((frame) => {
    const kind = (frame as { type: string }).type
    if (kind === 'turn_end' || kind === 'agent_end' || kind === 'session_settled') end.push(frame)
    else feed(frame)
  }, source)
  detail.deliveryMs = round(performance.now() - start)
  const live = shown('[data-live-turn]')
  if (!live) throw new Error('Missing live turn')
  try {
    const from = frames.length
    const last = performance.now()
    if (shape === 'code-5000') {
      // The first frame with the last line, including any delay waiting for highlighting.
      detail.tailMs = round(await painted(last, () => !!live.querySelector('pre code')?.textContent.trimEnd().endsWith('// line 4999'), 'Missing final line', 30000))
      const code = live.querySelector('pre code')!
      const source = code.textContent
      if (source.trimEnd().split('\n').length !== 5000) throw new Error('Lost code lines')
      detail.colourMs = round(await painted(last, () => !!code.querySelector('.line span[style]'), 'Visible code never highlighted', 20_000))
      if (code.textContent !== source) throw new Error('Highlighting changed the source')
      detail.tokenNodes = code.getElementsByTagName('*').length
    }
    else {
      const type = shape === 'thinking' ? 'thinking_delta' : 'text_delta'
      feed({ type: 'message_update', messageId: 'perf-reply', assistantMessageEvent: { type, contentIndex: 0, delta: '\n\nEnd of fixture.' } })
      detail.tailMs = round(await painted(last, () => live.textContent.includes('End of fixture.'), 'Missing final delta'))
    }
    await nextFrame()
    detail.finishMax = round(Math.max(0, ...frames.slice(from)))
  }
  finally {
    for (const frame of end) feed(frame)
  }
  detail.settleMs = round(await painted(performance.now(), () => !live.isConnected, 'Turn did not settle'))
}

/** Paste 50,000 characters into the composer `times` times: paste → next frame, then the frames
 *  of the 2 s after it, then clearing it → next frame. */
async function paste(times = 5): Promise<void> {
  const box = composer()
  const text = pasteText(50_000)
  const pasted: number[] = []
  const cleared: number[] = []
  const after: number[] = []
  let withData = true
  for (let i = 0; i < times; i++) {
    const start = performance.now()
    let ev: Event
    try {
      const data = new DataTransfer()
      data.setData('text/plain', text)
      ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })
    }
    catch {
      withData = false
      ev = new Event('paste', { bubbles: true, cancelable: true })
    }
    // A script's paste event reaches the app's handler but never inserts the text: do as the
    // browser would unless the app took it.
    if (box.el.dispatchEvent(ev)) box.insert(text)
    await nextFrame()
    pasted.push(performance.now() - start)
    const from = frames.length
    await sleep(2000)
    after.push(...frames.slice(from))
    const clear = performance.now()
    box.clear()
    await nextFrame()
    cleared.push(performance.now() - clear)
    await sleep(1000)
  }
  detail.paste = stats(pasted)
  detail.afterPaste = stats(after)
  detail.clear = stats(cleared)
  detail.clipboardData = withData
}

/** Open the `/` menu `times` times: `/` and the first two letters of the first command, down
 *  four, up two, Esc; each key's latency to the next frame. The text is cleared after each. */
async function slashMenu(times = 5): Promise<void> {
  const box = composer()
  const items = () => box.el.closest('.composer')?.querySelectorAll(':scope > .bottom-full > button').length ?? 0
  const keys: number[] = []
  let escCloses = true
  for (let i = 0; i < times; i++) {
    const t0 = performance.now()
    press(box, '/', t0, keys)
    await painted(t0, () => items() > 0, 'the / menu did not open (no commands?)')
    const first = box.el.closest('.composer')!.querySelector(':scope > .bottom-full > button .font-mono')?.textContent?.slice(1, 3) ?? ''
    for (const key of [...first, 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp', 'Escape']) {
      await sleep(150)
      press(box, key, performance.now(), keys)
    }
    await sleep(150)
    if (items() > 0) escCloses = false
    box.clear()
    await sleep(500)
  }
  detail.key = stats(keys)
  detail.escCloses = escCloses
}

/** Open and close the palette, the model picker and the usage dialog `times` times each:
 *  trigger → the frame that shows the dialog; closing → the frame where it starts to leave
 *  (`data-state="closed"`: its exit animation runs), and → the frame without it (`Gone`, which
 *  includes that animation). `OpenMax` / `CloseMax`: the longest frame in each phase. */
async function overlays(times = 5): Promise<void> {
  const ui = useUi()
  const dialogs = () => document.querySelectorAll('[role="dialog"]').length
  const showing = () => document.querySelectorAll('[role="dialog"]:not([data-state="closed"])').length
  // Popovers close on Esc from wherever focus is.
  const esc = () => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  const kinds: [string, () => void, () => void][] = [
    ['palette', () => (ui.paletteOpen.value = true), () => (ui.paletteOpen.value = false)],
    ['model', () => ui.modelPickerRequest.value++, esc],
    ['usage', () => (ui.usageOpen.value = true), () => (ui.usageOpen.value = false)],
  ]
  for (const [name, open, close] of kinds) {
    const base = dialogs()
    const opened: number[] = []
    const closed: number[] = []
    const gone: number[] = []
    const openMax: number[] = []
    const closeMax: number[] = []
    const mounted: number[] = []
    const layout: number[] = []
    const pending: number[] = []
    for (let i = 0; i < times; i++) {
      // Whatever style and layout work is already pending lands here, not in `Layout`.
      let t = performance.now()
      void document.body.offsetHeight
      pending.push(performance.now() - t)
      let start = performance.now()
      let from = frames.length
      // Open splits into the script that mounts the dialog (`Mounted`: trigger → in the DOM), its
      // style and layout (`Layout`, forced right then), and the paint of the first frame.
      const watch = new MutationObserver(() => {
        if (showing() <= base) return
        watch.disconnect()
        mounted.push(performance.now() - start)
        t = performance.now()
        void document.body.offsetHeight
        layout.push(performance.now() - t)
      })
      watch.observe(document.body, { childList: true, subtree: true })
      open()
      opened.push(await painted(start, () => showing() > base, `${name} did not open`))
      watch.disconnect()
      await sleep(500)
      openMax.push(Math.max(...frames.slice(from)))
      start = performance.now()
      from = frames.length
      close()
      closed.push(await painted(start, () => showing() <= base, `${name} did not start closing`))
      gone.push(await painted(start, () => dialogs() <= base, `${name} did not close`))
      closeMax.push(Math.max(...frames.slice(from)))
      await sleep(300)
    }
    Object.assign(detail, { [name]: stats(opened), [`${name}Pending`]: stats(pending), [`${name}Mounted`]: stats(mounted), [`${name}Layout`]: stats(layout), [`${name}OpenMax`]: stats(openMax), [`${name}Close`]: stats(closed), [`${name}CloseMax`]: stats(closeMax), [`${name}Gone`]: stats(gone) })
  }
}

/** Resize the window for `seconds`, then back to 1280×820. First half, jumps: three sizes across
 *  the layout breakpoints every 300 ms; per jump, the resize call → the window's `resize` event
 *  (`jumpToEvent`: WebKit lays out and paints the new size before it fires), → the next frame
 *  (`jump`), and the longest frame before the next jump (`jumpMax`). Second half, a drag: the
 *  width in 8 px steps between 1288 and 1528 (no breakpoint between), one step per frame, as an
 *  edge being dragged; `drag` is the frames over it, `dragStep` each call → the next frame. */
async function resize(seconds: number): Promise<void> {
  const sizes = [[900, 700], [1600, 1000], [1280, 820]] as const
  const jump: number[] = []
  const jumpMax: number[] = []
  const jumpToEvent: number[] = []
  const dragStep: number[] = []
  let start = 0
  let evented = false
  const listening = new AbortController()
  addEventListener('resize', () => {
    if (evented) return
    evented = true
    jumpToEvent.push(performance.now() - start)
  }, { capture: true, signal: listening.signal })
  let jumps = 0
  try {
    for (const until = performance.now() + seconds * 500; performance.now() < until; jumps++) {
      const [width, height] = sizes[jumps % sizes.length]!
      start = performance.now()
      evented = false
      const from = frames.length
      await invoke('perf_resize', { width, height })
      await nextFrame()
      jump.push(performance.now() - start)
      await sleep(300)
      jumpMax.push(Math.max(...frames.slice(from)))
    }
    listening.abort()
    await invoke('perf_resize', { width: 1288, height: 820 })
    await sleep(300)
    const dragFrom = frames.length
    for (let i = 0, until = performance.now() + seconds * 500; performance.now() < until; i++) {
      const t = i % 60
      const s = performance.now()
      await invoke('perf_resize', { width: 1288 + 8 * (t < 30 ? t : 60 - t), height: 820 })
      await nextFrame()
      dragStep.push(performance.now() - s)
    }
    detail.drag = stats(frames.slice(dragFrom))
  }
  finally {
    listening.abort()
    await invoke('perf_resize', { width: 1280, height: 820 })
  }
  Object.assign(detail, { jumps, jump: stats(jump), jumpToEvent: stats(jumpToEvent), jumpMax: stats(jumpMax), dragStep: stats(dragStep) })
}

/** Artifact pages (plans/ARTIFACTS.md §4, A3), from the session's artifact folder, where the
 *  runner puts `test/perf/pages/`: each in a sandboxed frame as the stage makes it. Records what
 *  each frame posts, the app document's own CSP reports, the longest stall of the app's timers
 *  (`loop.html` holds the shared main thread for 3 s), and whether loading a page's URL a second
 *  time is refused (its token is good for one load). */
async function artifactPages(): Promise<void> {
  const file = useTabs().activeSession.value?.sessionFile.value
  if (!file) throw new Error('artifact-pages needs a session with a file (a fixture, @t40)')
  const t0 = performance.now()
  const names = new Map<unknown, string>()
  const messages: { t: number, from: string, data: unknown }[] = []
  const appCsp: { t: number, blocked: string, directive: string }[] = []
  const loads: Record<string, number> = {}
  const onMessage = (e: MessageEvent) => messages.push({ t: Math.round(performance.now() - t0), from: names.get(e.source) ?? 'unknown', data: e.data })
  const onCsp = (e: SecurityPolicyViolationEvent) => appCsp.push({ t: Math.round(performance.now() - t0), blocked: e.blockedURI, directive: e.effectiveDirective })
  addEventListener('message', onMessage)
  document.addEventListener('securitypolicyviolation', onCsp)
  let last = performance.now()
  let stall = 0
  const timer = setInterval(() => {
    stall = Math.max(stall, performance.now() - last)
    last = performance.now()
  }, 16)
  const box = document.createElement('div')
  box.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:9999;display:flex;gap:4px'
  document.body.append(box)
  const mount = (label: string, url: string) => {
    const f = document.createElement('iframe')
    f.setAttribute('sandbox', 'allow-scripts')
    f.style.cssText = 'width:160px;height:100px;border:1px solid;background:#fff'
    loads[label] = 0
    f.addEventListener('load', () => loads[label]!++)
    f.src = url
    box.append(f)
    names.set(f.contentWindow, label)
  }
  try {
    const urls: Record<string, string> = {}
    for (const name of ['honest.html', 'hostile.html', 'loop.html']) {
      urls[name] = await host.artifactPage(file, name, 0, [])
      mount(name, urls[name])
    }
    await sleep(4000)
    // The token is spent: the same URL must not load again.
    mount('hostile.html again', urls['hostile.html']!)
    await sleep(5000)
  }
  finally {
    clearInterval(timer)
    removeEventListener('message', onMessage)
    document.removeEventListener('securitypolicyviolation', onCsp)
    box.remove()
  }
  Object.assign(detail, { loads, appTimerStallMs: Math.round(stall), appCsp, messages })
}

/** Close the artifact tab shown in front, if one is: Delete on its lit icon in the strip. */
const closeStage = () => shown('.strip-tabs .icon.on')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))

/** `artifact-open` (plans/ARTIFACTS.md A5): open a page and a document from the fixture's
 *  artifacts (the runner puts `test/perf/pages/` there) on the stage, each twice, until it shows
 *  (the page: its frame loaded), keeping the longest frame of each opening and closing; then
 *  type into the composer with the page open. */
async function artifactOpen(): Promise<void> {
  const open = async (name: string, shows: () => Promise<void>) => {
    const from = frames.length
    const start = performance.now()
    openView('artifact', name)
    await shows()
    const ms = performance.now() - start
    await sleep(1000)
    const longestFrame = round(Math.max(0, ...frames.slice(from)))
    const closing = frames.length
    closeStage()
    await sleep(800)
    return { ms: round(ms), longestFrame, closeLongestFrame: round(Math.max(0, ...frames.slice(closing))) }
  }
  const pageLoads = async () => {
    await waitFor(() => !!shown('.stage iframe.page'), 'the page frame did not appear', 10_000)
    const { promise, resolve } = Promise.withResolvers<Event>()
    shown('.stage iframe.page')?.addEventListener('load', resolve, { once: true })
    await promise
  }
  // A document opens in its editor (W14): CodeMirror lines, its headings styled, no `h1`.
  const docShows = () => waitFor(() => !!shown('.stage .cm-content .cm-line'), 'the document did not show', 10_000).catch(() => {
    throw new Error(`the document did not show; stage shows: ${shown('.stage')?.innerText.replace(/\s+/g, ' ').slice(0, 200) ?? 'no stage'}`)
  })
  try {
    detail.page = await open('honest.html', pageLoads)
    detail.document = await open('notes.md', docShows)
    detail.documentAgain = await open('notes.md', docShows)
    detail.pageAgain = await open('honest.html', pageLoads)
    openView('artifact', 'honest.html')
    await pageLoads()
    await type()
  }
  finally {
    closeStage()
  }
}

/** `artifact-stream`: the stage open on an artifact while omp writes it, 2,000 lines streamed
 *  as tool-call deltas (`streams.ts`), then the write running and ending. */
async function artifactStream(seconds: number): Promise<void> {
  openView('artifact', STREAM_PAGE)
  await waitFor(() => !!shown('.stage'), 'the stage did not open', 10_000)
  let shownChars = 0
  const look = setInterval(() => (shownChars = Math.max(shownChars, shown('.stage .stream')?.textContent?.length ?? 0)), 500)
  try {
    await stream('artifact-stream', seconds)
  }
  finally {
    clearInterval(look)
    closeStage()
  }
  detail.shownChars = shownChars
}

/** Repeat the same 4,000-delta reply, settling between turns. The accelerated workload
 *  stresses turnover, not frame rate: fewer intermediate frames get painted. */
async function soak(seconds: number, fast: boolean): Promise<void> {
  const streamSeconds = fast ? 2 : 20
  // WebKit can still be releasing rendering memory for several seconds after settlement.
  const restMs = fast ? 4000 : 10_000
  const cycles = []
  const domStart = nodes()
  const session = useTabs().activeSession.value
  if (!session) throw new Error('No session to stream into')
  // A disconnected reply can outlive its DOM removal. Compare it with an unrelated object
  // held through the same stream: surviving until a later full collection isn't itself a leak.
  const replies: WeakRef<Element>[] = []
  const controls: WeakRef<object>[] = []
  const remaining = (refs: WeakRef<object>[]) => refs.reduce((n, r) => r.deref() ? n + 1 : n, 0)
  async function reply() {
    const control = {}
    const sample = setTimeout(() => {
      const el = shown('[data-live-turn]')
      if (el) replies.push(new WeakRef(el))
    }, streamSeconds * 500)
    try {
      await stream(fast ? 'prose-2000' : 'prose-200', streamSeconds)
    }
    finally {
      clearTimeout(sample)
    }
    controls.push(new WeakRef(control))
  }
  for (const until = performance.now() + seconds * 1000; performance.now() < until;) {
    const from = frames.length
    const at = Date.now()
    await reply()
    const ended = Date.now()
    if (replies.length !== controls.length) throw new Error(`Reply ${cycles.length + 1} was not visible at mid-stream`)
    await sleep(restMs)
    if (!session.settled.value || session.streaming.value || session.live.value.messages.length || shown('[data-live-turn]')) {
      throw new Error(`Reply ${cycles.length + 1} did not settle during the idle window`)
    }
    const s = stats(frames.slice(from))
    cycles.push({
      at, ended, focused: document.hasFocus(), p95: s.p95, max: s.max, nodes: nodes(), heapMB: heapMB(),
      repliesRemaining: remaining(replies), controlsRemaining: remaining(controls),
    })
  }
  detail.soak = { streamSeconds, restMs, cycles, domStart, domEnd: nodes() }
}

/** Startup with a workspace of thousands of sessions. The report covers the launch: the sidebar's
 *  first rows of `path` (ms since the page started, or since registering the workspace when it
 *  wasn't yet), the DOM quiet again, then "Show N more" → painted and a scroll through them. */
async function startup(path: string, seconds: number): Promise<void> {
  const ws = useWorkspaces()
  const ui = useUi()
  // The workspace lives under the temp folder, which the sidebar hides unless it was added.
  const registered = !ws.byPath(path)
  const from = registered ? performance.now() : 0
  if (registered) await ws.createProject(path, { name: path })
  const collapsed = ui.sidebarCollapsed.value
  ui.sidebarCollapsed.value = false
  try {
    const section = () => [...document.querySelectorAll('section')].find(s => s.querySelector(`[title="${CSS.escape(path)}"]`))
    const rows = () => (section()?.querySelectorAll('.row').length ?? 1) - 1
    await painted(from, () => !!section(), 'the workspace is not in the sidebar', 120_000)
    const header = section()!.querySelector<HTMLElement>(`[title="${CSS.escape(path)}"]`)!
    if (header.getAttribute('aria-expanded') === 'false') header.click()
    const firstRowsMs = await painted(from, () => rows() > 0, 'no session rows', 120_000)
    const settled = await settle(from, 1500, () => !ws.loading.value)
    Object.assign(detail, { firstRowsMs, settledMs: settled.settledMs, registered, sessions: ws.byPath(path)?.sessions.length, settling: stats(frames), nodesSettled: nodes() })
    const more = [...section()!.querySelectorAll('button')].find(b => /^Show \d+ more$/.test(b.textContent?.trim() ?? ''))
    if (!more) return
    const shownBefore = rows()
    const start = performance.now()
    more.click()
    detail.expand = round(await painted(start, () => rows() > shownBefore, 'Show more did not add rows', 60_000))
    detail.rows = rows()
    detail.nodesExpanded = nodes()
    await scroll(seconds, section()!.closest<HTMLElement>('.overflow-y-auto') ?? undefined)
    const fewer = [...section()!.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Show fewer')
    const back = performance.now()
    fewer?.click()
    detail.collapse = round(await painted(back, () => rows() <= shownBefore, 'Show fewer did not remove rows', 60_000))
  }
  finally {
    ui.sidebarCollapsed.value = collapsed
  }
}

/** Cross the target, cancel, then drop a real fixture file and folder without sending them. */
async function fileDrag() {
  const target = shown('.composer')!
  const router = useDropRouter()
  const { x, y, width, height } = target.getBoundingClientRect()
  const scale = isWindows ? devicePixelRatio : 1
  try {
    for (let i = 0; i < 10; i++) {
      const position = new PhysicalPosition((x + width / 2) * scale, (y + (i % 2 ? -12 : height / 2)) * scale)
      const start = performance.now()
      router.dispatch({ type: 'over', position })
      await nextFrame()
      inputs.push(performance.now() - start)
      if (!!target.querySelector('.drop-target.over') !== !(i % 2)) throw new Error('Drop target disagrees with pointer')
      await sleep(180)
    }
  }
  finally {
    router.dispatch({ type: 'leave' })
  }
  await nextFrame()
  if (target.querySelector('.drop-target')) throw new Error('Cancelled drag did not clear')
  const s = useTabs().activeSession.value
  const open = current?.open
  if (!s || s.drafting.value || !open?.file || open.file !== s.sessionFile.value) throw new Error('Expected an empty draft on a fixture')
  const position = new PhysicalPosition((x + width / 2) * scale, (y + height / 2) * scale)
  const measure = current?.workload === 'attachment-input'
  const paths = measure ? [open.file] : [open.file, open.cwd]
  router.dispatch({ type: 'enter', position, paths })
  if (router.hovered.value?.el() !== target) throw new Error('Drop missed the editor')
  const start = performance.now()
  router.dispatch({ type: 'drop', position, paths })
  if (measure) {
    detail.feedbackMs = round(await painted(start, () => !!target.querySelector('[data-attachment]'), 'No attachment feedback'))
    inputs.length = 0
    const typing = type(48)
    detail.estimateMs = round(await painted(start, () => !!target.querySelector('[data-attachment]:not([data-attachment="busy"], [data-attachment="error"])'), 'No attachment estimate'))
    await typing
    const remove = target.querySelector<HTMLButtonElement>('button[aria-label^="Remove "]')
    if (!remove || !s.draft.files.value.includes(open.file)) throw new Error('Missing attached file or Remove control')
    remove.click()
    await painted(performance.now(), () => !s.draft.files.value.length && !target.querySelector('[data-attachment]'), 'Attachment did not clear')
    detail.cleared = Date.now()
    await sleep(3000)
    return
  }
  await waitFor(() => s.draft.files.value.includes(paths[0]!) && s.draft.text.value.includes(open.cwd), 'Missing attachment or folder path')
  s.draft.files.value = []
  composer().clear()
  await nextFrame()
}

/** `home-N` (QoL1 P2): N projects under `path`, 20 sessions each. Adds the project folders (the
 *  sidebar hides the temp folder), then opens Settings and Home in turn, twice, keeping the
 *  longest frame of each opening; filters Home's projects as typed; and counts the sidebar's
 *  projects with and without a session open in the oldest one. */
async function home(path: string): Promise<void> {
  const ws = useWorkspaces()
  const t = useTabs()
  const ui = useUi()
  ui.sidebarCollapsed.value = false
  await waitFor(() => !ws.loading.value, 'the session index did not load', 120_000)
  const folders = [...new Set(ws.sessions.value.map(s => s.cwd).filter(c => c.startsWith(`${path}/`)))].sort()
  let added = 0
  for (const f of folders) {
    if (ws.byPath(f)) continue
    await ws.createProject(f, { name: f.split('/').at(-1) })
    added++
  }
  await sleep(1500)
  const longest = async (open: () => void) => {
    const from = frames.length
    open()
    await sleep(1200)
    return round(Math.max(0, ...frames.slice(from)))
  }
  const settingsFrames: number[] = []
  const homeFrames: number[] = []
  for (let i = 0; i < 2; i++) {
    settingsFrames.push(await longest(() => t.open({ kind: 'settings' })))
    homeFrames.push(await longest(() => t.open({ kind: 'empty' })))
  }
  const cards = () => document.querySelectorAll('.card:not(.add)').length
  const sidebarProjects = () => document.querySelectorAll('nav.side section[data-project]').length
  Object.assign(detail, { projects: folders.length, added, settingsLongest: settingsFrames, homeLongest: homeFrames, cards: cards(), sidebarProjects: sidebarProjects() })
  // Filter as typed in the full collection, not Home's recent cards.
  shown('button[aria-label="All projects"]')?.click()
  await nextFrame()
  detail.allCards = cards()
  const filter = shown('input[aria-label="Filter projects"]')
  if (filter instanceof HTMLInputElement) {
    filter.focus()
    for (const q of ['p', 'pr', 'pro', 'proj', 'project-1', 'project-12']) {
      const start = performance.now()
      filter.value = q
      filter.dispatchEvent(new Event('input', { bubbles: true }))
      await nextFrame()
      inputs.push(performance.now() - start)
      await sleep(150)
    }
    await nextFrame()
    detail.filtered = cards()
    filter.value = ''
    filter.dispatchEvent(new Event('input', { bubbles: true }))
  }
  await nextFrame()
  await sleep(350)
  const card = shown('.home .card:not(.add):not(:hover)')
  if (!filter) throw new Error('Expected project filter')
  if (card) {
    const { x, y, width, height } = card.getBoundingClientRect()
    const start = frames.length
    let painted = 0
    for (let i = 0; i < 60; i++) {
      card.dispatchEvent(new PointerEvent(i ? 'pointermove' : 'pointerenter', {
        clientX: x + 1 + (width - 2) * i / 59, clientY: y + height / 2, pointerType: 'mouse', bubbles: !!i,
      }))
      await nextFrame()
      if (card.hasAttribute('data-lit') && card.style.getPropertyValue('--spot')) painted++
    }
    const expected = current?.preset !== 'minimal' && matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches
    if (painted !== (expected ? 60 : 0)) throw new Error(`Spotlight: ${painted}/60 frames, expected ${expected}, visible ${document.visibilityState}, card ${!!card.dataset.project}, connected ${card.isConnected}`)
    detail.litFrames = painted
    card.dispatchEvent(new PointerEvent('pointerleave'))
    if (card.hasAttribute('data-lit')) throw new Error('Spotlight remained after leaving')
    detail.spotlight = stats(frames.slice(start))
  }
  else throw new Error('Expected project cards')
  ui.paletteOpen.value = true
  await waitFor(() => !!shown('[aria-label="Result type"]'), 'No search filters')
  const filters = shown('[aria-label="Result type"]')!.querySelectorAll('button')
  const from = frames.length
  for (const filter of [...filters].reverse()) {
    filter.click()
    await nextFrame()
    if (filter.getAttribute('aria-pressed') !== 'true') throw new Error('Late filter selection')
    await sleep(200)
  }
  detail.filters = stats(frames.slice(from))
  if (filters.length < 2) throw new Error('Missing filter choices')
  for (const button of [filters[1]!, filters[0]!, filters[1]!]) {
    button.click()
    await nextFrame()
  }
  await sleep(300)
  if (filters[1]!.getAttribute('aria-pressed') !== 'true') throw new Error('Filter reversal lost')
  ui.paletteOpen.value = false
  await nextFrame()
  // A session open in the oldest project keeps that project in the sidebar.
  const oldest = ws.workspaces.value.filter(w => w.path.startsWith(`${path}/`)).at(-1)
  const latest = oldest?.sessions[0]
  if (oldest && latest) {
    const id = t.openSession({ cwd: latest.cwd, workspaceId: oldest.id, file: latest.file })
    await sleep(1500)
    detail.sidebarWithOldOpen = sidebarProjects()
    await t.close(id)
  }
}

/** `sweep` (plans/W25-performance.md §3.4): in a session on a repository with 300 changed files,
 *  open each sidebar view, then each Settings section, in turn. Per view: open → the next frame
 *  (`<view>First`) and the longest frame in the 1.5 s after (`<view>Longest`); DOM nodes after
 *  all the views (`nodesViews`). */
async function sweep(): Promise<void> {
  const ui = useUi()
  const t = useTabs()
  const front = t.activeId.value
  const time = async (name: string, open: () => void) => {
    const from = frames.length
    const start = performance.now()
    open()
    await nextFrame()
    detail[`${name}First`] = round(performance.now() - start)
    await sleep(1500)
    detail[`${name}Longest`] = round(Math.max(0, ...frames.slice(from)))
  }
  for (const v of ['overview', 'artifacts', 'outline', 'loaded', 'memory', 'git'] as const) await time(v, () => openView(v))
  detail.nodesViews = nodes()
  ui.sidePanelOpen.value = false
  await sleep(500)
  const settings = t.open({ kind: 'settings' })
  await sleep(1500)
  for (const s of ['appearance', 'notifications', 'modes', 'projects', 'accounts', 'models', 'memory', 'mcp', 'plugins', 'omp', 'shortcuts', 'about'] as const) {
    await time(`settings-${s}`, () => (ui.settingsSection.value = s))
  }
  await t.close(settings)
  if (front) t.activate(front)
}

/** `question-scroll@t40`: exercise the real request controls and reducer on a generated history.
 *  No answers or prompts leave the fixture. Only ids, geometry and input kinds enter the trace. */
async function questionScroll(): Promise<void> {
  const tabs = useTabs()
  const s = tabs.activeSession.value
  const file = current?.open?.file
  const handle = s?.handle.value
  const feed = handle !== undefined && feeds.get(handle)
  if (!s || !feed || !file || s.sessionFile.value !== file || s.drafting.value || s.dialogs.value.length
    || !(await host.sessionList()).some(m => m.file === file && m.title?.startsWith('perf '))) throw new Error('Expected an empty composer on a generated session')
  const { el, log } = transcript()
  const island = el.querySelector<HTMLElement>('.island')!
  const slot = island.querySelector<HTMLElement>('.slot')!
  const card = () => slot.querySelector<HTMLElement>('.ask')!
  const following = () => log.dataset.following === 'true'
  const point = () => {
    const line = el.getBoundingClientRect().top + Number.parseFloat(getComputedStyle(el).scrollPaddingTop)
    const entry = [...log.querySelectorAll<HTMLElement>('.msg, [data-live-turn]')].find(n => n.getBoundingClientRect().bottom > line)
    return entry && ([...entry.querySelectorAll<HTMLElement>(':scope > .answer > *')].find(n => n.getBoundingClientRect().bottom > line) ?? entry)
  }
  const offset = (n: Element) => n.getBoundingClientRect().top - el.getBoundingClientRect().top
  let reading: { node: Element, at: number } | undefined
  let phase = 'opening'
  let awayMax = 0
  let driftMax = 0
  let settledMax = 0
  let moving = false
  let wrongIntent = false
  let stolenFocus = false
  let queuedWithDraft = false
  const scrollTrace: object[] = []
  const verbose = current?.workload !== 'question-light'
  const actions: { phase: string, action: string, at: number, ms: number, worst: number }[] = []
  const mark = (action: string) => {
    const start = performance.now()
    const from = frames.length
    const name = phase
    return () => actions.push({ phase: name, action, at: round(start - since), ms: round(performance.now() - start), worst: round(Math.max(0, ...frames.slice(from))) })
  }
  function sample(event: string, check = false) {
    if (tabs.activeSession.value !== s) {
      if (event === 'focusin') stolenFocus = true
      return
    }
    if (!verbose && !check) return
    const top = el.scrollTop
    const range = el.scrollHeight - el.clientHeight
    const delta = reading ? offset(reading.node) - reading.at : range - top
    // While the card folds the old offset may be outside the scroll range. Keep testing the
    // original anchor: as soon as output restores that range, it must come back.
    const drift = reading ? Math.abs(Math.max(0, Math.min(range, top + delta)) - top) : Math.abs(delta)
    if (check) {
      if (reading) driftMax = Math.max(driftMax, drift)
      else awayMax = Math.max(awayMax, drift)
      if (event === 'settled') settledMax = Math.max(settledMax, drift)
      if ((!moving && following() === !!reading) || (reading && !reading.node.isConnected)) wrongIntent = true
    }
    if (!verbose) return
    const visible = point()
    scrollTrace.push({
      ms: round(performance.now() - since), phase, event, focus: document.activeElement?.tagName,
      dialog: s?.dialogs.value[0]?.id, entry: visible?.closest('.msg')?.id ?? 'live', offset: visible && round(offset(visible)),
      following: following(), top, height: el.scrollHeight, viewport: el.clientHeight, composer: island.offsetHeight,
      check, delta: round(delta), drift: round(drift),
    })
  }
  const box = composer()
  const record = (e: Event) => sample(e.type)
  const events = verbose ? ['focusin', 'click', 'keydown', 'wheel', 'scroll', 'transcript-write'] : ['focusin']
  for (const type of events) el.addEventListener(type, record, true)
  // As in heldEnd, after Transcript's correction but before paint. Also observe the island:
  // its collapse and simultaneous growth of the reply can cancel one another out.
  const sizes = new ResizeObserver(() => sample('layout', true))
  for (const n of [el, log, log.parentElement!, island]) sizes.observe(n)
  const send = host.send
  const prompt = s.prompt
  const answered: string[] = []
  let notes = 0
  host.send = async (h, frame) => {
    if (h !== handle || !('id' in frame) || typeof frame.id !== 'string' || !frame.id.startsWith('perf-scroll-')) return send(h, frame)
    answered.push(frame.id)
    if (frame.id === 'perf-scroll-form') queuedWithDraft = s.queue.value?.followUp.length === 3 && !!s.draft.text.value
    sample('answer')
    if (frame.id === 'perf-scroll-fail') throw new Error('Perf fixture: answer rejected')
  }
  s.prompt = async (text) => {
    if (!text.startsWith('Notes on my answers:')) throw new Error('Unexpected fixture prompt')
    notes++
    sample('notes')
  }
  const options = Array.from({ length: 18 }, (_, i) => ({ label: `Option ${i}` }))
  const ask = { method: 'ask', questions: [{ id: 'q', question: 'Pick one', options }] }
  const form = { method: 'form', html: `<form><fieldset><legend>Choose</legend>${options.map((o, i) => `<label><input type="radio" name="pick" value="${i}">${o.label}</label>`).join('')}</fieldset></form>` }
  const dialog = (id: string, request: object) => feed({ type: 'extension_ui_request', id: `perf-scroll-${id}`, ...request })
  const until = (test: () => boolean, what: string) => painted(performance.now(), test, `${phase}: ${what}`)
  const open = async (id: string, request: object) => {
    phase = id
    feed({ type: 'agent_start' })
    const feedback = mark('first feedback')
    const ready = mark('choices visible')
    dialog(id, request)
    await until(() => slot.classList.contains('open') && slot.offsetHeight > 0, 'no visible request')
    feedback()
    if (slot.offsetHeight < card().offsetHeight) await until(() => slot.offsetHeight >= card().offsetHeight, 'card did not open')
    ready()
    const body = card().querySelector<HTMLElement>('.q')!
    const choices = body.querySelectorAll<HTMLButtonElement>('.qopt')
    const footer = card().querySelector<HTMLElement>('.qfoot')!
    if (choices[0]!.querySelector('span')!.offsetLeft !== choices[9]!.querySelector('span')!.offsetLeft) throw new Error('Choices lose alignment after 9')
    for (const top of [body.scrollHeight, 0]) {
      body.scrollTop = top
      const rect = footer.getBoundingClientRect()
      if (rect.top < body.getBoundingClientRect().bottom - 1 || rect.bottom > Math.min(innerHeight, card().getBoundingClientRect().bottom)) throw new Error('Question actions not visible')
    }
    sample('open')
  }
  const key = (key: string) => card().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  const click = (selector: string) => {
    const panel = card()
    const button = panel.querySelector<HTMLElement>(selector)!
    if (button.getBoundingClientRect().bottom > panel.getBoundingClientRect().bottom) panel.scrollTop = panel.scrollHeight
    button.focus({ preventScroll: true })
    button.click()
  }
  const readUp = async (px: number) => {
    moving = true
    wheelTo(el, el.scrollTop - px)
    const node = point()
    if (!node) throw new Error('No reading anchor')
    reading = { node, at: offset(node) }
    await until(() => !following(), 'manual scroll lost')
    moving = false
    sample('reading', true)
  }
  let dismissal: Promise<void> | undefined
  const submit = (byKey = true) => {
    const feedback = mark('dismiss feedback')
    const done = mark('dismiss complete')
    if (byKey) key('Enter')
    else click('.qfoot button:last-child')
    dismissal = (async () => {
      await until(() => !slot.classList.contains('open'), 'dismiss not acknowledged')
      feedback()
      if (slot.offsetHeight) await until(() => !slot.offsetHeight, 'card did not close')
      done()
    })()
  }
  const closed = async () => {
    await dismissal
    if (s.dialogs.value.length) throw new Error('Dialog still pending')
  }
  const resume = async (thought = false) => {
    sample('resume')
    const delta = `${TYPED}\n\n`.repeat(18)
    if (thought) {
      feed({ type: 'message_update', messageId: 'perf-scroll', assistantMessageEvent: { type: 'thinking_delta', delta } })
      await until(() => (log.querySelector<HTMLElement>('[data-live-turn] .thought-row.live')?.offsetHeight ?? 0) > el.clientHeight, 'thought did not grow')
    }
    const resumed = mark('resumed and anchored')
    feed({ type: 'message_update', messageId: 'perf-scroll', assistantMessageEvent: { type: 'text_delta', delta } })
    await closed()
    await until(() => (log.querySelector<HTMLElement>('[data-live-turn] .answer')?.offsetHeight ?? 0) > el.clientHeight, 'reply did not resume')
    await nextFrame()
    sample('resumed', true)
    resumed()
    await sleep(500)
    sample('settled', true)
    for (const type of ['turn_end', 'agent_end', 'session_settled']) feed({ type })
    await until(() => !s.streaming.value && !s.live.value.messages.length, 'reply did not settle')
    await nextFrame()
    sample('settled', true)
  }
  const latest = async () => {
    moving = true
    if (!following()) island.querySelector<HTMLElement>('.to-end')!.click()
    reading = undefined
    await until(following, 'Jump to latest failed')
    moving = false
    sample('latest', true)
  }
  try {
    detail.width = island.offsetWidth
    await open('ask', ask)
    key('1')
    submit()
    await resume(true)

    // Regression: the browser clamps a reader 225px above the end when a 490px slot closes.
    // The first resumed output used to carry that reader a full reply away.
    await open('clamp', ask)
    await readUp(225)
    key('1')
    submit()
    await closed()
    await resume()
    await latest()

    phase = 'queue'
    box.insert(TYPED.repeat(2).trim())
    feed({ type: 'queue_update', steering: [], followUp: ['One', 'One', 'Three'] })
    await until(() => !!s.draft.text.value && !!island.querySelector('[aria-label="Queued messages"]'), 'draft or queue missing')
    const draft = s.draft.text.value
    const expand = island.querySelector<HTMLElement>('[aria-label="Queued messages"] [aria-expanded]')!
    const expanded = mark('expand duplicates')
    expand.click()
    await until(() => island.querySelectorAll('.queue-shelf li').length === 3 && !!island.querySelector('.queue-shelf li:nth-child(2) button')?.textContent?.includes('Duplicate'), 'missing duplicate')
    expanded()
    if (current?.workload !== 'question-tight') {
      const collapsed = mark('collapse')
      expand.click()
      await until(() => island.querySelectorAll('.queue-shelf li').length === 1, 'queue did not collapse')
      collapsed()
    }
    await open('form', { ...form, html: form.html.replace('</form>', '<label>Detail<input name="detail"></label></form>') })
    const selected = mark('choice')
    click('.qopt')
    await until(() => !!card().querySelector('.qopt[aria-pressed="true"]'), 'choice not checked')
    selected()
    click('.qnote button')
    await nextFrame()
    const note = card().querySelector<HTMLInputElement>('.qnote input')!
    note.value = 'Fixture note'
    note.dispatchEvent(new Event('input', { bubbles: true }))
    const focused = mark('next field')
    click('.qfoot button:last-child')
    await until(() => !!card().querySelector('.q input:focus'), 'next field did not take focus')
    focused()
    submit(false)
    await resume()
    detail.draftPreserved = s.draft.text.value === draft
    feed({ type: 'queue_update', steering: [], followUp: [] })
    box.clear()
    await nextFrame()

    await open('override', form)
    click('.qopt')
    submit(false)
    await nextFrame()
    await readUp(950)
    await resume()

    const work = [...log.querySelectorAll<HTMLElement>('.work[aria-expanded="false"]')].findLast(n => n.getBoundingClientRect().bottom < el.getBoundingClientRect().top)
    if (work) {
      work.click()
      await nextFrame()
      const tool = work.parentElement?.querySelector<HTMLElement>('.tool-row[aria-expanded="false"]')
      tool?.click()
      await nextFrame()
      work.click()
      await nextFrame()
      sample('settled', true)
    }
    phase = 'cancel'
    const away = mark('switch away')
    let returned: () => void
    const here = tabs.activeId.value!
    const hadHome = tabs.tabs.value.some(t => t.kind === 'empty')
    const other = tabs.open({ kind: 'empty' })
    try {
      await nextFrame()
      away()
      feed({ type: 'agent_start' })
      dialog('cancel', ask)
      dialog('approval', { method: 'select', title: 'Allow tool: read', approval: true, options: ['Approve', 'Deny'] })
      dialog('fail', ask)
      await until(() => s.dialogs.value.length === 3, 'missing consecutive requests')
      await nextFrame()
    }
    finally {
      returned = mark('return to request')
      tabs.activate(here)
      if (!hadHome) await tabs.close(other)
    }
    await until(() => slot.offsetHeight > 0 && !!card().querySelector('.qopt'), 'request did not survive switching tabs')
    returned()
    card().focus({ preventScroll: true })
    const cancelled = mark('cancel')
    key('Escape')
    await until(() => s.dialogs.value[0]?.method === 'select' && !card().querySelector('.qopt'), 'cancel failed')
    cancelled()
    const approval = mark('dismiss approval')
    key('Escape')
    await until(() => s.dialogs.value[0]?.id === 'perf-scroll-fail' && !!card().querySelector('.qopt'), 'approval did not close')
    approval()
    key('1')
    submit()
    await resume()
    await latest()
    const scrollPass = !wrongIntent && !stolenFocus && queuedWithDraft && detail.draftPreserved && notes === 1 && answered.length === 7
      && Math.max(awayMax, driftMax) <= 1 && settledMax === 0
    detail.actions = actions
    detail.slowFrames = frames.flatMap((ms, i) => {
      if (ms <= 33.4) return []
      const at = round(frameAt[i]!)
      const overlaps = actions.filter(a => a.at <= at && a.at + a.ms >= at - ms)
      return [{ at, ms: round(ms), during: overlaps.map(a => `${a.phase}: ${a.action}`) }]
    })
    Object.assign(detail, {
      scrollPass, awayMax: round(awayMax), driftMax: round(driftMax), settledMax: round(settledMax), wrongIntent, stolenFocus,
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches, queuedWithDraft, notes, answered, scrollTrace,
    })
  }
  finally {
    host.send = send
    s.prompt = prompt
    sizes.disconnect()
    for (const type of events) el.removeEventListener(type, record, true)
  }
}

/** Duplicate the generated conversation without moving its writer, then return to its draft. */
async function duplicateSession(): Promise<void> {
  const tabs = useTabs()
  const original = tabs.activeId.value
  const s = tabs.activeSession.value
  const file = current?.open?.file
  const meta = file && (await host.sessionList()).find(m => m.file === file)
  if (!original || !s || !meta || s.sessionFile.value !== file || !meta.title?.startsWith('perf ')) throw new Error('Expected a generated session')
  const before = s.handle.value
  const draft = 'Keep in original'
  const input = composer()
  input.insert(draft)
  await nextFrame()
  const start = performance.now()
  const pending = tabs.duplicateSession(meta)
  const blocked = !!tabs.duplicateBlock(meta)
  await pending
  const id = tabs.activeId.value
  if (!id || id === original) throw new Error('Duplicate did not open a new tab')
  try {
    const copy = tabs.activeSession.value
    if (!blocked || !copy || copy.handle.value === before || copy.sessionFile.value === file
      || copy.state.value?.sessionName !== `Copy of ${meta.title}` || copy.draft.text.value) {
      throw new Error('Copy did not retain independent identity, name and draft')
    }
    await waitFor(() => copy.items.value.length === s.items.value.length, 'Copy history did not finish loading', 10_000)
    detail.duplicateMs = round(performance.now() - start)
    tabs.activate(original)
    await nextFrame()
    if (s.handle.value !== before || s.sessionFile.value !== file || s.draft.text.value !== draft) throw new Error('Original writer or draft changed')
    detail.sourcePreserved = true
  }
  finally {
    input.clear()
    await tabs.close(id)
  }
}

async function workload(name: string, seconds: number): Promise<void> {
  switch (name) {
    case 'open': return
    case 'idle': return sleep(seconds * 1000)
    // Idle with the probe's frame loop stopped: what the app alone costs at rest (CPU from the
    // runner's samples; no frame stats).
    // `idle-cpu-blur`: the same with nothing focused, so no caret blinks.
    case 'idle-cpu-blur':
    case 'idle-cpu': {
      if (name === 'idle-cpu') {
        const box = composer()
        await painted(performance.now(), () => document.activeElement === box.el, 'Missing idle caret')
      }
      else if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      recording = false
      // Whatever still asks for frames, and running animations, keep an idle webview drawing.
      const raf = window.requestAnimationFrame
      const callers = new Map<string, number>()
      window.requestAnimationFrame = (cb) => {
        const at = new Error('raf').stack?.split('\n').slice(1, 6).map(l => l.trim().replace(/^.*\/_nuxt\//, '')).join(' < ') ?? '?'
        callers.set(at, (callers.get(at) ?? 0) + 1)
        return raf.call(window, cb)
      }
      await sleep(seconds * 1000)
      window.requestAnimationFrame = raf
      idleWho = {
        raf: Object.fromEntries([...callers].sort((a, b) => b[1] - a[1]).slice(0, 8)),
        animations: document.getAnimations().filter(a => a.playState === 'running').map((a) => {
          const target = (a.effect as KeyframeEffect | null)?.target
          const what = a instanceof CSSAnimation ? a.animationName : a instanceof CSSTransition ? `transition ${a.transitionProperty}` : 'script'
          return `${what} on ${target?.tagName.toLowerCase()}.${String(target?.className).slice(0, 60)}`
        }),
        focus: document.activeElement?.tagName.toLowerCase(),
      }
      recording = true
      return resumeFrames()
    }
    case 'scroll': return scroll(seconds)
    case 'queue-actions': return queueActions(current!, detail)
    case 'recovery': return recovery(current!.files!, current!.workspace!, detail)
    case 'question-scroll':
    case 'question-light':
    case 'question-tight': return questionScroll()
    case 'scroll-read': return scrollAll(seconds, 60)
    case 'scroll-fast': return scrollAll(seconds, 400)
    case 'scroll-read-sample': return scrollAll(seconds, 60, true)
    case 'scroll-fast-sample': return scrollAll(seconds, 400, true)
    case 'scroll-jump': return scrollJump(seconds)
    case 'scroll-hand': return scrollHand(seconds)
    case 'sweep': return sweep()
    case 'duplicate': return duplicateSession()
    case 'type': return type(Math.min(200, seconds * 12))
    case 'type-during-stream':
      await Promise.all([stream('prose-200', seconds), type(Math.min(200, seconds * 12))])
      return
    case 'tab-switch': return tabSwitch()
    case 'attachment-input':
    case 'file-drag': return fileDrag()
    case 'paste-50k': return paste()
    case 'slash-menu': return slashMenu()
    case 'overlays': return overlays()
    case 'artifact-pages': return artifactPages()
    case 'artifact-open': return artifactOpen()
    case 'artifact-stream': return artifactStream(seconds)
    case 'resize': return resize(seconds)
    case 'soak':
    case 'soak-fast': return soak(seconds, name === 'soak-fast')
    default: return heldEnd(() => name.startsWith('finish-') ? finishStream(name.slice(7), seconds) : stream(name, seconds))
  }
}

/** Wait until `ready` and the DOM has had no added, removed or changed text for `settleMs`.
 *  Attributes are left out: the field restyles the island many times a second. */
async function settle(start: number, settleMs: number, ready: () => boolean): Promise<OpenTimes> {
  let first: number | undefined
  let last = performance.now()
  const mo = new MutationObserver(() => {
    last = performance.now()
    if (first === undefined && shown('[id^="entry-"]')) first = last - start
  })
  mo.observe(document.body, { childList: true, subtree: true, characterData: true })
  try {
    // A stall shows as this loop's timer firing late: that is work still going on (layout, GC,
    // async parses) even when the DOM didn't change, so it restarts the quiet period too.
    for (let tick = performance.now(), deadline = start + 180_000; !ready() || performance.now() - last < settleMs;) {
      if (performance.now() > deadline) throw new Error('did not settle within 180 s')
      await sleep(50)
      const now = performance.now()
      if (now - tick > 100) last = now
      tick = now
    }
  }
  finally {
    mo.disconnect()
  }
  return { firstContentMs: first === undefined ? null : round(first), settledMs: round(last - start) }
}

/** One run: preset and kill-switches, open (or the empty view), settle, workload, report.
 *  `startup-N` opens nothing and keeps everything since the page started in its report. */
async function run(cfg: RunConfig) {
  // app.vue creates the singletons in its setup; the probe acts after mount and shares them.
  const t = useTabs()
  const { settings, ready } = useSettings()
  await ready
  // Applied without saving, and put back after: a run must not change the user's settings.
  const { appearance, composer: composerSettings } = settings.value
  if (cfg.preset) settings.value = { ...settings.value, appearance: { ...appearance, layout: cfg.preset } }
  if (cfg.markdown !== undefined) settings.value = { ...settings.value, composer: { ...settings.value.composer, markdown: cfg.markdown } }
  off(cfg.off ?? [])
  current = cfg
  tracing = !!cfg.trace
  let id: string | undefined
  try {
    const seconds = cfg.seconds ?? 20
    if (cfg.workload === 'question-tight') {
      await invoke('perf_resize', { width: 780, height: 560 })
      await waitFor(() => innerWidth === 780 && innerHeight <= 560, 'short window not applied')
    }
    if (/^(startup|home)-\d+$/.test(cfg.workload)) {
      if (!cfg.workspace) throw new Error(`${cfg.workload} runs need a workspace`)
      await (cfg.workload.startsWith('home') ? home(cfg.workspace) : startup(cfg.workspace, seconds))
      return report()
    }
    if (cfg.workload === 'open') reset()
    const start = performance.now()
    let open: OpenTimes | undefined
    if (cfg.open) {
      const { cwd, file } = cfg.open
      const tab = t.openSession({ cwd, workspaceId: workspaceId(cwd), file })
      id = tab
      open = await settle(start, cfg.settleMs ?? 1500, () => {
        const s = t.sessionOf(tab)
        if (s?.phase.value === 'exited') throw new Error(s.exit.value ?? 'the session exited')
        return !!s && s.phase.value !== 'starting'
      })
      if (t.activeId.value !== tab || (file && t.activeSession.value?.sessionFile.value !== file)) throw new Error('Wrong foreground session')
      if (open.firstContentMs !== null) performance.measure('open:first-content', { start, duration: open.firstContentMs })
      performance.measure('open:settled', { start, duration: open.settledMs })
    }
    else {
      t.open({ kind: 'empty' })
      await settle(start, cfg.settleMs ?? 1500, () => true)
    }
    if (cfg.workload !== 'open') reset()
    if (cfg.markdown !== undefined && !!shown('.composer .ProseMirror') !== cfg.markdown) throw new Error('Wrong composer editor')
    detail.markdown = !!shown('.composer .ProseMirror')
    detail.startNodes = nodes()
    // Opening only: the transcript's whole style and layout from scratch, timed apart from any
    // script: taken out of the layout, then put back and laid out at once.
    const scroller = cfg.trace && cfg.workload === 'open' && open && shown('.island')?.closest<HTMLElement>('.overflow-y-auto')
    if (scroller) {
      const top = scroller.scrollTop
      scroller.style.display = 'none'
      void document.body.offsetHeight
      const t0 = performance.now()
      scroller.style.display = ''
      void document.body.offsetHeight
      detail.coldLayout = round(performance.now() - t0)
      scroller.scrollTop = top
    }
    let focusChanged = false
    const changed = () => (focusChanged = true)
    window.addEventListener('blur', changed)
    window.addEventListener('focus', changed)
    try {
      if (/^tabs-\d+$/.test(cfg.workload)) await manyTabs(cfg.files ?? [], cfg.open?.cwd ?? '', seconds)
      else await workload(cfg.workload, seconds)
      return { ...report(), focusChanged, ...(open && { open }) }
    }
    finally {
      window.removeEventListener('blur', changed)
      window.removeEventListener('focus', changed)
    }
  }
  finally {
    current = undefined
    tracing = false
    off([])
    settings.value = { ...settings.value, appearance, composer: composerSettings }
    if (id) await t.close(id)
    if (cfg.workload === 'question-tight') await invoke('perf_resize', { width: 1280, height: 820 })
  }
}

async function runAll(config: PerfConfig): Promise<void> {
  label = config.label ?? ''
  // The saved views are restored asynchronously; opening before that would be overridden.
  while (!useTabs().activeId.value) await sleep(50)
  for (const r of config.runs) {
    console.info('[perf]', 'run', r.name)
    let out: object
    try {
      out = await run({ settleMs: config.settleMs, ...r })
    }
    catch (e) {
      console.info('[perf]', r.name, 'failed:', e)
      out = { name: r.name, error: e instanceof Error ? e.message : String(e) }
    }
    await invoke('perf_report', { name: r.name, report: out }).catch(e => console.error('[perf] report', e))
  }
  console.info('[perf]', 'done')
  await invoke('perf_exit')
}

/** A corner readout of frame rate, p95 and DOM size, every half second. */
function hud(): void {
  const el = document.createElement('div')
  el.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:9999;padding:4px 8px;border-radius:6px;background:#000c;color:#fff;font:11px/1.4 ui-monospace,monospace;white-space:pre;pointer-events:none'
  document.body.append(el)
  let seen = 0
  setInterval(() => {
    if (seen > frames.length) seen = 0
    const s = stats(frames.slice(seen))
    seen = frames.length
    el.textContent = `${s.count * 2} fps  p95 ${s.p95}  max ${s.max} ms\n${document.getElementsByTagName('*').length} nodes`
  }, 500)
}

/** Turn the probe on. `param` is the `?perf` value: `hud` and `off:<names>`, joined with `;`. */
export function startProbe(app: NuxtApp, opts: { build: 'dev' | 'prod', param: string, config: PerfConfig | null }): void {
  build = opts.build
  enablePerf()

  // The session index the sidebar is built from, at startup and on every refresh.
  const sessionList = host.sessionList
  host.sessionList = () => perfSpan('session_list', sessionList)
  // Sessions attach after the plugins ran, so every session's callback is captured here, and
  // let go of when its process closes: the callback holds the whole session (W25 §6.6).
  const attach = host.attach
  host.attach = (handle, onFrame) => {
    feeds.set(handle, onFrame)
    return attach(handle, onFrame)
  }
  const close = host.close
  host.close = (handle) => {
    feeds.delete(handle)
    return close(handle)
  }

  const port = new MessageChannel()
  let rendered = 0
  let renderFrom = 0
  port.port1.onmessage = () => (traceRender[rendered] = performance.now() - renderFrom)
  const tick = (now: number, last: number) => {
    frames.push(now - last)
    frameAt.push(now - since)
    if (tracing) {
      traceDom[frames.length - 1] = { ...dom }
      renderFrom = performance.now()
      rendered = frames.length - 1
      void document.body.offsetHeight
      traceLayout[rendered] = performance.now() - renderFrom
      port.port2.postMessage(null)
    }
    if (recording) requestAnimationFrame(next => tick(next, now))
  }
  resumeFrames = () => requestAnimationFrame(now => requestAnimationFrame(next => tick(next, now)))
  resumeFrames()

  // Key → the frame after it, for keys typed into the composer by hand (`type` times its own).
  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted || !(e.target instanceof Element) || !e.target.closest('.composer')) return
    const start = performance.now()
    requestAnimationFrame(() => inputs.push(performance.now() - start))
  }, true)

  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      const xs = spans.get(e.name) ?? []
      xs.push(e.duration)
      spans.set(e.name, xs)
      if (tracing) traceSpans.push({ name: e.name, start: e.startTime, end: e.startTime + e.duration })
    }
    // The observer has them; the timeline's buffer would grow for the whole run.
    performance.clearMeasures()
  }).observe({ type: 'measure' })
  // WebKit has neither entry type; Chromium has both and the newer one says more.
  const long = ['long-animation-frame', 'longtask'].find(t => PerformanceObserver.supportedEntryTypes?.includes(t))
  if (long) {
    const xs: number[] = longTasks = []
    new PerformanceObserver(list => void xs.push(...list.getEntries().map(e => e.duration))).observe({ type: long })
  }

  // Observer callbacks run inside the rendering step, so their time hides in a frame's length
  // without a span: each one's time goes in as `observer:<kind>`.
  for (const kind of ['ResizeObserver', 'IntersectionObserver', 'MutationObserver'] as const) {
    const Base = window[kind] as unknown as new (cb: (...a: unknown[]) => void, ...rest: unknown[]) => object
    window[kind] = class extends Base {
      constructor(cb: (...a: unknown[]) => void, ...rest: unknown[]) {
        super((...a: unknown[]) => {
          const start = performance.now()
          try {
            cb(...a)
          }
          finally {
            const end = performance.now()
            const xs = spans.get(`observer:${kind}`) ?? []
            xs.push(end - start)
            spans.set(`observer:${kind}`, xs)
            if (tracing) traceSpans.push({ name: `observer:${kind}`, start, end })
          }
        }, ...rest)
      }
    } as never
  }

  // A trace notes when Vue mounts and updates components; the hooks are only added for one.
  // A trace also times the DOM calls Vue's renderer makes, to tell building the DOM from Vue's own
  // per-component work. Only in a launch that traces: every call pays the wrapper.
  if (opts.config?.runs.some(r => r.trace)) {
    for (const key of ['createElement', 'createTextNode', 'createComment']) timeDom(Document.prototype, key)
    for (const key of ['insertBefore', 'appendChild', 'removeChild', 'textContent', 'nodeValue']) timeDom(Node.prototype, key)
    for (const key of ['setAttribute', 'removeAttribute', 'className']) timeDom(Element.prototype, key)
  }
  const mark = () => void (tracing && traceVue.push(performance.now()))
  app.vueApp.mixin({
    ...(opts.config?.runs.some(r => r.trace) && {
      beforeCreate(this: ComponentPublicInstance) {
        timeKind(this.$.type as Parameters<typeof timeKind>[0], this.$options.name ?? this.$options.__name ?? 'Anonymous')
      },
      beforeMount: mark,
      mounted(this: ComponentPublicInstance) {
        mark()
        if (!tracing) return
        const name = this.$options.name ?? this.$options.__name ?? 'Anonymous'
        traceMounts.set(name, (traceMounts.get(name) ?? 0) + 1)
      },
      beforeUpdate: mark,
    }),
    updated(this: ComponentPublicInstance) {
      mark()
      const name = this.$options.name ?? this.$options.__name ?? 'Anonymous'
      updates.set(name, (updates.get(name) ?? 0) + 1)
    },
  })

  const tokens = opts.param.split(';')
  if (tokens.includes('hud')) hud()
  const offs = tokens.find(t => t.startsWith('off:'))?.slice(4).split(',').filter(Boolean)
  if (offs) off(offs)

  window.__ompiPerf = { report, reset, stream, run, off }
  if (opts.config) {
    const config = opts.config
    app.hook('app:mounted', () => void runAll(config).catch(e => console.error('[perf]', e)))
  }
}
