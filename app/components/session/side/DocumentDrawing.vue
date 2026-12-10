<script setup lang="ts">
// A ```svg or ```mermaid block in a document (plans/W14-artifacts.md §3.2), drawn as a reply draws
// it (`useDrawing`). The document editor mounts it in place of the block and shows the block's
// source while the cursor is in it.
const props = defineProps<{ codeContent: string }>()
const svg = computed(() => /^\s*(?:<\?xml[^>]*\?>\s*)?<svg\b/i.test(props.codeContent))
const { src, alt, failed, broken } = useDrawing(() => (svg.value ? props.codeContent : undefined), () => (svg.value ? undefined : props.codeContent))
</script>

<template>
  <figure class="my-2">
    <img
      v-if="src && !failed"
      :src="src"
      :alt="alt"
      class="mx-auto block h-auto max-w-full"
      @error="broken"
    >
    <figcaption
      v-else-if="failed || (svg && !src)"
      class="text-xs text-muted"
    >
      This {{ svg ? 'drawing' : 'diagram' }} can't be drawn. Put the cursor in it to see its source.
    </figcaption>
  </figure>
</template>
