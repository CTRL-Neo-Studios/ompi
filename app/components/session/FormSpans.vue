<script setup lang="ts">
// Inline text of a form (labels, paragraphs, cells) with its emphasis. Never HTML.
import type { FormSpan } from '~/utils/omp/form'

defineProps<{ spans: readonly FormSpan[] }>()
</script>

<template>
  <span class="whitespace-pre-line"><template
    v-for="(s, i) in spans"
    :key="i"
  ><code
    v-if="s.style === 'code'"
    class="rounded bg-elevated px-1 font-mono text-[0.9em]"
  >{{ s.text }}</code><strong v-else-if="s.style === 'strong'">{{ s.text }}</strong><em v-else-if="s.style === 'em'">{{ s.text }}</em><mark
    v-else-if="s.style === 'mark'"
    class="rounded bg-warning/20 px-0.5 text-inherit"
  >{{ s.text }}</mark><template v-else>{{ s.text }}</template></template></span>
</template>
