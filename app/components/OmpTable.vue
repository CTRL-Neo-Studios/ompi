<script setup lang="ts">
// A table in a reply (`OmpMarkdown`). One the visuals plugin found numbers in (a label column,
// then number columns in one unit each; utils/markdown-visuals.ts) gets a bar chart underneath,
// as omp's terminal draws one (`tui.autoGraph`).
import { ProseTable } from '#components'
import type { Chart } from '~/utils/markdown-visuals'

defineOptions({ inheritAttrs: false })
defineProps<{ chart?: Chart }>()
</script>

<template>
  <ProseTable v-bind="$attrs">
    <slot />
  </ProseTable>
  <OmpChart
    v-if="chart"
    :chart="chart"
  />
</template>
