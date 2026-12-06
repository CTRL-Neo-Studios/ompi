// Default's dot-matrix loading glyph (UI-OVERHAUL D3: drawn for ompi, not taken from a pack).
// A 3×3 grid of dots: a bright head travels clockwise round the eight outer dots with a fading
// two-dot tail; the centre stays dim. Eight frames, one per step. The spinner and the streaming
// caret both use it, as a CSS mask stepped through the frames (`dotGlyphCss`).

/** Grid cells (row-major, 0–8) in clockwise order round the edge, from the top left. */
export const RING = [0, 1, 2, 5, 8, 7, 6, 3] as const
export const FRAMES = RING.length
/** Opacity of the head, its tail and every other dot. */
const HEAD = 1
const TAIL = [0.55, 0.25] as const
const REST = 0.14
/** How long one frame shows, as in the mockup. */
export const FRAME_MS = 110

/** The nine dots' opacities at frame `n`. */
export function dotFrame(n: number): number[] {
  const f = ((n % FRAMES) + FRAMES) % FRAMES
  const out = Array.from({ length: 9 }, () => REST)
  out[RING[f]!] = HEAD
  TAIL.forEach((o, k) => {
    out[RING[(f - k - 1 + FRAMES) % FRAMES]!] = o
  })
  return out
}

/** Frame `n` as an SVG data URI, black dots whose opacity is the mask's alpha. */
export function frameSvg(n: number): string {
  const dots = dotFrame(n).map((o, i) => `<circle cx='${2 + (i % 3) * 4}' cy='${2 + Math.floor(i / 3) * 4}' r='1.55' fill-opacity='${o}'/>`).join('')
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'>${dots}</svg>`)}")`
}

/** Keyframes that step a mask through the eight frames. With `steps(1)` each frame holds for its
 *  whole slot instead of switching halfway, as discrete properties otherwise would. */
export function dotGlyphCss(): string {
  const stops = Array.from({ length: FRAMES }, (_, n) => {
    const at = ((n / FRAMES) * 100).toFixed(1)
    const m = frameSvg(n)
    return `${at}%{-webkit-mask-image:${m};mask-image:${m}}`
  }).join('')
  return `@keyframes ompi-dots{${stops}}`
}

// The thinking indicator's 4×4 matrix (QoL1 §3.6, after Nuxt UI's ChatMessages indicator
// example): four patterns played one after another, a step every MATRIX_MS. Square dots, lit or
// dim. Stepped as a mask like the glyph above, so it costs no script while it runs.
const MATRIX_PATTERNS: readonly (readonly number[])[][] = [
  [[0], [1], [2], [3], [7], [11], [15], [14], [13], [12], [8], [4], [5], [6], [10], [9]],
  [[0, 4, 8, 12], [1, 5, 9, 13], [2, 6, 10, 14], [3, 7, 11, 15]],
  [[5, 6, 9, 10], [1, 4, 7, 8, 11, 14], [0, 3, 12, 15], [1, 4, 7, 8, 11, 14], [5, 6, 9, 10]],
  [[0], [1, 4], [2, 5, 8], [3, 6, 9, 12], [7, 10, 13], [11, 14], [15]],
]
/** Every step of every pattern, in order: the lit dots of each frame. */
export const MATRIX_STEPS = MATRIX_PATTERNS.flat()
export const MATRIX_MS = 120

/** A frame of the matrix as an SVG data URI: 3 px squares on a 4.33 px pitch in a 16 px box. */
export function matrixSvg(lit: readonly number[]): string {
  const dots = Array.from({ length: 16 }, (_, i) => `<rect x='${((i % 4) * 13) / 3}' y='${(Math.floor(i / 4) * 13) / 3}' width='3' height='3' rx='.6' fill-opacity='${lit.includes(i) ? 1 : 0.2}'/>`).join('')
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'>${dots}</svg>`)}")`
}

export function matrixCss(): string {
  const stops = MATRIX_STEPS.map((lit, n) => {
    const m = matrixSvg(lit)
    return `${((n / MATRIX_STEPS.length) * 100).toFixed(2)}%{-webkit-mask-image:${m};mask-image:${m}}`
  }).join('')
  return `@keyframes ompi-matrix{${stops}}`
}
