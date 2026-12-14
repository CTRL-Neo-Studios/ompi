// The living composer's rules (plans/W59-living-composer.md §3.2): from what is happening in and
// around the composer, where the field's patch in it should be, how wide, how bright, how quick,
// and how much of the error colour. Pure, so the table holds in tests; `useField` eases towards
// what it says each frame, so nothing jumps.
import { noise, smooth } from './field'

export type Ending = 'finished' | 'failed' | 'stopped'

export interface LifeInput {
  /** `performance.now()`. */
  now: number
  /** The caret is in the composer. */
  focused: boolean
  /** The caret's place along the composer: 0 at its left edge, 1 at its right. */
  caret?: number
  /** A selection's span along the composer; `lines` when it runs over more than one line. */
  selection?: { from: number, to: number, lines: boolean }
  /** When a key was last typed, and how much typing had built up then (`typed`). */
  typedAt: number
  typing: number
  /** omp is working in this session. */
  running: boolean
  /** How the last run ended, and when. */
  ending?: { kind: Ending, at: number }
  /** With pointer play on: the pointer's place along the composer, and how near it is (0 far,
   *  1 over the composer). */
  pointer?: { x: number, near: number }
}

export interface Life {
  /** The patch's centre along the composer, 0–1. */
  x: number
  /** Its half-width as a share of the composer's width. */
  spread: number
  /** 0 keeps today's ceiling on its width; 1 lets it take the whole composer. */
  wide: number
  /** Brightness, 1 being today's. */
  glow: number
  /** How much quicker the field's clock runs, on top of its own. */
  quick: number
  /** How much of the error colour, 0–1. */
  error: number
  /** Nothing is going on: the patch stands still and breathes. */
  resting: boolean
  /** What it wants won't change by itself (no run, ending, kick or pointer): once there, the
   *  field draws nothing for it. */
  steady: boolean
}

/** How long each ending's gesture lasts, in ms. */
export const ENDING_MS: Record<Ending, number> = { finished: 1200, failed: 1500, stopped: 1000 }
/** While omp runs, one sweep from side to side and back takes this long. */
const WANDER_MS = 9000
/** Typing a follow-up holds the patch at the caret this long after the last key. */
const HOLD_MS = 3000
/** A key's kick halves about every 350 ms: gone in about a second. */
export const KICK_MS = 500
/** Fast typing adds up, to this. */
const KICK_MAX = 3

/** Typing built up by a key now, after `typing` built up at `typedAt`. */
export const typed = (typing: number, typedAt: number, now: number): number =>
  Math.min(KICK_MAX, typing * Math.exp(-(now - typedAt) / KICK_MS) + 1)

/** One rise and fall over `t` in 0–1. */
const bump = (t: number): number => (t > 0 && t < 1 ? Math.sin(Math.PI * t) : 0)

export function life(i: LifeInput): Life {
  let x = 0.5
  let spread = 0.5
  let wide = 0
  let glow = 0.9
  const held = i.focused && i.typedAt > 0 && i.now - i.typedAt < HOLD_MS
  const kick = i.typing * Math.exp(-(i.now - i.typedAt) / KICK_MS)
  if (i.focused) {
    x = i.caret ?? 0.5
    // A narrow highlight while typing opens back out when the caret is parked at an edge.
    spread = 0.55 - 0.25 * Math.min(1, kick)
    glow = 1.05
  }
  if (i.selection) {
    x = (i.selection.from + i.selection.to) / 2
    spread = i.selection.lines ? 0.5 : Math.max(0.08, (i.selection.to - i.selection.from) / 2 + 0.04)
    wide = i.selection.lines ? 1 : 0
    glow = 1.1
  }
  else if (i.running && !held) {
    x = 0.5 + 0.32 * Math.sin((i.now / WANDER_MS) * Math.PI * 2)
    spread = 0.36
    glow = 1.15
  }
  glow += 0.25 * kick
  let quick = 0.8 * kick
  const near = i.pointer?.near ?? 0
  if (i.pointer && near > 0) {
    x += (i.pointer.x - x) * 0.6 * near
    glow += 0.3 * near
    quick += 0.4 * near
  }
  let error = 0
  let ending = false
  if (i.ending) {
    const t = (i.now - i.ending.at) / ENDING_MS[i.ending.kind]
    ending = t >= 0 && t < 1
    if (ending && i.ending.kind === 'finished') {
      const b = bump(t)
      spread += (0.5 - spread) * b
      wide = Math.max(wide, b)
      glow += 0.5 * b
    }
    else if (ending && i.ending.kind === 'failed') {
      const b = bump(t)
      glow *= 1 - 0.65 * b
      error = b
    }
    // Stopped: cut off at once, coming back slowly.
    else if (ending) glow *= t * t
  }
  const steady = !i.running && !ending && kick < 0.02 && near === 0
  return { x: Math.min(1, Math.max(0, x)), spread, wide, glow, quick, error, resting: steady && !i.focused, steady }
}

/** The matrix ripple after sending, independent of the typing lights. */
export const SEND_MS = 900

/** Bridge short gaps between keys, then fade to a completely clear strip. */
export const rowOpacity = (age: number) => 1 - smooth(300, 550, age)

/** The typing spectrum at `x` along the row, with its peak at the caret. */
export function rowTarget(x: number, t: number, kick: number, caret?: number): number {
  let h = 0.21 + 0.055 * Math.sin(x * 13 - t * 1.35) + 0.035 * Math.sin(x * 24 + t * 0.9)
  h += kick * (0.08 + 0.24 * noise(x * 19, t * 6))
  if (caret !== undefined) h += kick * Math.exp(-(((x - caret) / 0.07) ** 2)) * (0.95 + 0.045 * Math.sin(t * 9) - h)
  return h
}

/** A column's height `dt` seconds on: up in about 0.1 s, down in about 0.3, so lights come and go
 *  smoothly both ways (plans/W62 §3.3). */
export const easeHeight = (h: number, target: number, dt: number): number =>
  h + (target - h) * (1 - Math.exp(-dt / (target > h ? 0.06 : 0.16)))
