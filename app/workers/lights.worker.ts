// The dancing lights, drawn off the main thread (plans/W62-shell-and-composer.md §3.3): each
// composer's strip is handed over as an OffscreenCanvas; only the one in front is drawn, at 12
// fps at rest and 30 during activity, so the lights always move without waking the page's
// thread or the field. What they answer to (`RowInput`) comes in messages, its times on the
// shared clock `performance.timeOrigin + performance.now()`.
import { ENDING_MS, SEND_MS, easeHeight, rowError, rowTarget } from '../utils/composer-life'
import type { RowInput } from '../utils/composer-life'
import { tint } from '../utils/field'

export type LightsMsg
  = | { type: 'add', id: number, canvas: OffscreenCanvas }
    | { type: 'drop', id: number }
    | { type: 'size', id: number, w: number, h: number, dpr: number }
    | { type: 'front', id?: number }
    | { type: 'input', input: Partial<RowInput> }
    | { type: 'palette', lit: string[], error: string[] }
  /** `on`: ompi in front and the lights turned on; `still`: reduced motion, one frame and no more. */
    | { type: 'run', on: boolean, still: boolean }

interface Strip { ctx: OffscreenCanvasRenderingContext2D, canvas: OffscreenCanvas, w: number, h: number, colours?: string[] }
const strips = new Map<number, Strip>()
let front: number | undefined
const rest: RowInput = { now: 10_000, focused: false, typedAt: 0, typing: 0, running: false, chunks: 0, chunkAt: 0, toolAt: 0, sentAt: 0 }
const input = { ...rest }
let lit: string[] = []
let error: string[] = []
let on = false
let still = false
let heights = new Float32Array(0)
let last = 0
let timer: ReturnType<typeof setTimeout> | undefined

const COL = 5
const FRAME_MS = 33
const REST_MS = 83
let resting = false
/** Something is happening: keys lately, omp working, or a front running along the row. */
const busy = (now: number) => now - input.typedAt < 1500 || input.running || now - input.sentAt < SEND_MS || now - input.toolAt < 500
  || (!!input.ending && now - input.ending.at < ENDING_MS[input.ending.kind])
const clock = () => performance.timeOrigin + performance.now()

function draw(s: Strip, now: number, dt: number): void {
  const c = s.ctx
  c.clearRect(0, 0, s.w, s.h)
  if (!lit.length) return
  input.now = now
  const fixed = still || !on
  const at = fixed ? rest : input
  const colours = rowError(at) ? error : lit
  // A single stroke for the whole row. As the tips rise they catch more light.
  if (s.colours !== colours) {
    const light = c.createLinearGradient(0, s.h, 0, 0)
    light.addColorStop(0, tint(colours, 0.36))
    light.addColorStop(0.4, tint(colours, 0.78))
    light.addColorStop(1, tint(colours, 1))
    c.strokeStyle = light
    s.colours = colours
  }
  const cols = Math.max(0, Math.floor((s.w - 20) / COL) + 1)
  if (heights.length !== cols) heights = new Float32Array(cols)
  const start = (s.w - (cols - 1) * COL) / 2
  c.beginPath()
  for (let i = 0; i < cols; i++) {
    const x = start + i * COL
    const target = rowTarget(x / s.w, at)
    const h = heights[i] = fixed ? target : easeHeight(heights[i]!, target, dt)
    // Taper into the two rounded corners. Clip the foot of each stroke at the edge.
    const taper = Math.min(1, (x - 7) / 12, (s.w - x - 7) / 12)
    c.moveTo(x, s.h + 1)
    c.lineTo(x, s.h + 1 - h * s.h * taper)
  }
  c.stroke()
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
  resting = !busy(now)
  if (on && !still) timer = setTimeout(frame, resting ? REST_MS : FRAME_MS)
}
/** Draw now, and keep drawing while it should. */
function wake(): void {
  if (timer !== undefined) clearTimeout(timer)
  last = 0
  frame()
}

function sized(s: Strip, m: Extract<LightsMsg, { type: 'size' }>): void {
  s.w = m.w
  s.h = m.h
  s.canvas.width = Math.round(m.w * m.dpr)
  s.canvas.height = Math.round(m.h * m.dpr)
  s.ctx.setTransform(m.dpr, 0, 0, m.dpr, 0, 0)
  s.ctx.lineWidth = 2
  s.ctx.lineCap = 'round'
  s.colours = undefined
}

self.onmessage = (e: MessageEvent<LightsMsg>) => {
  const m = e.data
  switch (m.type) {
    case 'add': {
      const ctx = m.canvas.getContext('2d')
      if (ctx) strips.set(m.id, { ctx, canvas: m.canvas, w: 0, h: 0 })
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
      Object.assign(input, m.input)
      // Respond to the first key at once, then batch chunks and keys into the next frame.
      // Never wake for input behind another app or with reduced motion.
      if (on && !still && resting && busy(clock())) wake()
      return
    case 'palette':
      lit = m.lit
      error = m.error
      return wake()
    case 'run':
      on = m.on
      still = m.still
      if (on) return wake()
      clearTimeout(timer)
      timer = undefined
      return
  }
}
