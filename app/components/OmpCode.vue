<script setup lang="ts">
// Inline code in a reply (`OmpMarkdown`), or maths the visuals plugin marked (`$…$`, `$$…$$`,
// `\(…\)`, `\[…\]`, utils/markdown-visuals.ts): drawn by temml as MathML, which the webview lays
// out itself, loaded on first use. temml leaves out links and HTML unless trusted, and isn't.
// Maths it can't read shows as the LaTeX, in code.
import { ProseCode } from '#components'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ math?: string, display?: boolean }>()
const html = ref<string>()
watch(() => [props.math, props.display] as const, async ([latex, display]) => {
  html.value = undefined
  if (latex === undefined) return
  const temml = await import('temml').then(m => m.default)
  if (props.math !== latex) return
  try {
    html.value = temml.renderToString(latex, { displayMode: display, throwOnError: true })
  }
  catch {
    html.value = undefined
  }
}, { immediate: true })
</script>

<template>
  <!-- temml's MathML, built from untrusted LaTeX without `trust`, so no links or HTML. -->
  <!-- eslint-disable vue/no-v-html -->
  <span
    v-if="html"
    class="math"
    :class="{ display }"
    v-html="html"
  />
  <!-- eslint-enable vue/no-v-html -->
  <ProseCode
    v-else
    v-bind="$attrs"
  >
    <template v-if="math !== undefined">
      {{ math }}
    </template>
    <slot v-else />
  </ProseCode>
</template>

<style scoped>
.math.display { display: block; margin: .75em 0; overflow-x: auto; }
.math :deep(math) { font-size: 1.05em; }
</style>
