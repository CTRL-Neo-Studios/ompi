<script lang="ts">
// Model and tool output is untrusted. Default plugins are off so raw HTML is never parsed
// (the `html` default is the only HTML path); only safe markdown features are re-enabled,
// and the security plugin drops dangerous URL schemes (javascript:, data:text/html, …).
import alert from '@comark/vue/plugins/alert'
import security from '@comark/vue/plugins/security'
import shiki from '@comark/plugin-shiki'
import taskList from '@comark/vue/plugins/task-list'
import { caret, fade } from 'comark/effects'
import { splitBlocks } from '~/utils/markdown-blocks'

// One instance of each for every Markdown on the page: these hold no per-document state, and the
// same objects keep a block's props equal between renders so it is never patched.
const plugins = [alert(), taskList(), shiki(), security()]
// Highlighting is nearly all of a message's parse time (98% over the 40-turn perf fixture), so
// settled messages first render without it and highlight once they come near the viewport.
const plainPlugins = [alert(), taskList(), security()]
const FENCE = /^ {0,3}(?:```|~~~)/m
const options = { registerDefaultPlugins: false } as const
// While a reply streams, each word fades in over 160 ms and a caret marks where text is landing
// (UI-OVERHAUL §7). Code blocks never fade (comark's default exclusions); reduced motion turns
// the fade off in comark's own stylesheet. Fade state lives in each Markdown, not in these objects.
const streamEffects = [fade({ duration: 160, easing: 'ease-out' }), caret({ class: 'stream-caret' })]
</script>

<script setup lang="ts">
defineOptions({ inheritAttrs: false })
const props = defineProps<{ value: string, streaming?: boolean }>()

// While streaming, each closed block is its own Markdown whose value never changes, so a delta
// re-parses only the open tail. Keys are indices: when the tail closes, its instance stays (it
// re-parses once without streaming, finishing its fade) and a new instance takes the new tail.
// The block wrappers are `display: contents`, so the blocks' elements lay out as siblings and
// margins collapse as in one document; the first/last margin rules reach through the wrappers.
// When streaming ends the root swaps to one Markdown of the whole text (blocks split a document
// slightly differently: loose lists across a split, link definitions in a later block). Suspense
// keeps the blocks on screen until that parse resolves, so the swap never shows an empty frame.
const blocks = computed(() => (props.streaming ? splitBlocks(props.value) : []))

// Only fenced code is highlighted, so a message without a fence never needs the second parse. A
// message that streamed here is on screen, so it keeps highlighting when the stream ends. The
// scroller clips an observer rooted at the viewport, so the root is the scroller itself.
const highlight = ref(false)
watchEffect(() => {
  if (props.streaming) highlight.value = true
})
const whole = useTemplateRef<{ $el: Element }>('whole')
let observer: IntersectionObserver | undefined
// Called on mount and whenever the Suspense resolves: before both, the element may still sit in
// a Suspense's detached container, where it has no scroller to find.
function observe() {
  const el = whole.value?.$el
  if (highlight.value || observer || !el?.isConnected || !FENCE.test(props.value)) return
  observer = new IntersectionObserver((entries) => {
    if (!entries.some(e => e.isIntersecting)) return
    highlight.value = true
    observer!.disconnect()
  }, { root: el.closest('.overflow-y-auto'), rootMargin: '1000px 0px' })
  observer.observe(el)
}
onMounted(observe)
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <!-- The highlighted render is a new root (its key), so Suspense keeps the plain one on screen
       until the highlighted parse resolves; plain and highlighted `pre` share font and padding. -->
  <Suspense
    suspensible
    @resolve="observe"
  >
    <div
      v-if="streaming"
      key="blocks"
      v-bind="$attrs"
      class="max-w-none [&>:first-child>:first-child]:mt-0 [&>:last-child>:last-child]:mb-0"
    >
      <Markdown
        v-for="(block, i) in blocks"
        :key="i"
        :value="block"
        :streaming="i === blocks.length - 1"
        :plugins="plugins"
        :options="options"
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
</style>
