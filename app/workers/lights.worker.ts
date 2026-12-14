// The dancing lights, drawn off the main thread (plans/W62-shell-and-composer.md §3.3): each
// composer's strip is handed over as an OffscreenCanvas; only the one in front is drawn, about 30
// times a second while ompi is in front, so the lights always move without waking the page's
// thread or the field. What they answer to (`RowInput`) comes in messages, its times on the
// shared clock `performance.timeOrigin + performance.now()`.
import { ENDING_MS, SEND_MS, easeHeight, rowError, rowTarget } from '../utils/composer-life'
import type { RowInput } from '../utils/composer-life'
import { tint } from '../utils/field'

export type LightsMsg
  = | { type: 'add', id: number, canvas: OffscreenCanvas }
    | { type: 'drop', id: number }
  /** The strip's size in CSS px, and the composer's width (places along the row are shares of it). */
    | { type: 'size', id: number, w: number, h: number, dpr: number, span: number }
    | { type: 'front', id?: number }
    | { type: 'input', input: Partial<RowInput> }
    | { type: 'palette', lit: string[], error: string[] }
  /** `on`: ompi in front and the lights turned on; `still`: reduced motion, one frame and no more. */
    | { type: 'run', on: boolean, still: boolean }

interface Strip { ctx: OffscreenCanvasRenderingContext2D, canvas: OffscreenCanvas, w: number, h: number, dpr: number, span: number }
const strips = new Map<number, Strip>()
let front: number | undefined
let input: RowInput = { now: 0, focused: false, typedAt: 0, typing: 0, running: false, chunks: 0, chunkAt: 0, toolAt: 0, sentAt: 0 }
let lit: string[] = []
let error: string[] = []
let on = false
let still = false
let heights = new Float32Array(0)
let last = 0
let timer: ReturnType<typeof setTimeout> | undefined

/** A column every COL px, up to ROWS dots tall, PITCH px apart. */
const COL = 6
const ROWS = 3
const PITCH = 3.5
/** 30 fps while something happens, 15 at rest, where the swell is slow (plans/W62 §6, the cost). */
const FRAME_MS = 33
const REST_MS = 66
/** Something is happening: keys lately, omp working, or a front running along the row. */
const busy = (now: number) => now - input.typedAt < 1500 || input.running || now - input.sentAt < SEND_MS || now - input.toolAt < 500
  || (!!input.ending && now - input.ending.at < ENDING_MS[input.ending.kind])
const clock = () => performance.timeOrigin + performance.now()

function draw(s: Strip, now: number, dt: number): void {
  const cols = Math.max(0, Math.floor(s.w / COL))
  if (heights.length !== cols) heights = new Float32Array(cols)
  const c = s.ctx
  c.setTransform(s.dpr, 0, 0, s.dpr, 0, 0)
  c.clearRect(0, 0, s.w, s.h)
  if (!lit.length) return
  const at = { ...input, now }
  const colours = rowError(at) ? error : lit
  const inset = (s.span - s.w) / 2
  for (let i = 0; i < cols; i++) {
    const x = i * COL + COL / 2
    const target = rowTarget((inset + x) / s.span, at)
    const h = heights[i] = still ? target : easeHeight(heights[i]!, target, dt)
    const v = h * ROWS
    for (let r = 0; r < ROWS; r++) {
      const level = Math.min(1, v - r)
      if (level < 0.06) break
      c.globalAlpha = level
      c.fillStyle = tint(colours, 0.32 + 0.5 * level + 0.18 * (r / ROWS))
      c.beginPath()
      c.arc(x, s.h - 2 - r * PITCH, 1.1, 0, Math.PI * 2)
      c.fill()
    }
  }
  c.globalAlpha = 1
}

function frame(): void {
  timer = undefined
  const s = front === undefined ? undefined : strips.get(front)
  // A hidden strip (Minimal, Technical, a kill-switch) has no size: nothing to draw.
  if (!s || !s.w || !s.h) return
  const now = clock()
  // The first frame after a wake moves by one frame's time: with none, nothing would ever rise.
  const dt = last ? Math.min(0.1, (now - last) / 1000) : FRAME_MS / 1000
  last = now
  draw(s, now, dt)
  if (on && !still) timer = setTimeout(frame, busy(now) ? FRAME_MS : REST_MS)
}
/** Draw now, and keep drawing while it should. */
function wake(): void {
  if (timer !== undefined) clearTimeout(timer)
  last = 0
  frame()
}

function sized(s: Strip, m: Extract<LightsMsg, { type: 'size' }>): void {
  Object.assign(s, { w: m.w, h: m.h, dpr: m.dpr, span: m.span })
  s.canvas.width = Math.round(m.w * m.dpr)
  s.canvas.height = Math.round(m.h * m.dpr)
}

self.onmessage = (e: MessageEvent<LightsMsg>) => {
  const m = e.data
  switch (m.type) {
    case 'add': {
      const ctx = m.canvas.getContext('2d')
      if (ctx) strips.set(m.id, { ctx, canvas: m.canvas, w: 0, h: 0, dpr: 1, span: 1 })
      return
    }
    case 'drop':
      strips.delete(m.id)
      if (front === m.id) front = undefined
      return
    case 'size': {
      const s = strips.get(m.id)
      if (!s) return
      sized(s, m)
      if (m.id === front) wake()
      return
    }
    case 'front':
      front = m.id
      heights = new Float32Array(0)
      return wake()
    case 'input':
      input = { ...input, ...m.input }
      // Shown by the next frame while the loop runs (omp's chunks come faster than frames); at
      // once when it rests (behind, or with reduced motion).
      if (timer === undefined) wake()
      return
    case 'palette':
      lit = m.lit
      error = m.error
      return wake()
    case 'run':
      on = m.on
      still = m.still
      return wake()
  }
}
