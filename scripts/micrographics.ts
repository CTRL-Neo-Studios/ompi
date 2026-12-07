#!/usr/bin/env bun
// Copies the micrographics ompi uses from the Fox Rockett "Micrographics Vol.1" pack (licensed;
// kept, never edited, in the git-ignored `new-outside-items/`) to `public/micrographics/`, which
// is committed (plans/QOL1-PATCH1.md §3.1, D1). Only what ompi uses is copied, and every change
// to a copy is made here, so `bun scripts/micrographics.ts` rebuilds the folder from the pack.
//
// A copy is cleaned: no XML header, ids or Illustrator names; its stylesheet's rules become
// attributes; black becomes `currentColor`, so a glyph takes the colour of the text around it as
// an icon and works as a mask. Two kinds come out:
//   strips/  frames side by side in one SVG, played as a CSS mask stepped along them;
//   icons/   single glyphs: masks too, and the `mg` icon collection (`i-mg-…`, nuxt.config.ts).
// ompi's own glyphs (`utils/dots.ts`) are drawn into strips here too, so every animated glyph
// works the same way.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MATRIX_STEPS, dotFrame } from '../app/utils/dots'

const ROOT = join(import.meta.dir, '..')
const PACK = join(ROOT, 'new-outside-items/Micrographics Vol.1 - Fox Rockett Studio/Components Library/SVG')
const OUT = join(ROOT, 'public/micrographics')

interface Glyph { box: [number, number, number, number], body: string }

/** Component `n` of the pack, cleaned. */
function component(n: number): Glyph {
  const src = readFileSync(join(PACK, `Micrographics Vol.1 - Component ${n}.svg`), 'utf8')
  const box = /viewBox="([^"]+)"/.exec(src)![1]!.split(/\s+/).map(Number) as Glyph['box']
  // `.cls-1, .cls-2 { stroke: #000; }` → per class, its declarations as attributes.
  const rules = new Map<string, Map<string, string>>()
  for (const [, selectors, decls] of (/<style>([\s\S]*?)<\/style>/.exec(src)?.[1] ?? '').matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    for (const sel of selectors!.split(',').map(s => s.trim().replace(/^\./, ''))) {
      const attrs = rules.get(sel) ?? new Map<string, string>()
      for (const d of decls!.split(';')) {
        const [k, v] = d.split(':').map(s => s?.trim())
        if (k && v) attrs.set(k, v.replace(/(\d)px\b/g, '$1'))
      }
      rules.set(sel, attrs)
    }
  }
  const body = src
    .slice(src.indexOf('>', src.indexOf('<svg')) + 1, src.lastIndexOf('</svg>'))
    .replace(/<defs>[\s\S]*?<\/defs>/, '')
    .replace(/\s(?:id|data-name)="[^"]*"/g, '')
    .replace(/\sclass="([^"]*)"/g, (_, cls: string) => {
      const attrs = new Map<string, string>()
      for (const c of cls.split(/\s+/)) for (const [k, v] of rules.get(c) ?? []) attrs.set(k, v)
      return [...attrs].map(([k, v]) => ` ${k}="${v}"`).join('')
    })
    .replace(/#000(?:000)?\b/g, 'currentColor')
    .replace(/<g>\s*([\s\S]*?)\s*<\/g>/g, '$1')
    .replace(/>\s+</g, '><')
    .trim()
  return { box, body }
}

const num = (n: number) => String(Math.round(n * 100) / 100)

function svg(w: number, h: number, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${num(w)} ${num(h)}"><g fill="currentColor">${body}</g></svg>\n`
}

/** Frames side by side, each in its own box's width. */
function strip(frames: Glyph[]): string {
  const [, , w, h] = frames[0]!.box
  return svg(w * frames.length, h, frames.map((f, i) => `<g transform="translate(${num(i * w - f.box[0])} ${num(-f.box[1])})">${f.body}</g>`).join(''))
}

const icon = (g: Glyph): string => svg(g.box[2], g.box[3], g.box[0] || g.box[1] ? `<g transform="translate(${num(-g.box[0])} ${num(-g.box[1])})">${g.body}</g>` : g.body)

/** The `index`-th element `tag` of `body` (in drawing order) gets `attrs`. */
function eachElement(body: string, tag: RegExp, attrs: (i: number, count: number) => string): string {
  const count = body.match(new RegExp(tag.source, 'g'))?.length ?? 0
  let i = 0
  return body.replace(new RegExp(tag.source, 'g'), m => `${m} ${attrs(i++, count)}`)
}

// A ring of dots or ticks as a still glyph with a bright head and a fading tail, drawn in the
// pack's clockwise order, so turning it in steps reads as a spinner.
const graded = (g: Glyph, tag: RegExp): Glyph => ({ ...g, body: eachElement(g.body, tag, (i, n) => `opacity="${num(0.15 + 0.85 * (i / (n - 1)) ** 2)}"`) })

// ompi's own glyphs (utils/dots.ts), drawn on the same footing.
const ring3 = (): Glyph[] => dotFrame(0).map((_, n) => ({
  box: [0, 0, 12, 12],
  body: dotFrame(n).map((o, i) => `<circle cx="${2 + (i % 3) * 4}" cy="${2 + Math.floor(i / 3) * 4}" r="1.55" opacity="${o}"/>`).join(''),
}))
const matrix4 = (): Glyph[] => MATRIX_STEPS.map(lit => ({
  box: [0, 0, 16, 16],
  body: Array.from({ length: 16 }, (_, i) => `<rect x="${num(((i % 4) * 13) / 3)}" y="${num((Math.floor(i / 4) * 13) / 3)}" width="3" height="3" rx=".6" opacity="${lit.includes(i) ? 1 : 0.2}"/>`).join(''),
}))

interface Output { file: string, from: string, change: string, write: () => string }
const OUTPUTS: Output[] = [
  { file: 'strips/loader.svg', from: '49–56', change: 'The eight frames in order, as one strip (the mockup\'s loader).', write: () => strip([49, 50, 51, 52, 53, 54, 55, 56].map(component)) },
  { file: 'strips/clock.svg', from: '64, 59, 62, 58, 63, 57, 61, 60', change: 'The hand\'s eight positions in clockwise order, as one strip.', write: () => strip([64, 59, 62, 58, 63, 57, 61, 60].map(component)) },
  { file: 'strips/clock-filled.svg', from: '23, 16, 21, 18, 20, 19, 22, 17', change: 'The filled clock\'s eight positions in clockwise order, as one strip.', write: () => strip([23, 16, 21, 18, 20, 19, 22, 17].map(component)) },
  { file: 'strips/ring3.svg', from: 'ompi (utils/dots.ts)', change: 'ompi\'s own 3×3 ring, today\'s spinner and caret, eight frames.', write: () => strip(ring3()) },
  { file: 'strips/matrix4.svg', from: 'ompi (utils/dots.ts), after Nuxt UI\'s ChatMessages example', change: 'The 4×4 matrix\'s 32 steps, today\'s thinking indicator.', write: () => strip(matrix4()) },
  { file: 'icons/ring.svg', from: '149', change: 'Dots graded from a bright head to a faint tail, clockwise, so it reads as a spinner when turned.', write: () => icon(graded(component(149), /<circle\b/)) },
  { file: 'icons/ticks.svg', from: '12', change: 'Ticks graded from a bright head to a faint tail, clockwise.', write: () => icon(graded(component(12), /<line\b/)) },
  { file: 'icons/globe.svg', from: '44', change: 'Cleaned.', write: () => icon(component(44)) },
  { file: 'icons/orbit.svg', from: '130', change: 'Cleaned.', write: () => icon(component(130)) },
  { file: 'icons/sparkle.svg', from: '135', change: 'Cleaned.', write: () => icon(component(135)) },
  { file: 'icons/star.svg', from: '41', change: 'Cleaned.', write: () => icon(component(41)) },
  { file: 'icons/crosses.svg', from: '24', change: 'Cleaned.', write: () => icon(component(24)) },
  { file: 'icons/dot-grid.svg', from: '88', change: 'Cleaned.', write: () => icon(component(88)) },
  { file: 'icons/dot-ring.svg', from: '27', change: 'Cleaned.', write: () => icon(component(27)) },
]

rmSync(OUT, { recursive: true, force: true })
for (const o of OUTPUTS) {
  mkdirSync(join(OUT, o.file, '..'), { recursive: true })
  writeFileSync(join(OUT, o.file), o.write())
}
const rows = OUTPUTS.map(o => `| \`${o.file}\` | ${o.from} | ${o.change} |`).join('\n')
writeFileSync(join(OUT, 'SOURCES.md'), `# Micrographics

Copies from Fox Rockett Studio's "Micrographics Vol.1" (licensed for ompi), made by
\`scripts/micrographics.ts\` from the pack, which is not in this repo. Component numbers are the
pack's (\`Components Library/SVG\`). Every copy is cleaned (no ids or Illustrator names, styles as
attributes, black as \`currentColor\`); the changes beyond that are listed. Don't edit these files:
change the script and run it again.

| File | From | Change |
|---|---|---|
${rows}
`)
console.log(`${OUTPUTS.length} files in ${OUT}`)
