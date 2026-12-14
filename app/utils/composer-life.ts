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

// The dancing lights (plans/W61-dancing-lights.md §3.2): one row of dots along the composer's
// foot. A light has a place along the row (0–1), a speed in rows a second, when it was born and
// how long it lives; `tool` is a tool's sweep, in the muted colour.

export interface Light { x: number, v: number, at: number, ms: number, tool?: boolean }
/** At most this many at once: the oldest go first. */
export const LIGHTS_MAX = 12
/** A key's lights: one each way from the caret, about a dot a frame at the field's 25 fps. */
const KEY_SPEED = 0.35
const KEY_MS = 600
/** A chunk's light stands where the reply has walked to, briefly. */
const CHUNK_MS = 450
/** How far along the row each chunk walks the place, back and forth. */
const CHUNK_STEP = 0.045
/** How many still dots stay where the last lights stopped (W61 §3.2, "At rest"). */
export const EMBERS = 3

export const keyLights = (caret: number, now: number): Light[] => [
  { x: caret, v: KEY_SPEED, at: now, ms: KEY_MS },
  { x: caret, v: -KEY_SPEED, at: now, ms: KEY_MS },
]
/** Where the `n`th chunk of a reply lights: walking from the left, back and forth between 0.06 and
 *  0.94. */
export function chunkPlace(n: number): number {
  const t = (n * CHUNK_STEP) % 2
  return 0.06 + 0.88 * (t < 1 ? t : 2 - t)
}
export const chunkLight = (n: number, now: number): Light => ({ x: chunkPlace(n), v: 0, at: now, ms: CHUNK_MS })
/** A tool starting: one sweep along the whole row. */
export const toolSweep = (now: number): Light => ({ x: 0, v: 2.4, at: now, ms: 420, tool: true })

/** `born` added, keeping the newest LIGHTS_MAX. */
export const addLights = (lights: readonly Light[], born: readonly Light[]): Light[] => [...lights, ...born].slice(-LIGHTS_MAX)

/** A light's brightness at `now`: in over 80 ms, out by the end of its life. */
export function lightLevel(l: Light, now: number): number {
  const age = now - l.at
  if (age < 0 || age >= l.ms) return 0
  return Math.min(1, age / 80) * (1 - age / l.ms) ** 1.5
}

/** `dt` seconds on: each moves; the ones whose life ended, or that ran off the row, go. `ended`:
 *  where the ones that lived out their life stopped, for the embers. */
export function stepLights(lights: readonly Light[], dt: number, now: number): { lights: Light[], ended: number[] } {
  const out: Light[] = []
  const ended: number[] = []
  for (const l of lights) {
    const x = l.x + l.v * dt
    if (x < 0 || x > 1) continue
    if (now - l.at >= l.ms) {
      if (!l.tool) ended.push(x)
      continue
    }
    out.push(x === l.x ? l : { ...l, x })
  }
  return { lights: out, ended }
}

/** A run's ending, on the lights there are (§3.2): finished sends them out to both ends, with a pair
 *  from the middle; failed and stopped freeze them where they are, fading over the gesture. */
export function endLights(lights: readonly Light[], kind: Ending, now: number): Light[] {
  if (kind === 'finished') {
    // From the middle, about the gesture's 1.2 s to the ends.
    const v = 0.55
    const out = lights.map(l => ({ ...l, v: l.x < 0.5 ? -v : v, at: now, ms: ENDING_MS.finished, tool: false }))
    return addLights(out, [{ x: 0.5, v, at: now, ms: ENDING_MS.finished }, { x: 0.5, v: -v, at: now, ms: ENDING_MS.finished }])
  }
  // None lit as it ends: three, spread along the row, so the gesture shows.
  const base = lights.length ? lights : [0.25, 0.5, 0.75].map(x => ({ x, v: 0, at: now, ms: 0 }))
  return base.map(l => ({ ...l, v: 0, at: now - 80, ms: ENDING_MS[kind], tool: false }))
}

/** How lit the row is at `x` (0–1 along it), from every light; `reach` is how far one shows either
 *  side, in the same units. */
export function rowLevel(x: number, lights: readonly Light[], now: number, reach: number): number {
  let t = 0
  for (const l of lights) {
    const d = Math.abs(x - l.x) / reach
    if (d < 1) t += lightLevel(l, now) * (1 - d * d)
  }
  return Math.min(1.2, t)
}
