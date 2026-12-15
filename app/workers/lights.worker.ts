// One worker for all composers. Only a text edit starts a frame loop; the final frame clears it.
import { KICK_MS, easeHeight, pixelHeight, rowOpacity, rowTarget } from '../utils/composer-life'
import { tint } from '../utils/field'

export type LightsMsg
  = | { type: 'add', id: number, canvas: OffscreenCanvas }
    | { type: 'drop', id: number }
    | { type: 'size', id: number, w: number, h: number, dpr: number }
    | { type: 'input', id: number, typedAt: number, typing: number, caret?: number }
    | { type: 'palette', lit: string[], pixels: boolean }
    | { type: 'stop', id?: number }

interface Strip { ctx: OffscreenCanvasRenderingContext2D, w: number, h: number, dpr: number, colours?: string[] }
const strips = new Map<number, Strip>()
let input: Extract<LightsMsg, { type: 'input' }> | undefined
let lit: string[] = []
let pixels = false
let heights = new Float32Array(0)
let last = 0
let timer: ReturnType<typeof setTimeout> | undefined
const COL = 5
const FRAME_MS = 33

function resize(s: Strip) {
  // One sample per CSS pixel for the square lights; only smooth strokes need Retina resolution.
  const scale = pixels ? 1 : s.dpr
  s.ctx.canvas.width = Math.round(s.w * scale)
  s.ctx.canvas.height = Math.round(s.h * scale)
  s.ctx.setTransform(scale, 0, 0, scale, 0, 0)
  s.ctx.lineWidth = 2
  s.ctx.lineCap = pixels ? 'butt' : 'round'
  s.ctx.setLineDash(pixels ? [2, 1] : [])
  s.colours = undefined
}

function stop(): void {
  if (!input) return
  clearTimeout(timer)
  timer = undefined
  const s = strips.get(input.id)
  s?.ctx.clearRect(0, 0, s.w, s.h)
  input = undefined
  last = 0
  heights.fill(0)
}

function frame(): void {
  timer = undefined
  if (!input) return
  const s = strips.get(input.id)
  const now = performance.timeOrigin + performance.now()
  const age = now - input.typedAt
  const alpha = rowOpacity(age)
  if (!alpha || !s?.w || !s.h || !lit.length) return stop()
  const dt = last ? Math.min(0.1, (now - last) / 1000) : FRAME_MS / 1000
  last = now
  const c = s.ctx
  c.clearRect(0, 0, s.w, s.h)
  c.globalAlpha = alpha
  // A single stroke for the whole row. As the tips rise they catch more light.
  if (s.colours !== lit) {
    const light = c.createLinearGradient(0, s.h, 0, 0)
    light.addColorStop(0, tint(lit, 0.36))
    light.addColorStop(0.4, tint(lit, 0.78))
    light.addColorStop(1, tint(lit, 1))
    c.strokeStyle = light
    s.colours = lit
  }
  const cols = Math.max(0, Math.floor((s.w - 20) / COL) + 1)
  if (heights.length !== cols) heights = new Float32Array(cols)
  const start = (s.w - (cols - 1) * COL) / 2
  const kick = Math.min(1, input.typing * Math.exp(-age / KICK_MS) / 1.6)
  c.beginPath()
  for (let i = 0; i < cols; i++) {
    const x = start + i * COL
    const target = rowTarget(x / s.w, now / 1000, kick, input.caret)
    const h = heights[i] = easeHeight(heights[i]!, target, dt)
    const taper = Math.min(1, (x - 7) / 12, (s.w - x - 7) / 12)
    const height = h * s.h * taper
    if (pixels) {
      // Anchor each dash at the bottom so a rising tip adds whole squares.
      const left = Math.round(x)
      c.moveTo(left, s.h)
      c.lineTo(left, s.h - pixelHeight(height))
    }
    else {
      c.moveTo(x, s.h + 1)
      c.lineTo(x, s.h + 1 - height)
    }
  }
  c.stroke()
  timer = setTimeout(frame, FRAME_MS)
}

self.onmessage = (e: MessageEvent<LightsMsg>) => {
  const m = e.data
  switch (m.type) {
    case 'add': {
      const ctx = m.canvas.getContext('2d')
      if (ctx) strips.set(m.id, { ctx, w: 0, h: 0, dpr: 1 })
      return
    }
    case 'drop':
      if (input?.id === m.id) stop()
      strips.delete(m.id)
      return
    case 'size': {
      const s = strips.get(m.id)
      if (!s) return
      s.w = m.w
      s.h = m.h
      s.dpr = m.dpr
      resize(s)
      return
    }
    case 'input':
      if (input?.id !== m.id) stop()
      input = m
      if (timer === undefined) frame()
      return
    case 'palette':
      lit = m.lit
      if (pixels !== m.pixels) {
        pixels = m.pixels
        for (const strip of strips.values()) if (strip.w) resize(strip)
      }
      return
    case 'stop':
      if (m.id === undefined || m.id === input?.id) stop()
  }
}
