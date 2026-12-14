import { CELL, noise, smooth } from './field'

export type Ending = 'finished' | 'failed' | 'stopped'
export const ENDING_MS: Record<Ending, number> = { finished: 1200, failed: 1500, stopped: 1000 }
export const SEND_MS = 900
export const KICK_MS = 500
export const typed = (typing: number, typedAt: number, now: number): number =>
  Math.min(3, typing * Math.exp(-(now - typedAt) / KICK_MS) + 1)

/** Positions are fractions of the composer, independent of its size and pixel density. */
interface Point { x: number, y: number }
export interface LifeInput {
  focused: boolean
  caret?: number
  caretY?: number
  selection?: Point[]
  pointer?: Point
  typedAt: number
  typing: number
  sentAt: number
  ending?: { kind: Ending, at: number }
}

const COUNT = 6
const clamp = (n: number) => Math.max(0, Math.min(1, n))

type Line = Pick<DOMRect, 'left' | 'right' | 'top' | 'height'>
type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>

/** Divide the visible ink, not its bounding box. Short final lines get fewer visitors. */
export function selectionPoints(lines: ArrayLike<Line>, box: Box, viewport: Pick<DOMRect, 'top' | 'bottom'>, dx = 0, dy = 0): Point[] | undefined {
  const spans: { left: number, y: number, width: number }[] = []
  let total = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const middle = line.top + dy + line.height / 2
    if (middle < viewport.top || middle > viewport.bottom) continue
    // Rich selections can include the whole paragraph box before its text rects.
    const next = lines[i + 1]
    if (next && next.right > next.left && next.top >= line.top && next.top + next.height <= line.top + line.height
      && next.left >= line.left && next.right <= line.right) continue
    const left = Math.max(0, line.left + dx - box.left)
    const width = Math.min(box.width, line.right + dx - box.left) - left
    if (width <= 0) continue
    spans.push({ left, y: middle - box.top, width })
    total += width
  }
  if (!total) return
  let line = 0
  let start = 0
  return Array.from({ length: COUNT }, (_, i) => {
    const distance = (i + 0.5) * total / COUNT
    while (distance > start + spans[line]!.width) start += spans[line++]!.width
    const span = spans[line]!
    return { x: (span.left + distance - start) / box.width, y: span.y / box.height }
  })
}

/** Six damped springs. The largest goes first; the others chase it, not a jumping caret. */
export class Matrix {
  readonly blobs = Array.from({ length: COUNT }, (_, i) => ({
    x: 0.5 + 0.4 * Math.sin(i * 2.4), y: 0.55 + 0.26 * Math.sin(i * 4), vx: 0, vy: 0,
  }))

  private time = 0
  private released = 1
  private density = new Float32Array(0)
  fast = false
  glow = 1
  error = 0

  step(input: LifeInput, width: number, height: number, dt: number, now: number, running: boolean): void {
    const selection = input.focused ? input.selection : undefined
    const pointer = input.focused ? undefined : input.pointer
    const interested = !!selection || !!pointer || (input.focused && input.caret !== undefined)
    this.released = interested ? 0 : this.released + dt
    const kick = input.typing * Math.exp(-(now - input.typedAt) / KICK_MS)
    const end = input.ending
    const progress = end ? Math.max(0, now - end.at) / ENDING_MS[end.kind] : 1
    const gesture = progress < 1 ? Math.sin(Math.PI * progress) : 0
    this.error = end?.kind === 'failed' ? gesture : 0
    this.glow = 1 + 0.12 * kick + (running ? 0.1 : 0)
    if (end?.kind === 'finished') this.glow += gesture * 0.32
    if (this.error) this.glow *= 1 - 0.6 * this.error
    if (end?.kind === 'stopped' && progress < 1) this.glow *= smooth(0, 1, progress)
    this.fast = kick > 0.1 || progress < 1
    this.time += dt * (running ? 1.25 : interested ? 1 : 0.56)
    const t = this.time
    const lead = this.blobs[0]!
    for (let i = 0; i < COUNT; i++) {
      const b = this.blobs[i]!
      const phase = i * 2.4
      const wanderX = 0.5 + 0.34 * Math.sin(phase + t * (0.18 + 0.017 * i)) + 0.1 * Math.sin(phase * 3 - t * 0.31)
      const wanderY = 0.52 + 0.28 * Math.sin(i * 4 + t * (0.39 - 0.027 * i)) + 0.1 * Math.sin(phase + t * 0.51)
      const point = selection?.[i]
      let x = wanderX
      let y = wanderY
      let speed = 1.55 + 0.14 * i
      if (interested) {
        const follow = point || !i ? 0 : 0.85
        const aimX = point?.x ?? pointer?.x ?? input.caret!
        const aimY = point?.y ?? pointer?.y ?? input.caretY ?? 0.5
        const orbit = point ? 4 : 5 + 7 * i
        x = aimX + (lead.x - aimX) * follow + orbit * Math.sin(phase + t * 1.25) / width
        y = aimY + (lead.y - aimY) * follow + orbit * Math.cos(phase - t * 1.03) / height
        speed = i ? 6.2 - 0.58 * i : 10
        if (pointer) {
          // The pointer gets a looser, more tentative following than the caret.
          const freedom = 0.035 + i * 0.022
          x += freedom * (wanderX - x)
          y += freedom * (wanderY - y)
          speed *= 0.63
        }
      }
      else if (this.released < 0.32 + 0.075 * i) {
        // Linger, then peel away one at a time.
        x = b.x
        y = b.y
      }
      // Exact critically damped spring; stable when the idle frame rate is low.
      const decay = Math.exp(-speed * dt)
      const dx = b.x - x
      const dy = b.y - y
      const ax = (b.vx + speed * dx) * dt
      const ay = (b.vy + speed * dy) * dt
      b.x = clamp(x + (dx + ax) * decay)
      b.y = clamp(y + (dy + ay) * decay)
      b.vx = (b.vx - speed * ax) * decay
      b.vy = (b.vy - speed * ay) * decay
      if (Math.abs(b.vx) * width + Math.abs(b.vy) * height > 85) this.fast = true
    }
  }

  /** Sum compact, smooth kernels on the dot grid. Overlapping tails make a bridge before
   *  the centres meet. No per-pixel simulation or full-grid pass per blob. */
  draw(width: number, height: number, dot: (x: number, y: number, intensity: number) => void): void {
    const cols = Math.ceil(width / CELL)
    const rows = Math.ceil(height / CELL)
    if (this.density.length !== cols * rows) this.density = new Float32Array(cols * rows)
    const field = this.density
    field.fill(0)
    const scale = Math.min(1.25, Math.max(0.68, width / 720)) / CELL
    for (let i = 0; i < COUNT; i++) {
      const b = this.blobs[i]!
      const cx = b.x * width / CELL - 0.5
      const cy = b.y * height / CELL - 0.5
      const r = (i ? 80 - 6 * i : 108) * scale * (1 + 0.075 * Math.sin(this.time * 1.1 + i))
      const stretch = 1 + Math.min(0.5, Math.abs(b.vx) * 0.4)
      const rx = r * stretch
      const ry = r * 0.82 / stretch
      const left = Math.max(0, Math.ceil(cx - rx))
      const right = Math.min(cols - 1, Math.floor(cx + rx))
      const bottom = Math.min(rows - 1, Math.floor(cy + ry))
      for (let y = Math.max(0, Math.ceil(cy - ry)); y <= bottom; y++) {
        const row = 1 - ((y - cy) / ry) ** 2
        for (let x = left; x <= right; x++) {
          const v = row - ((x - cx) / rx) ** 2
          if (v > 0) field[y * cols + x]! += v * v * v
        }
      }
    }
    for (let i = 0; i < field.length; i++) {
      const d = field[i]!
      if (d < 0.04) continue
      dot((i % cols + 0.5) * CELL, (Math.floor(i / cols) + 0.5) * CELL, this.glow * d / (0.32 + d))
    }
  }
}

/** Bridge short gaps between keys, then fade to a completely clear strip. */
export const rowOpacity = (age: number) => 1 - smooth(300, 550, age)

/** The typing spectrum at `x` along the row, with its peak at the caret. */
export function rowTarget(x: number, t: number, kick: number, caret?: number): number {
  let h = 0.21 + 0.055 * Math.sin(x * 13 - t * 1.35) + 0.035 * Math.sin(x * 24 + t * 0.9)
  h += kick * (0.08 + 0.24 * noise(x * 19, t * 6))
  if (caret !== undefined) h += kick * Math.exp(-(((x - caret) / 0.07) ** 2)) * (0.95 + 0.045 * Math.sin(t * 9) - h)
  return h
}

/** A column's height `dt` seconds on: up in about 0.1 s, down in about 0.3. */
export const easeHeight = (h: number, target: number, dt: number): number =>
  h + (target - h) * (1 - Math.exp(-dt / (target > h ? 0.06 : 0.16)))
