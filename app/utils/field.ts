// The field (UI-OVERHAUL §5): a warped value-noise wave field quantised into bands and coloured
// from near-black through a burnt version of the accent to the accent itself. Pure maths, ported
// from the mockup; `useField` owns the clock and draws it.

export const BANDS = 14
/** Dot spacing, in CSS pixels. */
export const CELL = 8

/** Deterministic hash of a lattice point to [0, 1]. */
export function hash(x: number, y: number): number {
  let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295
}

/** Smooth value noise in [0, 1]. */
export function noise(x: number, y: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = x - xi
  const fy = y - yi
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const a = hash(xi, yi)
  const b = hash(xi + 1, yi)
  const c = hash(xi, yi + 1)
  const d = hash(xi + 1, yi + 1)
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy
}

/** Three octaves of noise, in [0, 1]. */
export const fbm = (x: number, y: number): number =>
  noise(x, y) * 0.6 + noise(x * 2.1 + 7.3, y * 2.1 + 1.9) * 0.28 + noise(x * 4.3 + 3.1, y * 4.3 + 8.2) * 0.12

/** Hermite smoothstep of `x` between `a` and `b`. */
export function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** The field's height at a point in window pixels, at time `clock`. Domain-warped so crests drift and fold. */
export function wave(x: number, y: number, clock: number): number {
  const X = x / 300
  const Y = y / 300
  return fbm(X + (fbm(X + clock * 0.5, Y + 3.7) - 0.5) * 1.7 + clock, Y + (fbm(X + 9.2, Y - clock * 0.4) - 0.5) * 1.7)
}

export interface Motion {
  /** 0 at rest, rising to 1 while a reply streams. */
  energy: number
  clock: number
}

/** Advance by `dt` seconds. Energy eases toward `busy` (faster on the way down); the clock runs
 *  about four times faster at full energy than at rest, where it drifts just fast enough to read
 *  as moving. */
export function advance(m: Motion, busy: boolean, dt: number): Motion {
  const target = busy ? 1 : 0
  const energy = m.energy + (target - m.energy) * Math.min(1, dt * (busy ? 2.5 : 5))
  return { energy, clock: m.clock + dt * (0.02 + 0.06 * energy) }
}

/** sRGB bytes to [hue degrees, saturation 0–1, lightness 0–1]. */
export function rgbToHsl([r, g, b]: readonly [number, number, number]): [number, number, number] {
  const R = r / 255
  const G = g / 255
  const B = b / 255
  const hi = Math.max(R, G, B)
  const lo = Math.min(R, G, B)
  const l = (hi + lo) / 2
  const d = hi - lo
  if (!d) return [0, 0, l]
  const h = hi === R ? ((G - B) / d + 6) % 6 : hi === G ? (B - R) / d + 2 : (R - G) / d + 4
  return [h * 60, d / (1 - Math.abs(2 * l - 1)), l]
}

/** BANDS + 1 colours for an accent: near-black (or near-white in light) through a burnt accent
 *  to the accent and a warmer highlight, more opaque as they rise. */
export function palette(accent: readonly [number, number, number], dark: boolean): string[] {
  const [h, s] = rgbToHsl(accent)
  return Array.from({ length: BANDS + 1 }, (_, i) => {
    const f = i / BANDS
    const hue = h - 7 + 12 * f + Math.max(0, f - 0.8) * 40
    const sat = Math.min(s, 0.25 + 0.6 * Math.min(1, f * 1.6))
    const light = dark ? 0.09 + 0.46 * f ** 1.3 : 0.9 - 0.36 * f
    const alpha = Math.min(1, 0.3 + f * 1.2)
    return `hsl(${((hue + 360) % 360).toFixed(1)} ${(sat * 100).toFixed(1)}% ${(light * 100).toFixed(1)}% / ${alpha.toFixed(2)})`
  })
}

/** The band colour for an intensity in [0, 1]. */
export const tint = (colours: readonly string[], t: number): string => colours[Math.min(BANDS, Math.max(0, Math.floor(t * BANDS)))]!

/**
 * A radial patch of dots centred on (cx, cy) with radii (rx, ry), in the canvas's own pixels.
 * `gain` scales it; `floor` is how much shows away from the crests. `toWindow` turns a canvas point
 * into window pixels for sampling, so the field lines up across every place it shows.
 * Calls `dot(x, y, t)` for each dot bright enough to draw.
 */
export function patch(
  area: { width: number, height: number },
  [cx, cy, rx, ry]: readonly [number, number, number, number],
  gain: number,
  floor: number,
  clock: number,
  toWindow: (x: number, y: number) => [number, number],
  dot: (x: number, y: number, t: number) => void,
): void {
  const y0 = Math.max(CELL / 2, cy - ry - ((cy - ry) % CELL) + CELL / 2)
  const x0 = Math.max(CELL / 2, cx - rx - ((cx - rx) % CELL) + CELL / 2)
  for (let y = y0; y < Math.min(area.height, cy + ry); y += CELL) {
    for (let x = x0; x < Math.min(area.width, cx + rx); x += CELL) {
      const fall = 1 - Math.hypot((x - cx) / rx, (y - cy) / ry)
      if (fall <= 0) continue
      const [wx, wy] = toWindow(x, y)
      const t = gain * smooth(0, 0.7, fall) * (floor + (1.15 - floor) * smooth(0.36, 0.78, wave(wx, wy, clock)))
      if (t * BANDS < 1) continue
      dot(x, y, t)
    }
  }
}

/**
 * A send's ripple (plans/W62 §3.2): a ring of dots spreading from `from` across the box
 * `[x, y, w, h]`, `t` (0–1) through its time, reaching the box's farthest corner at the end and
 * fading as it goes. Same grid as `patch`; calls `dot(x, y, t)` for each dot it lights.
 */
export function ripple(
  area: { width: number, height: number },
  [x, y, w, h]: readonly [number, number, number, number],
  [cx, cy]: readonly [number, number],
  t: number,
  dot: (x: number, y: number, t: number) => void,
): void {
  const reach = Math.hypot(Math.max(cx - x, x + w - cx), Math.max(cy - y, y + h - cy))
  const r = reach * t
  const amp = 0.95 * (1 - t)
  const band = 28
  for (let py = Math.max(CELL / 2, y - (y % CELL) + CELL / 2); py < Math.min(area.height, y + h); py += CELL) {
    for (let px = Math.max(CELL / 2, x - (x % CELL) + CELL / 2); px < Math.min(area.width, x + w); px += CELL) {
      const k = 1 - Math.abs(Math.hypot(px - cx, py - cy) - r) / band
      if (k <= 0) continue
      const v = amp * k * k
      if (v * BANDS >= 1) dot(px, py, v)
    }
  }
}

/** A region whose light is dimmed by `by` (0–1), feathered over 60 px so it has no edge. */
export type Calm = readonly [left: number, right: number, top: number, bottom: number, by: number]

/**
 * Technical's field (ui-direction.html, `glow`): dots over the whole of `area`, lit only at the
 * crests of the wave. `calm` regions, the columns of text, are dimmed so readouts sit on clean
 * ground. While busy (`energy` > 0) a slow ripple spreads from `source`, the composer.
 * Calls `dot(x, y, band)` for each dot with a band of 1 or more.
 */
export function glowField(
  area: { width: number, height: number },
  calm: readonly Calm[],
  clock: number,
  energy: number,
  now: number,
  source: readonly [number, number],
  dot: (x: number, y: number, band: number) => void,
): void {
  const [px, py] = source
  for (let y = CELL / 2; y < area.height; y += CELL) {
    for (let x = CELL / 2; x < area.width; x += CELL) {
      let t = smooth(0.5, 0.76, wave(x, y, clock))
      if (energy > 0.01) {
        const d = Math.hypot(x - px, y - py)
        t = t * (1 + 0.3 * energy) + energy * 0.12 * Math.sin(d * 0.03 + now * 0.0032) * Math.exp(-d / 520)
      }
      if (t <= 0) continue
      for (const [l, r, top, bottom, by] of calm) {
        t *= 1 - by * smooth(l - 60, l, x) * (1 - smooth(r, r + 60, x)) * smooth(top - 60, top, y) * (1 - smooth(bottom, bottom + 60, y))
      }
      const band = Math.min(BANDS, Math.floor(t * BANDS))
      if (band) dot(x, y, band)
    }
  }
}
