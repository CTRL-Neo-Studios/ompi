<script lang="ts">
// Model and tool output is untrusted. Default plugins are off so raw HTML is never parsed
// (the `html` default is the only HTML path); only safe markdown features are re-enabled,
// and the security plugin drops dangerous URL schemes (javascript:, data:text/html, …).
import alert from '@comark/vue/plugins/alert'
import security from '@comark/vue/plugins/security'
import taskList from '@comark/vue/plugins/task-list'
import { createMarkdownParser, type NodeTransform } from 'comark'
import { caret, fade } from 'comark/effects'
import { codePieces, openFence, paceArrived, paceStep, splitBlocks } from '~/utils/markdown-blocks'
import { perfTracer } from '~/utils/perf'
import { codeThemes, shikiPlugin, startShiki } from '~/utils/shiki-worker'
import type { Pace } from '~/utils/markdown-blocks'
import OmpCode from '~/components/OmpCode.vue'
import OmpPre from '~/components/OmpPre.vue'
import OmpTable from '~/components/OmpTable.vue'
import { visualsPlugin } from '~/utils/markdown-visuals'
import { ProseA, ProseH1, ProseH2, ProseH3, ProseH4, ProseImg } from '#components'
import { blockquote, em, hr, li, ol, p, strong, tbody, td, th, thead, tr, ul } from '#build/ui/prose'

// Static prose only needs Nuxt UI's classes, not a reactive component per list item or cell.
// Keep the components with behavior, including ompi's drawings, inline references and charts.
const tags = { blockquote, em, hr, li, ol, p, strong, tbody, td, th, thead, tr, ul }
const components = {
  ...Object.fromEntries(Object.keys(tags).map(tag => [tag, tag])),
  ProseA, ProseH1, ProseH2, ProseH3, ProseH4, ProseImg, ProseCode: OmpCode, ProsePre: OmpPre, ProseTable: OmpTable,
}
const styleProse: NodeTransform = ({ tag, props }) => {
  if (!Object.hasOwn(tags, tag)) return
  const theme = tags[tag as keyof typeof tags]
  if (!theme.base) return
  let base = theme.base
  if ('variants' in theme) {
    const align = props.align === 'right' || props.align === 'center' ? props.align : 'left'
    base += ` ${theme.variants.align[align]}`
  }
  const { className, class: classes, ...attrs } = props
  return { props: { ...attrs, class: classes || className ? [base, classes, className] : base } }
}

// One instance of each for every Markdown on the page: these hold no per-document state, and the
// same objects keep a block's props equal between renders so it is never patched. Highlighting
// runs in a worker (`utils/shiki-worker.ts`, plans/PERFORMANCE-2.md); its grammars warm from here.
// The visuals are marked last, after highlighting and the security pass (`utils/markdown-visuals.ts`).
const plugins = [alert(), taskList(), shikiPlugin(), security(), visualsPlugin()]
if (typeof window !== 'undefined') startShiki()
// Settled messages still render without highlighting and highlight once they come near the
// viewport: it saves the worker's time and, more, the main thread rendering spans nobody sees.
const plainPlugins = [alert(), taskList(), security(), visualsPlugin()]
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
const props = defineProps<{
  value: string
  streaming?: boolean
  /** Highlight code at once, not when it comes near the view: a copy for print is never in view. */
  eager?: boolean
}>()

// While streaming, each closed block keeps its document. Only the open tail can change.
// Keys are indices: when the tail closes, its instance stays (it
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
const slots: (Slot | undefined)[] = []
let tailStart = 0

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
        if (slots[i] !== slot) return
        slot.head = fence.head
      }
      const nodes = fence && withBody(slot.template!.nodes, fence.body)
      const doc = nodes ? { ...slot.template!, nodes: nodes as Doc['nodes'] } : await parse(text.trim(), { streaming: live })
      // Highlighting can finish after a turn settles, is replaced or leaves the screen.
      if (slots[i] !== slot) return
      while (docs.value.length < i) docs.value.push(EMPTY)
      docs.value[i] = doc
      triggerRef(docs)
      if (!live) slots[i] = undefined
      if (slot.text === text && slot.live === live) return
    }
  }
  finally {
    slot.busy = false
  }
}

// A split is final. Resume at the last unfinished block instead of slicing every previous
// paragraph out of a longer string on every frame.
function renderTo(end: number) {
  const list = splitBlocks(props.value.slice(tailStart, end))
  const first = Math.max(0, slots.length - 1)
  list.forEach((text, j) => {
    const i = first + j
    const live = j === list.length - 1
    if (!live) tailStart += text.length
    const slot = slots[i] ??= { text, live, busy: false }
    slot.text = text
    slot.live = live
    if (!slot.busy) void run(slot, i)
  })
}

const pace: Pace = { shown: 0, due: [] }
let frame = 0
let last = 0
function step(now: number) {
  // A frame's timestamp is its start, which can be before the arrival that asked for it.
  const dt = Math.max(0, now - last)
  const before = Math.floor(pace.shown)
  paceStep(pace, props.value.length, Math.max(now, last), dt)
  last = Math.max(now, last)
  if (Math.floor(pace.shown) > before) renderTo(Math.floor(pace.shown))
  frame = pace.shown < props.value.length ? requestAnimationFrame(step) : 0
}
function resetStream() {
  cancelAnimationFrame(frame)
  frame = tailStart = 0
  pace.due.length = slots.length = 0
  if (docs.value.length) docs.value = []
}
onBeforeUnmount(resetStream)
watch(() => props.streaming ? props.value : undefined, (text, previous) => {
  if (text === undefined) return resetStream()
  // A tab opened mid-reply shows what has arrived at once. A replacement isn't a delta.
  if (previous === undefined || !text.startsWith(previous)) {
    resetStream()
    pace.shown = text.length
    renderTo(text.length)
    return
  }
  paceArrived(pace, text.length, performance.now())
  if (!frame) {
    last = performance.now()
    frame = requestAnimationFrame(step)
  }
}, { immediate: true })

// Only fenced code is highlighted, so a message without a fence never needs the second parse. A
// message that streamed here is on screen, so it keeps highlighting when the stream ends. The
// scroller clips an observer rooted at the viewport, so the root is the scroller itself.
const highlight = ref(false)
watchEffect(() => {
  if (props.streaming || props.eager) highlight.value = true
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
       until the highlighted parse resolves; plain and highlighted `pre` share font and padding.
       New code themes (W31) are a new key too, so what is on screen is highlighted again. -->
  <Suspense suspensible>
    <div
      v-if="streaming"
      key="blocks"
      v-bind="$attrs"
      class="stream-water max-w-none [&>:first-child>:first-child]:mt-0 [&>:last-child>:last-child]:mb-0"
    >
      <MarkdownDocument
        v-for="(doc, i) in docs"
        :key="i"
        v-memo="[doc, i === docs.length - 1]"
        :value="doc"
        :streaming="i === docs.length - 1"
        :effects="streamEffects"
        :components="components"
        :transform-node="styleProse"
        class="contents"
        :class="{ 'comark-stream': i === docs.length - 1 }"
      />
    </div>
    <Markdown
      v-else
      ref="whole"
      :key="highlight ? `hl:${codeThemes?.light}:${codeThemes?.dark}` : 'plain'"
      v-bind="$attrs"
      :value="value"
      :plugins="highlight ? plugins : plainPlugins"
      :options="options"
      :components="components"
      :transform-node="styleProse"
      class="max-w-none *:first:mt-0 *:last:mb-0"
    />
  </Suspense>
</template>

<style>
/* Minimal keeps a still 2 px bar; the other layouts use a status mark (main.css). */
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
/* The pixel caret carries the motion. Keep the newest line at full contrast. */
html[data-preset="digitization"] {
  & .stream-water { mask: none; }
  /* A thought already has a leading matrix. An answer has the caret instead. */
  & .thought-row .stream-caret { display: none !important; }
  & .answer.stream-water + .thinking .matrix { display: none; }
}
</style>
