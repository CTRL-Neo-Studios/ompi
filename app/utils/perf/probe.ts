// The perf probe (plans/PERFORMANCE.md M0–M2): frame times, input latency, spans, update counts
// and counters; the synthetic workloads; the kill-switches; and the runner the Tauri host drives
// through `OMPI_PERF`. The plugin loads this module only when the probe is on.
import type { NuxtApp } from '#app'
import { invoke } from '@tauri-apps/api/core'
import type { ComponentPublicInstance } from 'vue'
import { useSettings } from '~/composables/useSettings'
import { useTabs } from '~/composables/useTabs'
import { workspaceId } from '~/composables/useWorkspaces'
import { host } from '~/utils/omp/host'
import { enablePerf } from '~/utils/perf'
import type { Preset } from '~/utils/settings'
import { streamOf } from './streams'
import type { Stream } from './streams'

export interface RunConfig {
  name: string
  open?: { cwd: string, file?: string }
  preset?: Preset
  off?: string[]
  workload: string
  seconds?: number
  settleMs?: number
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
  // `--rim` is written inline on `.island` and drawn by its `::after`; the write itself goes on
  // unless the field checks `perfOff('rim')`.
  rim: '.island{--rim:none!important}.island::after{display:none!important}',
  fade: '.comark-fade,.comark-fade-marker::marker{animation:none!important}',
  layer: '.view-in,.view-enter-active{will-change:auto!important;animation:none!important}',
  acts: '.acts{display:none!important}',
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

function reset(): void {
  frames.length = 0
  frameAt.length = 0
  inputs.length = 0
  spans.clear()
  updates.clear()
  if (longTasks) longTasks.length = 0
  since = performance.now()
  sinceWall = Date.now()
  idleWho = undefined
}

function report() {
  const f = stats(frames)
  const over = (ms: number) => frames.filter(x => x > ms).length
  const durationMs = performance.now() - since
  // Chromium only: the heap size behind a non-standard field.
  const memory = 'memory' in performance ? performance.memory as { usedJSHeapSize: number } : undefined
  return {
    name: current?.name ?? 'manual',
    label,
    engine: navigator.userAgent,
    build,
    preset: document.documentElement.dataset.preset,
    off: offNow,
    workload: current?.workload ?? 'manual',
    frames: { ...f, over16: over(16.7), over33: over(33.4), over50: over(50) },
    slowest: frames.map((ms, i) => ({ at: round(frameAt[i]!), ms: round(ms) })).sort((a, b) => b.ms - a.ms).slice(0, 8),
    ...(inputs.length && { input: stats(inputs) }),
    spans: Object.fromEntries([...spans].map(([name, xs]) => [name, { count: xs.length, total: round(xs.reduce((a, b) => a + b, 0)), p95: stats(xs).p95 }])),
    updates: Object.fromEntries([...updates].sort((a, b) => b[1] - a[1])),
    ...(longTasks && { longTasks: { count: longTasks.length, total: round(longTasks.reduce((a, b) => a + b, 0)) } }),
    dom: { nodes: document.getElementsByTagName('*').length },
    ...(memory && { heap: { usedMB: round(memory.usedJSHeapSize / 2 ** 20) } }),
    fps: round(frames.length / (durationMs / 1000)),
    durationMs: round(durationMs),
    wall: { start: sinceWall, end: Date.now() },
    focused: document.hasFocus(),
    ...(idleWho && { idle: idleWho }),
  }
}

/** Turn kill-switches on by name; an empty list turns them all off. */
function off(names: string[]): void {
  for (const n of names) if (!OFF_CSS[n]) console.warn('[perf] no kill-switch', n)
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

async function stream(shape: string, seconds = 20): Promise<void> {
  const s = streamOf(shape, seconds)
  if (!s) throw new Error(`no stream named ${shape}`)
  const handle = useTabs().activeSession.value?.handle.value
  const feed = handle === undefined ? undefined : feeds.get(handle)
  if (!feed) throw new Error('the active view has no attached session')
  await play(feed, s)
}

const TYPED = 'Refactor the reducer so a text delta only touches the live turn, keep settled groups equal between frames, and add identity tests for items and agents. Then measure again on WebKit, production build. '

/** Type `chars` characters into the composer at `perSecond`, then clear it without sending. Each
 *  key's latency runs from when it was due, not when its timer fired: a main thread busy with a
 *  stream delays the timer too, and that wait is what a user typing would feel. */
async function type(chars = 200, perSecond = 12): Promise<void> {
  const ta = shown('.composer textarea')
  if (!(ta instanceof HTMLTextAreaElement)) throw new Error('no composer')
  ta.focus()
  const input = () => ta.dispatchEvent(new Event('input', { bubbles: true }))
  const t0 = performance.now()
  let k = 0
  for (const key of TYPED.repeat(Math.ceil(chars / TYPED.length)).slice(0, chars)) {
    const due = t0 + (k++ * 1000) / perSecond
    await sleep(Math.max(0, due - performance.now()))
    ta.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    ta.value += key
    input()
    ta.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }))
    requestAnimationFrame(() => inputs.push(performance.now() - due))
  }
  ta.value = ''
  input()
}

/** Scroll the transcript up at `step` px per frame for at most half of `seconds`, then back down. */
async function scroll(seconds: number, step = 60): Promise<void> {
  const el = shown('.island')?.closest<HTMLElement>('.overflow-y-auto')
  if (!el || el.scrollHeight <= el.clientHeight) throw new Error('nothing to scroll')
  const until = performance.now() + seconds * 500
  while (el.scrollTop > 0 && performance.now() < until) {
    el.scrollTo({ top: el.scrollTop - step, behavior: 'instant' })
    await nextFrame()
  }
  while (el.scrollTop + el.clientHeight < el.scrollHeight - 1) {
    el.scrollTo({ top: el.scrollTop + step, behavior: 'instant' })
    await nextFrame()
  }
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

async function workload(name: string, seconds: number): Promise<void> {
  switch (name) {
    case 'open': return
    case 'idle': return sleep(seconds * 1000)
    // Idle with the probe's frame loop stopped: what the app alone costs at rest (CPU from the
    // runner's samples; no frame stats).
    // `idle-cpu-blur`: the same with nothing focused, so no caret blinks.
    case 'idle-cpu-blur':
    case 'idle-cpu': {
      if (name === 'idle-cpu-blur' && document.activeElement instanceof HTMLElement) document.activeElement.blur()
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
    case 'type': return type()
    case 'type-during-stream':
      await Promise.all([stream('prose-200', seconds), type()])
      return
    case 'tab-switch': return tabSwitch()
    default: return stream(name, seconds)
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
  if (first !== undefined) performance.measure('open:first-content', { start, duration: first })
  performance.measure('open:settled', { start, end: last })
  return { firstContentMs: first === undefined ? null : round(first), settledMs: round(last - start) }
}

/** One run: preset and kill-switches, open (or the empty view), settle, workload, report. */
async function run(cfg: RunConfig) {
  // app.vue creates both singletons in its setup; the probe acts after mount and shares them.
  const t = useTabs()
  const { settings, ready } = useSettings()
  await ready
  // Applied without saving, and put back after: a run must not change the user's settings.
  const appearance = settings.value.appearance
  if (cfg.preset) settings.value = { ...settings.value, appearance: { ...appearance, preset: cfg.preset } }
  off(cfg.off ?? [])
  current = cfg
  let id: string | undefined
  try {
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
    }
    else {
      t.open({ kind: 'empty' })
      await settle(start, cfg.settleMs ?? 1500, () => true)
    }
    if (cfg.workload !== 'open') reset()
    await workload(cfg.workload, cfg.seconds ?? 20)
    return { ...report(), ...(open && { open }) }
  }
  finally {
    current = undefined
    off([])
    settings.value = { ...settings.value, appearance }
    if (id) await t.close(id)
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

  // Sessions attach after the plugins ran, so every session's callback is captured here.
  const attach = host.attach
  host.attach = (handle, onFrame) => {
    feeds.set(handle, onFrame)
    return attach(handle, onFrame)
  }

  const tick = (now: number, last: number) => {
    frames.push(now - last)
    frameAt.push(now - since)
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

  app.vueApp.mixin({
    updated(this: ComponentPublicInstance) {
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
