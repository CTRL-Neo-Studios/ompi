<script setup lang="ts">
// A user message's text as typed, its mentions as chips in place (plans/W15-mentions.md §3.2):
// the session's bubbles without Markdown, and a message to an agent.
import { MENTION_CHIPS } from '~/composables/useSessionHere'
import { mentionChip, mentionPieces } from '~/utils/omp/mentions'
import type { FileRead } from '~/utils/omp/mentions'

const props = defineProps<{ text: string, read?: Readonly<Record<string, FileRead>> }>()
const chipFor = (path: string) => mentionChip(props.read, path)
provide(MENTION_CHIPS, chipFor)
const pieces = computed(() => mentionPieces(props.text))
</script>

<template>
  <template
    v-for="(p, i) in pieces"
    :key="i"
  >
    <MentionChip
      v-if="typeof p !== 'string' && chipFor(p.path)"
      :path="p.path"
    />
    <span
      v-else
      v-text="typeof p === 'string' ? p : p.raw"
    />
  </template>
</template>
