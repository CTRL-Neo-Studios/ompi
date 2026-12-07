// Drawings in replies (plans/W13 §3): a ```svg block is shown as a picture, not as code. The
// model colours a drawing with currentColor and a fixed set of variables (`--fg`, `--muted`, …,
// `--c1`…`--c6`, the names omp's own prompt uses); an <img> can't see the page's CSS, so their
// values are written in. As an <img> the drawing runs no script and loads nothing, which keeps
// untrusted model output harmless.
import type { ComarkPlugin, Node } from 'comark'

export const SVG_COLORS = ['fg', 'muted', 'border', 'surface', 'accent', 'success', 'warning', 'error', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6'] as const
export type Palette = Record<(typeof SVG_COLORS)[number], string>

const VAR = /var\(\s*--([\w-]+)\s*(?:,([^()]*))?\)/g
const ROOT = /^<svg\b[^>]*>/i
const VIEWBOX = /\sviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i
/** Models drift from the list (`--surface-1`, `--color-foreground`): a name the palette lacks
 *  takes its own fallback, else the colour its words point at, else the text colour. */
const NEAR: [RegExp, keyof Palette][] = [
  [/muted|dim|subtle|secondary/, 'muted'],
  [/border|line|stroke|grid|rule/, 'border'],
  [/surface|bg|background|card|panel/, 'surface'],
  [/accent|primary|brand|highlight/, 'accent'],
  [/success|green/, 'success'],
  [/warn|yellow|amber/, 'warning'],
  [/error|danger|red|fail/, 'error'],
]
const colorFor = (name: string, palette: Palette, fallback?: string): string =>
  palette[name as keyof Palette] ?? (fallback?.trim() || palette[NEAR.find(([re]) => re.test(name))?.[1] ?? 'fg'])

/** A `data:` URL showing `source` in `palette`'s colours, or undefined when `source` isn't one
 *  whole SVG document (so a block still streaming stays code). */
export function svgImage(source: string, palette: Palette): string | undefined {
  const text = source.trim().replace(/^<\?xml[^>]*\?>\s*/i, '')
  const root = ROOT.exec(text)?.[0]
  if (!root || !/<\/svg>$/i.test(text)) return
  const extra: string[] = []
  if (!/\sxmlns\s*=/.test(root)) extra.push('xmlns="http://www.w3.org/2000/svg"')
  // currentColor is the theme's text colour.
  if (!/\scolor\s*=/.test(root)) extra.push(`color="${palette.fg}"`)
  // An <img> takes its size from width and height; with only a viewBox it would be 300 × 150.
  const box = VIEWBOX.exec(root)
  if (box && !/\swidth\s*=/.test(root)) extra.push(`width="${box[1]}"`)
  if (box && !/\sheight\s*=/.test(root)) extra.push(`height="${box[2]}"`)
  const head = extra.length ? root.replace(/^<svg\b/i, `<svg ${extra.join(' ')}`) : root
  const doc = (head + text.slice(root.length)).replace(VAR, (_, name: string, fallback?: string) => colorFor(name, palette, fallback))
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(doc)}`
}

/** The drawing's own `<title>`, for its alt text. */
export const svgTitle = (source: string): string | undefined => /<title[^>]*>([^<]+)<\/title>/i.exec(source)?.[1]?.trim()

const textOf = (node: Node): string => (typeof node === 'string' ? node : node.slice(2).map(n => textOf(n as Node)).join(''))

/** Marks each ```svg fence with its source as `drawing`, for `OmpPre` to show. Runs after
 *  highlighting, so the code underneath stays highlighted for "Show code". */
export function drawingsPlugin(): ComarkPlugin {
  const mark = (nodes: Node[]): void => {
    for (const n of nodes) {
      if (typeof n === 'string' || !Array.isArray(n)) continue
      const props = n[1] as Record<string, unknown>
      if (n[0] === 'pre' && props.language === 'svg') props.drawing = textOf(n).trim()
      else mark(n.slice(2) as Node[])
    }
  }
  return {
    name: 'drawings',
    post(state) {
      mark(state.tree.nodes)
    },
  }
}
