<script setup lang="ts">
// What the streaming turn is doing (QoL1 §3.6, after Nuxt UI's ChatMessages indicator example):
// a 4×4 dot matrix stepping through its patterns, and a status line that scrambles from one text
// to the next. The matrix is a CSS animation (`ompi-matrix`, plugins/dots) that runs only while
// `active`; the scramble runs only when the text changes, for SCRAMBLE frames. Settled, the line
// is plain and there is no matrix (a still one read as a stalled spinner). Minimal shows the line
// alone.
import { MATRIX_MS, MATRIX_STEPS, matrixSvg } from '~/utils/dots'

const props = defineProps<{ text: string, active?: boolean }>()

const SCRAMBLE = 15
const CHARS = 'abcdefghijklmnopqrstuvwxyz'
/** The still frame: shown with reduced motion. */
const still = matrixSvg(MATRIX_STEPS[0]!)
const loop = `${MATRIX_STEPS.length * MATRIX_MS}ms`
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches

const shown = ref(props.text)
let raf = 0
watch(() => props.text, (to) => {
  cancelAnimationFrame(raf)
  const from = shown.value
  if (reduce || !from) {
    shown.value = to
    return
  }
  const len = Math.max(from.length, to.length)
  let frame = 0
  // Left to right: settled letters of the new text, two random ones at the edge, the old text.
  const step = () => {
    const edge = (++frame / SCRAMBLE) * len
    let out = ''
    for (let i = 0; i < len; i++) out += i < edge - 2 ? (to[i] ?? '') : i < edge ? CHARS[Math.floor(Math.random() * CHARS.length)] : (from[i] ?? '')
    shown.value = frame < SCRAMBLE ? out : to
    if (frame < SCRAMBLE) raf = requestAnimationFrame(step)
  }
  raf = requestAnimationFrame(step)
})
onBeforeUnmount(() => cancelAnimationFrame(raf))
</script>

<template>
  <span
    class="thinking"
    :class="{ active }"
  >
    <span
      class="matrix"
      aria-hidden="true"
      :style="{ '--still': still, '--loop': loop }"
    />
    <span class="sr-only">{{ text }}</span>
    <UChatShimmer
      v-if="active"
      :text="shown"
      class="line"
      aria-hidden="true"
    />
    <span
      v-else
      class="line"
      aria-hidden="true"
    >{{ shown }}</span>
  </span>
</template>

<style scoped>
.thinking { display: inline-flex; align-items: center; gap: 8px; min-width: 0; font-size: 13px; color: var(--ui-text-muted); }
.line { overflow: hidden; font-family: var(--font-mono); text-overflow: ellipsis; white-space: nowrap; }
.matrix {
  flex: none;
  width: 14px;
  height: 14px;
  background-color: var(--ui-primary);
  -webkit-mask: var(--still) center / contain no-repeat;
  mask: var(--still) center / contain no-repeat;
  animation: ompi-matrix var(--loop) steps(1) infinite;
}
.thinking:not(.active) .matrix { display: none; }
/* Technical: dim dots, and the line set like its other labels. */
:root[data-preset="technical"] .matrix { background-color: currentColor; }
:root[data-preset="technical"] .line { font-size: 11px; letter-spacing: .06em; text-transform: uppercase; }
/* Minimal: no decoration, the line in the body face. */
:root[data-preset="minimal"] .matrix { display: none; }
:root[data-preset="minimal"] .line { font-family: inherit; }
@media (prefers-reduced-motion: reduce) { .matrix { animation: none; } }
</style>
