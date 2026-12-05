<script setup lang="ts">
// Model and tool output is untrusted. Default plugins are off so raw HTML is never parsed
// (the `html` default is the only HTML path); only safe markdown features are re-enabled,
// and the security plugin drops dangerous URL schemes (javascript:, data:text/html, …).
import alert from '@comark/vue/plugins/alert'
import security from '@comark/vue/plugins/security'
import shiki from '@comark/plugin-shiki'
import taskList from '@comark/vue/plugins/task-list'
import { caret, fade } from 'comark/effects'

const props = defineProps<{ value: string, streaming?: boolean }>()

const plugins = [alert(), taskList(), shiki(), security()]
const options = { registerDefaultPlugins: false } as const
// While a reply streams, each word fades in over 160 ms and a caret marks where text is landing
// (UI-OVERHAUL §7). Code blocks never fade (comark's default exclusions); reduced motion turns
// the fade off in comark's own stylesheet.
const streamEffects = [fade({ duration: 160, easing: 'ease-out' }), caret({ class: 'stream-caret' })]
const effects = computed(() => (props.streaming ? streamEffects : undefined))
</script>

<template>
  <Markdown
    :value="value"
    :streaming="streaming"
    :plugins="plugins"
    :options="options"
    :effects="effects"
    class="max-w-none *:first:mt-0 *:last:mb-0"
  />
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
