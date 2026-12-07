<script setup lang="ts">
// A code block in a reply (`OmpMarkdown`). A ```svg block that is one whole drawing, or a
// ```mermaid block (drawn with beautiful-mermaid, loaded on first use), shows as a picture, with
// "Show code" to see what the model wrote; anything else, and a drawing that fails, is the usual
// code block.
import { ProsePre } from '#components'
import { svgImage, svgTitle } from '~/utils/svg'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ drawing?: string, diagram?: string }>()
const palette = useSvgPalette()
/** An <img> needs well-formed XML; models often slip (a repeated attribute, a stray `&`). The
 *  second try reads the drawing as HTML does, forgivingly, and writes it back out as XML. */
const repaired = ref(false)
const failed = ref(false)
const code = ref(false)

/** The diagram as SVG, in the theme's colours. A block still streaming changes often and fails to
 *  parse half-written, so it is drawn once its text has rested for a moment. */
const diagramSvg = ref<string>()
let rest: ReturnType<typeof setTimeout> | undefined
watch([() => props.diagram, palette], ([text, p]) => {
  clearTimeout(rest)
  if (!text) return void (diagramSvg.value = undefined)
  rest = setTimeout(async () => {
    try {
      const { renderMermaidSVGAsync } = await import('beautiful-mermaid')
      const svg = await renderMermaidSVGAsync(text, { bg: p.bg, fg: p.fg, accent: p.accent, transparent: true, font: 'system-ui, sans-serif' })
      if (props.diagram === text) {
        diagramSvg.value = svg
        failed.value = false
      }
    }
    catch {
      if (props.diagram === text) failed.value = true
    }
  }, 250)
}, { immediate: true })
onBeforeUnmount(() => clearTimeout(rest))

const source = computed(() => {
  const svgText = props.drawing ?? diagramSvg.value
  if (!svgText || !repaired.value) return svgText
  const svg = new DOMParser().parseFromString(svgText, 'text/html').querySelector('svg')
  return svg ? new XMLSerializer().serializeToString(svg) : undefined
})
// A diagram's SVG defines its own colour variables from the ones it was given, so it isn't themed again.
const src = computed(() => (source.value ? svgImage(source.value, palette.value, !!props.drawing) : undefined))
const alt = computed(() => (props.drawing ? svgTitle(props.drawing) ?? 'Drawing' : 'Diagram'))
watch(() => props.drawing, () => (repaired.value = failed.value = false))
function broken() {
  if (repaired.value) failed.value = true
  else repaired.value = true
}
</script>

<template>
  <figure
    v-if="src && !failed && !code"
    class="drawing"
  >
    <ProseImg
      :src="src"
      :alt="alt"
      class="w-auto max-w-full"
      tabindex="0"
      @error="broken"
      @keydown.enter.prevent="($event.target as HTMLElement).click()"
    />
    <UButton
      label="Show code"
      icon="i-lucide-code"
      size="xs"
      color="neutral"
      variant="ghost"
      class="toggle"
      @click="code = true"
    />
  </figure>
  <div
    v-else-if="src && !failed"
    class="drawing-code"
  >
    <UButton
      label="Show drawing"
      icon="i-lucide-image"
      size="xs"
      color="neutral"
      variant="ghost"
      class="toggle"
      @click="code = false"
    />
    <ProsePre v-bind="$attrs">
      <slot />
    </ProsePre>
  </div>
  <ProsePre
    v-else
    v-bind="$attrs"
  >
    <slot />
  </ProsePre>
</template>

<style scoped>
.drawing { position: relative; margin: 1.25em 0; }
.drawing img { display: block; max-width: 100%; height: auto; }
.drawing .toggle { position: absolute; top: 0; right: 0; opacity: 0; transition: opacity .15s ease-out; }
.drawing:hover .toggle, .drawing .toggle:focus-visible { opacity: 1; }
.drawing-code > .toggle { display: flex; margin: 1.25em 0 -0.75em auto; }
</style>
