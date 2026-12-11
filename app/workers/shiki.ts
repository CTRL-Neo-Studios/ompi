// Shiki on its own thread (plans/PERFORMANCE-2.md §3.1). The main thread's `shiki` plugin
// (`utils/shiki-worker.ts`) sends the nodes of a parse that hold code; they are highlighted here by
// `@comark/plugin-shiki`'s own function with its default themes and languages, so they come back
// as the in-thread plugin made them, or in the code themes of the palettes in use (W31 §3.6).
import { highlightCodeBlocks } from '@comark/plugin-shiki'
import type { Node } from 'comark'
import type { ThemeRegistration } from 'shiki'
import type { CodeTheme } from '../utils/palettes'
import type { ShikiReply, ShikiRequest } from '../utils/shiki-worker'

const THEMES: Record<CodeTheme, () => Promise<{ default: unknown }>> = {
  'material-theme-lighter': () => import('shiki/dist/themes/material-theme-lighter.mjs'),
  'material-theme-palenight': () => import('shiki/dist/themes/material-theme-palenight.mjs'),
  'catppuccin-latte': () => import('shiki/dist/themes/catppuccin-latte.mjs'),
  'catppuccin-frappe': () => import('shiki/dist/themes/catppuccin-frappe.mjs'),
  'catppuccin-macchiato': () => import('shiki/dist/themes/catppuccin-macchiato.mjs'),
  'catppuccin-mocha': () => import('shiki/dist/themes/catppuccin-mocha.mjs'),
  'github-light': () => import('shiki/dist/themes/github-light.mjs'),
  'github-dark': () => import('shiki/dist/themes/github-dark.mjs'),
  'one-light': () => import('shiki/dist/themes/one-light.mjs'),
  'one-dark-pro': () => import('shiki/dist/themes/one-dark-pro.mjs'),
  'vitesse-light': () => import('shiki/dist/themes/vitesse-light.mjs'),
  'vitesse-dark': () => import('shiki/dist/themes/vitesse-dark.mjs'),
  'solarized-light': () => import('shiki/dist/themes/solarized-light.mjs'),
  'solarized-dark': () => import('shiki/dist/themes/solarized-dark.mjs'),
  'rose-pine-dawn': () => import('shiki/dist/themes/rose-pine-dawn.mjs'),
  'rose-pine': () => import('shiki/dist/themes/rose-pine.mjs'),
  'gruvbox-light-medium': () => import('shiki/dist/themes/gruvbox-light-medium.mjs'),
  'gruvbox-dark-medium': () => import('shiki/dist/themes/gruvbox-dark-medium.mjs'),
  'nord': () => import('shiki/dist/themes/nord.mjs'),
  'dracula': () => import('shiki/dist/themes/dracula.mjs'),
  'tokyo-night': () => import('shiki/dist/themes/tokyo-night.mjs'),
}
const theme = async (name: CodeTheme) => (await THEMES[name]()).default as ThemeRegistration

const highlight = async (nodes: Node[], themes?: ShikiRequest['themes']) => {
  const options = themes && { themes: { light: await theme(themes.light), dark: await theme(themes.dark) } }
  return (await highlightCodeBlocks({ nodes, frontmatter: {}, meta: {} }, options)).nodes
}
const reply = (r: ShikiReply) => postMessage(r)

addEventListener('message', async ({ data }: MessageEvent<ShikiRequest>) => {
  const start = performance.now()
  try {
    reply({ id: data.id, nodes: await highlight(data.nodes, data.themes), ms: performance.now() - start })
  }
  catch (e) {
    reply({ id: data.id, error: e instanceof Error ? e.message : String(e) })
  }
})

// Loading the themes and compiling each grammar costs most on first use, so the languages models
// write most are compiled from launch, one at a time, letting a waiting request in between.
const WARM: [language: string, code: string][] = [
  ['ts', 'import { a } from \'b\'\nexport const x: Map<string, number> = new Map()\nasync function f(y?: number) { return `${y}` } // c'],
  ['js', 'const { a, b } = require(\'c\')\nexport default async (x) => { await a(x, [1, "2"], /re/g) } // d'],
  ['tsx', 'export const A = ({ b }: { b: string }) => <div className="c">{b}</div>'],
  ['vue', '<template>\n  <div :a="b" @click="c(1)">{{ d }}</div>\n</template>'],
  ['bash', 'for f in *.ts; do echo "$f" | grep -q x && rm -rf "$HOME/tmp"; done # c'],
  ['json', '{ "a": [1, true, null], "b": { "c": "d" } }'],
  ['yaml', 'a:\n  - b: 1\n    c: "d" # e'],
]
// Not awaited at the top level, so the module finishes loading and takes requests while it warms.
void (async () => {
  for (const [language, code] of WARM) {
    await highlight([['pre', { language }, ['code', {}, code]]])
    await new Promise(resolve => setTimeout(resolve))
  }
})()
