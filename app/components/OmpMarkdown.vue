<script lang="ts">
// Model and tool output is untrusted. Default plugins are off so raw HTML is never parsed
// (the `html` default is the only HTML path); only safe markdown features are re-enabled,
// and the security plugin drops dangerous URL schemes (javascript:, data:text/html, …).
import alert from '@comark/vue/plugins/alert'
import security from '@comark/vue/plugins/security'
import shiki from '@comark/plugin-shiki'
import taskList from '@comark/vue/plugins/task-list'
import { createMarkdownParser } from 'comark'
import { caret, fade } from 'comark/effects'
import { codePieces, openFence, paceArrived, paceStep, splitBlocks } from '~/utils/markdown-blocks'
import { perfTracer } from '~/utils/perf'
import type { Pace } from '~/utils/markdown-blocks'

// One instance of each for every Markdown on the page: these hold no per-document state, and the
// same objects keep a block's props equal between renders so it is never patched.
const plugins = [alert(), taskList(), shiki(), security()]
// Highlighting is nearly all of a message's parse time (98% over the 40-turn perf fixture), so
// settled messages first render without it and highlight once they come near the viewport.
const plainPlugins = [alert(), taskList(), security()]
const FENCE = /^ {0,3}(?:```|~~~)/m
// The tracer is a no-op unless the perf probe is on (its long-frame trace).
const options = { registerDefaultPlugins: false, tracer: perfTracer } as const
// While a reply streams (QOL1-PATCH1 §3.9), its text is released at an even pace whatever rhythm
// the model sends it in (`paceStep`: each arrival all shown 400 ms after it came, spread over that
// time), before it is split into blocks, so blocks come in order with one caret. Each frame's
// release fades in over FADE_MS as a whole (a slower fade staggered by word cost up to a fifth
// of a frame in WebKit), and the streaming block's last line sits under a waterline
// (`.stream-water`) that the text rises out of. A caret marks where text is landing
// (UI-OVERHAUL §7). Code blocks never fade and appear whole (comark's default exclusions);
// reduced motion turns the fade off in comark's own stylesheet. Fade state lives in each
// Markdown, not in these objects.
const FADE_MS = 160
const streamEffects = [fade({ duration: FADE_MS, delay: 0, easing: 'ease-out' }), caret({ class: 'stream-caret' })]
// Streaming blocks are parsed here, not by Markdown, so a block keeps showing its last document
// until the next one is ready (Markdown would blank a new instance or a swapped-in block).
const parse = createMarkdownParser({ ...options, plugins })
type Doc = Awaited<ReturnType<typeof parse>>
const EMPTY: Doc = { nodes: [], frontmatter: {}, meta: {} }

// Shiki is one highlighter for every parser on the page, created on first use: loading its themes
// and grammars and compiling the first grammar takes ~400 ms (bun, ~0.9 s in WKWebView), and each
// further language pays its own first compile (JavaScript ~80 ms). That lands in whichever frame
// first parses a fenced block, so it is paid up front once the app is idle, one language per
// quiet spell. WebKit has no requestIdleCallback, so idle is tracked here: no input, no stream
// and no late timer (a long task: a session opening) for QUIET_MS.
const WARM: [lang: string, code: string][] = [
  ['ts', 'import { a } from \'b\'\nexport const x: Map<string, number> = new Map()\nasync function f(y?: number) { return `${y}` } // c'],
  ['js', 'const { a, b } = require(\'c\')\nexport default async (x) => { await a(x, [1, "2"], /re/g) } // d'],
  ['tsx', 'export const A = ({ b }: { b: string }) => <div className="c">{b}</div>'],
  ['vue', '<template>\n  <div :a="b" @click="c(1)">{{ d }}</div>\n</template>'],
  ['bash', 'for f in *.ts; do echo "$f" | grep -q x && rm -rf "$HOME/tmp"; done # c'],
  ['json', '{ "a": [1, true, null], "b": { "c": "d" } }'],
  ['yaml', 'a:\n  - b: 1\n    c: "d" # e'],
]
const QUIET_MS = 2000
/** OmpMarkdown instances streaming now; the warm-up waits for them. */
let streams = 0
if (typeof window !== 'undefined') {
  const done = new AbortController()
  let quietSince = performance.now()
  const input = () => (quietSince = performance.now())
  for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const) addEventListener(type, input, { capture: true, passive: true, signal: done.signal })
  const tick = (i: number, due: number) => {
    const [lang, code] = WARM[i] ?? []
    if (!lang) return done.abort()
    const now = performance.now()
    if (streams || now - due > 50) quietSince = now
    if (now - quietSince < QUIET_MS) return void setTimeout(tick, 250, i, now + 250)
    void parse(`\`\`\`${lang}\n${code}\n\`\`\``).then(() => setTimeout(tick, 250, i + 1, performance.now() + 250))
  }
  setTimeout(tick, 250, 0, performance.now() + 250)
}

// `nodes` with `body` as the text of the last fenced block's code (a fenced block in a list item
// included), copying only the path to it so every other node keeps its identity. The body goes in
// as stable pieces, so a delta rewrites only the last text node, not the whole code.
function withBody(nodes: unknown[], body: string): unknown[] | undefined {
  const last = nodes.at(-1)
  if (!Array.isArray(last)) return
  if (last[0] === 'pre') {
    const code = last[2]
    return Array.isArray(code) ? [...nodes.slice(0, -1), ['pre', last[1], [code[0], code[1], ...codePieces(body)]]] : undefined
  }
  const inner = withBody(last.slice(2), body)
  return inner && [...nodes.slice(0, -1), [last[0], last[1], ...inner]]
}
</script>

<script setup lang="ts">
defineOptions({ inheritAttrs: false })
const props = defineProps<{ value: string, streaming?: boolean }>()
watch(() => props.streaming, (on, was) => (streams += Number(!!on) - Number(!!was)), { immediate: true })
onBeforeUnmount(() => props.streaming && streams--)

// While streaming, each closed block is its own Markdown whose document never changes, so a delta
// re-parses only the open tail. Keys are indices: when the tail closes, its instance stays (it
// re-parses once without streaming, finishing its fade) and a new instance takes the new tail.
// The block wrappers are `display: contents`, so the blocks' elements lay out as siblings and
// margins collapse as in one document; the first/last margin rules reach through the wrappers.
// When streaming ends the root swaps to one Markdown of the whole text (blocks split a document
// slightly differently: loose lists across a split, link definitions in a later block). Suspense
// keeps the blocks on screen until that parse resolves, so the swap never shows an empty frame.
const docs = shallowRef<Doc[]>([])
// Per block: the text and liveness last asked for, whether a parse is running, and for an open
// fence the parsed document of its head (text before the body, plus a closing fence).
interface Slot { text: string, live: boolean, busy: boolean, head?: string, template?: Doc }
const slots: Slot[] = []

function show(i: number, doc: Doc) {
  const next = docs.value.slice()
  for (let j = next.length; j < i; j++) next[j] = EMPTY
  next[i] = doc
  docs.value = next
}

// Parses block `i` until its document matches its latest text; deltas that land meanwhile are
// coalesced into the next round. An open fence at the end of the tail is not re-parsed: its head
// is parsed once, highlighted, and the body goes in as plain text, so a delta costs one text node
// update however long the code grows. When the fence closes, the block keeps showing that until
// the full parse lands, highlighting it in place.
async function run(slot: Slot, i: number) {
  slot.busy = true
  try {
    for (;;) {
      const { text, live } = slot
      const fence = live ? openFence(text) : undefined
      if (fence && slot.head !== fence.head) {
        slot.template = await parse(`${fence.head}${fence.fence}`.trim())
        slot.head = fence.head
      }
      const nodes = fence && withBody(slot.template!.nodes, fence.body)
      show(i, nodes ? { ...slot.template!, nodes: nodes as Doc['nodes'] } : await parse(text.trim(), { streaming: live }))
      if (slot.text === text && slot.live === live) return
    }
  }
  finally {
    slot.busy = false
  }
}

// The paced text. What is there when this mounts (a session opened mid-reply) shows at once.
const pace: Pace = { shown: props.value.length, due: [] }
const paced = shallowRef(props.value)
let frame = 0
let last = 0
function step(now: number) {
  // A frame's timestamp is its start, which can be before the arrival that asked for it.
  const dt = Math.max(0, now - last)
  paceStep(pace, props.value.length, Math.max(now, last), dt)
  last = Math.max(now, last)
  paced.value = props.value.slice(0, Math.floor(pace.shown))
  frame = pace.shown < props.value.length ? requestAnimationFrame(step) : 0
}
watch(() => props.value, (v) => {
  if (!props.streaming) return
  paceArrived(pace, v.length, performance.now())
  if (!frame) {
    last = performance.now()
    frame = requestAnimationFrame(step)
  }
})
onBeforeUnmount(() => cancelAnimationFrame(frame))

watch(() => props.streaming && splitBlocks(paced.value), (list) => {
  if (!list) return
  slots.length = Math.min(slots.length, list.length)
  if (docs.value.length > list.length) docs.value = docs.value.slice(0, list.length)
  list.forEach((text, i) => {
    const live = i === list.length - 1
    let slot = slots[i]
    if (slot?.text === text && slot.live === live) return
    slot ??= slots[i] = { text, live, busy: false }
    slot.text = text
    slot.live = live
    if (!slot.busy) void run(slot, i)
  })
}, { immediate: true })

// Only fenced code is highlighted, so a message without a fence never needs the second parse. A
// message that streamed here is on screen, so it keeps highlighting when the stream ends. The
// scroller clips an observer rooted at the viewport, so the root is the scroller itself.
const highlight = ref(false)
watchEffect(() => {
  if (props.streaming) highlight.value = true
})
const whole = useTemplateRef<{ $el: Element }>('whole')
let observer: IntersectionObserver | undefined
// The rendered root may still sit in a Suspense's detached container on mount, where it has no
// scroller to find, and a suspensible Suspense under another one doesn't emit `resolve` when its
// content lands. So until the element is in the page, observing retries each frame.
let unmounted = false
function observe() {
  const el = whole.value?.$el
  if (unmounted || highlight.value || observer || !FENCE.test(props.value)) return
  if (!el?.isConnected) {
    requestAnimationFrame(observe)
    return
  }
  observer = new IntersectionObserver((entries) => {
    if (!entries.some(e => e.isIntersecting)) return
    highlight.value = true
    observer!.disconnect()
  }, { root: el.closest('.overflow-y-auto'), rootMargin: '1000px 0px' })
  observer.observe(el)
}
onMounted(observe)
onBeforeUnmount(() => {
  unmounted = true
  observer?.disconnect()
})
</script>

<template>
  <!-- The highlighted render is a new root (its key), so Suspense keeps the plain one on screen
       until the highlighted parse resolves; plain and highlighted `pre` share font and padding. -->
  <Suspense suspensible>
    <div
      v-if="streaming"
      key="blocks"
      v-bind="$attrs"
      class="stream-water max-w-none [&>:first-child>:first-child]:mt-0 [&>:last-child>:last-child]:mb-0"
    >
      <Markdown
        v-for="(doc, i) in docs"
        :key="i"
        :value="doc"
        :streaming="i === docs.length - 1"
        :effects="streamEffects"
        class="contents"
      />
    </div>
    <Markdown
      v-else
      ref="whole"
      :key="highlight ? 'highlighted' : 'plain'"
      v-bind="$attrs"
      :value="value"
      :plugins="highlight ? plugins : plainPlugins"
      :options="options"
      class="max-w-none *:first:mt-0 *:last:mb-0"
    />
  </Suspense>
</template>

<style>
/* The caret: a still 2 px bar in the text colour (Minimal); Default swaps in the dot glyph (main.css). */
.stream-caret {
  display: inline-block;
  width: 2px !important;
  height: 1.05em;
  margin: 0 0 0 2px !important;
  vertical-align: -0.2em;
  background-color: var(--ui-text-highlighted) !important;
  animation: none !important;
}
/* The waterline (QOL1-PATCH1 §3.9): the streaming text's last line sits under a fade, so paced
   text comes up out of it, top to bottom, and is fully there once the next line pushes it up. A
   mask on one element, where a slow fade per word cost a fifth of a frame in WebKit. */
.stream-water {
  -webkit-mask-image: linear-gradient(#000 calc(100% - 1.75em), #0006);
  mask-image: linear-gradient(#000 calc(100% - 1.75em), #0006);
}
</style>
