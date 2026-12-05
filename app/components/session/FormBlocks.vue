<script setup lang="ts">
// The non-field content of a form section or card: text, lists, code, tables, pictures.
// Inline SVG is model output and is not drawn; its title stands in. Images load only from
// `data:` URLs: a remote or local path shows as its alt text.
import type { FormBlock } from '~/utils/omp/form'

defineProps<{ blocks: readonly FormBlock[] }>()
</script>

<template>
  <template
    v-for="(b, i) in blocks"
    :key="i"
  >
    <p
      v-if="b.kind === 'text'"
      :class="b.heading ? 'font-medium text-highlighted' : 'text-sm text-default'"
    >
      <FormSpans :spans="b.spans" />
    </p>
    <component
      :is="b.ordered ? 'ol' : 'ul'"
      v-else-if="b.kind === 'list'"
      :class="['ms-5 text-sm', b.ordered ? 'list-decimal' : 'list-disc']"
    >
      <li
        v-for="(item, j) in b.items"
        :key="j"
      >
        <FormSpans :spans="item" />
      </li>
    </component>
    <pre
      v-else-if="b.kind === 'pre' || b.kind === 'mermaid'"
      class="overflow-x-auto rounded-md bg-elevated/60 p-2 font-mono text-xs whitespace-pre"
    >{{ b.kind === 'pre' ? b.text : b.source }}</pre>
    <table
      v-else-if="b.kind === 'table'"
      class="w-full text-sm"
    >
      <tbody>
        <tr
          v-for="(row, r) in b.rows"
          :key="r"
          class="border-b border-default"
        >
          <component
            :is="r < b.headerRows ? 'th' : 'td'"
            v-for="(cell, c) in row"
            :key="c"
            class="px-2 py-1 text-start align-top"
          >
            <FormSpans :spans="cell" />
          </component>
        </tr>
      </tbody>
    </table>
    <img
      v-else-if="b.kind === 'image' && b.src.startsWith('data:image/')"
      :src="b.src"
      :alt="b.alt"
      class="max-h-64 rounded-md object-contain"
    >
    <p
      v-else-if="b.kind === 'image' || b.kind === 'svg'"
      class="flex items-center gap-1.5 text-sm text-muted"
    >
      <UIcon
        name="i-lucide-image"
        class="size-4 shrink-0"
      />
      {{ b.alt || (b.kind === 'image' ? b.src : 'Diagram') }}
    </p>
  </template>
</template>
