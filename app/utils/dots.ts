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
