// One byte per sample: 0 is paper, 1–255 is when the ink appears during a reveal.
export const SOURCES = ['Glow', 'Sphere', 'Ramp', 'Solid'] as const
export const MATERIALS = [
  { name: 'Ordered grid', patterns: ['Bayer 4×4', 'Bayer 8×8'] },
  { name: 'Lines & checks', patterns: ['Diagonal', 'Horizontal', 'Vertical', 'Checkerboard'] },
  { name: 'Error diffusion', patterns: ['Atkinson', 'Floyd–Steinberg', 'Sierra'] },
  { name: 'Blue noise', patterns: ['Progressive'] },
  { name: 'White noise', patterns: ['Seeded'] },
  { name: 'Halftone', patterns: ['Round', 'Diamond'] },
] as const
export type Pattern = typeof MATERIALS[number]['patterns'][number]

/** The same light for every technique. Density moves the midtone, preserving both endpoints. */
export function lightField(width: number, height: number, source: typeof SOURCES[number], density: number) {
  const field = new Float32Array(width * height)
  if (source === 'Solid' || density === 0 || density === 1) return field.fill(density)
  for (let i = 0; i < field.length; i++) {
    const x = (i % width + 0.5) / width - 0.5
    const y = (Math.floor(i / width) + 0.5) / height - 0.5
    let light = 0.5 - x
    if (source === 'Glow') {
      light = Math.min(1, Math.exp(-14 * (x + 0.2) ** 2 - 6 * (y - 0.13) ** 2) + 0.85 * Math.exp(-22 * (x - 0.21) ** 2 - 8 * (y + 0.16) ** 2))
    }
    else if (source === 'Sphere') {
      const u = x * width / height * 2.25
      const v = y * 2.25
      const z = 1 - u * u - v * v
      light = z < 0 ? 0 : Math.max(0.08, 0.75 * Math.sqrt(z) - 0.5 * u - 0.43 * v)
    }
    field[i] = density + (2 * light - 1) * Math.min(density, 1 - density)
  }
  return field
}

function bayer(size: number) {
  const tile = new Float32Array(size * size)
  for (let i = 0; i < tile.length; i++) {
    const x = i % size
    const y = Math.floor(i / size)
    let rank = 0
    for (let bit = 1; bit < size; bit *= 2) rank = rank * 4 + (2 * ((x ^ y) & bit) + (y & bit)) / bit
    tile[i] = (rank + 0.5) / tile.length
  }
  return tile
}
const four = bayer(4)
const eight = bayer(8)

// A coordinate hash keeps the same grain when the specimen is resized or replayed.
function noise(x: number, y: number) {
  let n = Math.imul(x + 1, 0x1f123bb5) ^ Math.imul(y + 1, 0x5f356495)
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d)
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b)
  return (((n ^ (n >>> 16)) >>> 0) + 0.5) / 4294967296
}

// Rank the emptiest point next. Wrap the Gaussian influence across the tile edges.
const SIDE = 48
function blueNoise() {
  const rank = new Float32Array(SIDE * SIDE)
  const energy = Float64Array.from(rank, (_, i) => noise(i, 0) * 1e-8)
  const kernel = Array.from({ length: 13 }, (_, i) => Math.exp(-((i - 6) ** 2) / 4.5))
  for (let i = 0; i < rank.length; i++) {
    let best = 0
    for (let j = 1; j < rank.length; j++) if (energy[j]! < energy[best]!) best = j
    rank[best] = (i + 0.5) / rank.length
    energy[best] = Infinity
    const x = best % SIDE
    const y = Math.floor(best / SIDE)
    for (let dy = -6; dy <= 6; dy++) {
      const row = ((y + dy + SIDE) % SIDE) * SIDE
      for (let dx = -6; dx <= 6; dx++) energy[row + (x + dx + SIDE) % SIDE]! += kernel[dx + 6]! * kernel[dy + 6]!
    }
  }
  return rank
}
const blue = blueNoise()

// A clustered-dot screen: grow equal-radius points together, including the corners.
function screen(diamond: boolean) {
  const radii = Array.from({ length: 49 }, (_, i) => {
    const x = Math.abs(i % 7 - 3)
    const y = Math.abs(Math.floor(i / 7) - 3)
    return diamond ? x + y : x * x + y * y
  })
  return radii.map(r => radii.reduce((n, d) => n + (d < r ? 1 : d === r ? 0.5 : 0), 0) / radii.length)
}
const round = screen(false)
const diamond = screen(true)

const screens = {
  'Bayer 4×4': (x, y) => four[y % 4 * 4 + x % 4]!,
  'Bayer 8×8': (x, y) => eight[y % 8 * 8 + x % 8]!,
  'Diagonal': (x, y) => ((x + y) % 6 + 0.5) / 6,
  'Horizontal': (_, y) => (y % 6 + 0.5) / 6,
  'Vertical': x => (x % 6 + 0.5) / 6,
  'Checkerboard': (x, y) => ((x + y) % 2 + four[(y >> 1) % 4 * 4 + (x >> 1) % 4]!) / 2,
  'Progressive': (x, y) => blue[y % SIDE * SIDE + x % SIDE]!,
  'Seeded': noise,
  'Round': (x, y) => round[y % 7 * 7 + x % 7]!,
  'Diamond': (x, y) => diamond[y % 7 * 7 + x % 7]!,
} satisfies Record<string, (x: number, y: number) => number>

// [column, row, weight]. Atkinson deliberately distributes only 6/8 of the error.
const diffusion = {
  'Atkinson': { divisor: 8, taps: [[1, 0, 1], [2, 0, 1], [-1, 1, 1], [0, 1, 1], [1, 1, 1], [0, 2, 1]] },
  'Floyd–Steinberg': { divisor: 16, taps: [[1, 0, 7], [-1, 1, 3], [0, 1, 5], [1, 1, 1]] },
  'Sierra': { divisor: 32, taps: [[1, 0, 5], [2, 0, 3], [-2, 1, 2], [-1, 1, 4], [0, 1, 5], [1, 1, 4], [2, 1, 2], [-1, 2, 2], [0, 2, 3], [1, 2, 2]] },
} as const

export function materialMask(pattern: Pattern, field: Float32Array, width: number) {
  const mask = new Uint8Array(field.length)
  if (pattern !== 'Atkinson' && pattern !== 'Floyd–Steinberg' && pattern !== 'Sierra') {
    const screen = screens[pattern]
    for (let i = 0; i < field.length; i++) {
      const x = i % width
      const rank = screen(x, Math.floor(i / width))
      if (field[i]! >= rank) mask[i] = 1 + 254 * (0.55 * x / width + 0.45 * rank / field[i]!)
    }
  }
  else {
    const { taps, divisor } = diffusion[pattern]
    const work = field.slice()
    for (let i = 0; i < work.length; i++) {
      const x = i % width
      const lit = work[i]! >= 0.5
      if (lit) mask[i] = 1 + 254 * (0.55 * x / width + 0.45 * noise(x, Math.floor(i / width)))
      const error = (work[i]! - Number(lit)) / divisor
      for (const [dx, dy, weight] of taps) {
        const dest = i + dy * width + dx
        if (x + dx >= 0 && x + dx < width && dest < work.length) work[dest]! += error * weight
      }
    }
  }
  return mask
}
