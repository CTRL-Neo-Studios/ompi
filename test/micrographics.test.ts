// bun test test/micrographics.test.ts
// Each micrographic strip is played by stepping a mask along it (`mg-step`, main.css): the CSS
// that names a strip says how many frames it has (`--n`), and a wrong count shows half frames or
// skips some. The count is the strip's width over its height (square frames side by side).
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const SOURCES = ['app/assets/css/main.css', 'app/components/session/ThinkingIndicator.vue']

test('every strip the app names is played with its own frame count', () => {
  const uses = SOURCES.flatMap(file => [...readFileSync(join(ROOT, file), 'utf8').matchAll(/--mg: url\('\/micrographics\/(strips\/[\w-]+\.svg)'\);\s*--n: (\d+);/g)]
    .map(([, strip, n]) => ({ file, strip: strip!, n: Number(n) })))
  expect(uses.length).toBeGreaterThan(0)
  for (const u of uses) {
    const [, , w, h] = /viewBox="([^"]+)"/.exec(readFileSync(join(ROOT, 'public/micrographics', u.strip), 'utf8'))![1]!.split(' ').map(Number)
    expect({ ...u, frames: Math.round(w! / h!) }).toEqual({ ...u, frames: u.n })
  }
})
