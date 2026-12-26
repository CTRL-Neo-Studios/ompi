<script setup lang="ts">
// A code block in a reply (`OmpMarkdown`). A ```svg block that is one whole drawing, or a
// ```mermaid block (drawn with beautiful-mermaid, loaded on first use), shows as a picture, with
// "Show code" to see what the model wrote; anything else, and a drawing that fails, is the usual
// code block.
import { ProsePre } from '#components'
import { copyItem, vMenu } from '~/utils/menus'
import type { MenuItems } from '~/utils/menus'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ drawing?: string, diagram?: string, deferredCode?: string }>()
const { src, alt, failed, broken } = useDrawing(() => props.drawing, () => props.diagram)
const code = ref(false)
const source = () => props.drawing ?? props.diagram ?? ''
/** A block's code, as it shows in the block. */
const codeIn = (el: Element) => (el.querySelector('code') ?? el).textContent ?? ''
const drawingMenu = (): MenuItems => [[{ label: 'Show code', icon: 'i-lucide-code', onSelect: () => (code.value = true) }], [copyItem('Copy code', source())]]
const codeMenu = (el: Element, drawn: boolean): MenuItems => [
  ...(drawn ? [[{ label: 'Show drawing', icon: 'i-lucide-image', onSelect: () => (code.value = false) }]] : []),
  [copyItem('Copy code', codeIn(el))],
]
</script>

<template>
  <figure
    v-if="src && !failed && !code"
    v-menu="drawingMenu"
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
    v-menu="(el: Element) => codeMenu(el, true)"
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
    v-menu="(el: Element) => codeMenu(el, false)"
    v-bind="$attrs"
  >
    <LargeCode
      v-if="deferredCode"
      :source="deferredCode"
      :language="$attrs.language as string"
      :highlights="($attrs.highlights as number[] | undefined)"
    />
    <slot v-else />
  </ProsePre>
</template>

<style scoped>
.drawing { position: relative; margin: 1.25em 0; }
.drawing img { display: block; max-width: 100%; height: auto; }
.drawing .toggle { position: absolute; top: 0; right: 0; opacity: 0; transition: opacity .15s ease-out; }
.drawing:hover .toggle, .drawing .toggle:focus-visible { opacity: 1; }
.drawing-code > .toggle { display: flex; margin: 1.25em 0 -0.75em auto; }
</style>
