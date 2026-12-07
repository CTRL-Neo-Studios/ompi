<script setup lang="ts">
// A code block in a reply (`OmpMarkdown`). A ```svg block that is one whole drawing shows as the
// picture, with "Show code" to see what the model wrote; anything else, and a drawing that fails
// to load twice, is the usual code block.
import { ProsePre } from '#components'
import { svgImage, svgTitle } from '~/utils/svg'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ drawing?: string }>()
const palette = useSvgPalette()
/** An <img> needs well-formed XML; models often slip (a repeated attribute, a stray `&`). The
 *  second try reads the drawing as HTML does, forgivingly, and writes it back out as XML. */
const repaired = ref(false)
const failed = ref(false)
const code = ref(false)
const source = computed(() => {
  if (!props.drawing || !repaired.value) return props.drawing
  const svg = new DOMParser().parseFromString(props.drawing, 'text/html').querySelector('svg')
  return svg ? new XMLSerializer().serializeToString(svg) : undefined
})
const src = computed(() => (source.value ? svgImage(source.value, palette.value) : undefined))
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
      :alt="svgTitle(drawing!) ?? 'Drawing'"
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
