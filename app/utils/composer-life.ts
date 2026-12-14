// The living composer's rules (plans/W59-living-composer.md §3.2): from what is happening in and
// around the composer, where the field's patch in it should be, how wide, how bright, how quick,
// and how much of the error colour. Pure, so the table holds in tests; `useField` eases towards
// what it says each frame, so nothing jumps.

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
const KICK_MS = 500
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
  const held = i.focused && i.now - i.typedAt < HOLD_MS
  if (i.focused) {
    x = i.caret ?? 0.5
    spread = 0.3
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
  const kick = i.typing * Math.exp(-(i.now - i.typedAt) / KICK_MS)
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

// The dancing lights (plans/W61-dancing-lights.md, reworked by plans/W62 §3.3): a spectrum along
// the composer's foot, columns of dots whose heights move all the time, gently at rest; typing
// sets the whole row dancing with its highest where the caret is; omp's chunks lift the place
// its reply has walked to; a tool, a send and a finish run a front along it. Heights are 0–1.

/** What the row answers to. Times are one clock's ms (the field's or the worker's). */
export interface RowInput {
  now: number
  focused: boolean
  caret?: number
  typedAt: number
  typing: number
  running: boolean
  /** omp's chunks so far, and when the last came. */
  chunks: number
  chunkAt: number
  toolAt: number
  sentAt: number
  ending?: { kind: Ending, at: number }
}

/** How far along the row each chunk walks the place, back and forth. */
const CHUNK_STEP = 0.045
/** Where the `n`th chunk of a reply lifts the row: walking from the left, back and forth between
 *  0.06 and 0.94. */
export function chunkPlace(n: number): number {
  const t = (n * CHUNK_STEP) % 2
  return 0.06 + 0.88 * (t < 1 ? t : 2 - t)
}

/** Smooth value noise along one line, in [0, 1]. */
function wobble(x: number): number {
  const i = Math.floor(x)
  const f = x - i
  const h = (n: number) => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453
    return s - Math.floor(s)
  }
  return h(i) + (h(i + 1) - h(i)) * f * f * (3 - 2 * f)
}
const gauss = (d: number, w: number) => Math.exp(-((d / w) ** 2))
/** A front at `at` along the row, `w` wide. */
const front = (x: number, at: number, w: number) => gauss(x - at, w)

/** How long a send's front takes to cross the row, from the send button at its right. */
export const SEND_MS = 900
const TOOL_MS = 420

/** The height the row wants at `x` (0–1 along it). */
export function rowTarget(x: number, i: RowInput): number {
  const t = i.now / 1000
  // At rest it never stops: a low swell that wanders along the row.
  let h = 0.16 + 0.14 * wobble(x * 7 + t * 0.6) * wobble(x * 3 - t * 0.35 + 9)
  // Typing: the whole row dances, highest over the caret (a spectrum's peak).
  const kick = Math.min(1, i.typing * Math.exp(-(i.now - i.typedAt) / 500) / 1.6)
  if (kick > 0.01) {
    h += kick * 0.32 * wobble(x * 24 + t * 9)
    if (i.focused && i.caret !== undefined) h += kick * gauss(x - i.caret, 0.07) * (0.7 + 0.3 * wobble(x * 40 + t * 12))
  }
  // omp writing: busier all along, lifted where its reply has walked to.
  if (i.running) {
    h += 0.12 * wobble(x * 14 + t * 4)
    const fresh = Math.exp(-(i.now - i.chunkAt) / 300)
    if (fresh > 0.01) h += 0.7 * fresh * gauss(x - chunkPlace(i.chunks), 0.08)
  }
  const tool = (i.now - i.toolAt) / TOOL_MS
  if (tool >= 0 && tool < 1) h += 0.6 * front(x, tool, 0.05)
  // A send: a ripple from the send button, right to left, fading as it goes.
  const sent = (i.now - i.sentAt) / SEND_MS
  if (sent >= 0 && sent < 1) h += 0.9 * (1 - sent) * front(x, 0.97 - sent * 1.1, 0.06)
  if (i.ending) {
    const e = (i.now - i.ending.at) / ENDING_MS[i.ending.kind]
    if (e >= 0 && e < 1) {
      // Finished: two fronts from the middle out to the ends.
      if (i.ending.kind === 'finished') h += 0.85 * (1 - e * 0.5) * (front(x, 0.5 + e * 0.55, 0.06) + front(x, 0.5 - e * 0.55, 0.06))
      // Failed: the row sinks away. Stopped: cut down at once, back by the gesture's end.
      else h *= i.ending.kind === 'failed' ? (1 - e) ** 2 : 0.3 + 0.7 * e
    }
  }
  return Math.min(1, Math.max(0, h))
}

/** A column's height `dt` seconds on: up in about 0.1 s, down in about 0.3, so lights come and go
 *  smoothly both ways (plans/W62 §3.3). */
export const easeHeight = (h: number, target: number, dt: number): number =>
  h + (target - h) * (1 - Math.exp(-dt / (target > h ? 0.06 : 0.16)))

/** How much of the error colour the row takes now: a failure, once. */
export function rowError(i: RowInput): number {
  if (i.ending?.kind !== 'failed') return 0
  const e = (i.now - i.ending.at) / ENDING_MS.failed
  return e >= 0 && e < 1 ? 1 : 0
}
